import Link from "next/link";
import { notFound } from "next/navigation";
import type { PrismaClient } from "@prisma/client";
import { callerAccess, projectDbFor } from "@/lib/projectDb";
import {
  archiveSubmission,
  discardDraft,
  reopenForAmendment,
  restoreSubmission,
  type ActionState,
} from "./actions";
import DraftEditForm from "./DraftEditForm";
import { ActionButton, AmendForm } from "./SubmissionActions";
import ProofFiles from "./ProofFiles";
import { filesByQuestion } from "@/lib/proofFiles";
import { submissionIn } from "@/lib/submissions";
import { formatDateTime } from "@/lib/formatDate";
import { groupByCategory } from "@/lib/questions";
import { answerSheet } from "@/lib/answerSheet";
import { cardVersionShort } from "@/lib/cardVersionLabel";
import { stampOf } from "@/lib/report";
import { answeredCount, coverage, readinessPercent } from "@/lib/scoring";
import { maturityLabel, statusLabel } from "@/lib/labels";
import CardChangedBanner from "@/components/CardChangedBanner";
import { cardChange, type CardChange } from "@/vendor/aisc-access/cardChange";
import WhoHolds from "@/components/WhoHolds";

type ChainEntry = {
  id: string;
  version: number;
  status: "Draft" | "Closed";
  closedAt: Date | null;
  archivedAt: Date | null;
  amendReason: string | null;
  amendRequestedBy: string | null;
};

const chainSelect = {
  id: true,
  version: true,
  status: true,
  closedAt: true,
  archivedAt: true,
  previousVersionId: true,
  amendReason: true,
  amendRequestedBy: true,
} as const;

/** Why an amendment was made and who asked for it, as one line; null for a first version. */
function amendmentLine(v: { amendReason: string | null; amendRequestedBy: string | null }): string | null {
  if (!v.amendReason) return null;
  return v.amendRequestedBy ? `${v.amendReason} (requested by ${v.amendRequestedBy})` : v.amendReason;
}

/**
 * Returns the full draft-to-final version history for a submission, ordered
 * oldest-first. Loads every version under the checklist in a single query and
 * reconstructs the linked list in memory, rather than walking it one round-trip
 * at a time.
 */
async function loadVersionChain(
  prisma: PrismaClient,
  submissionId: string,
  checklistId: string,
): Promise<ChainEntry[]> {
  const all = await prisma.submission.findMany({
    where: { checklistId },
    select: chainSelect,
  });
  const byId = new Map(all.map((s) => [s.id, s]));
  // previousVersionId is unique, so this maps each node to its single successor.
  const successorOf = new Map(
    all
      .filter((s) => s.previousVersionId)
      .map((s) => [s.previousVersionId as string, s]),
  );

  // Walk back to the root of this submission's chain…
  let root = byId.get(submissionId);
  while (root?.previousVersionId) {
    const prev = byId.get(root.previousVersionId);
    if (!prev) break;
    root = prev;
  }

  // …then walk forward, following successors.
  const chain: ChainEntry[] = [];
  for (let cursor = root; cursor; cursor = successorOf.get(cursor.id)) {
    chain.push({
      id: cursor.id,
      version: cursor.version,
      status: cursor.status as "Draft" | "Closed",
      closedAt: cursor.closedAt,
      archivedAt: cursor.archivedAt,
      amendReason: cursor.amendReason,
      amendRequestedBy: cursor.amendRequestedBy,
    });
  }
  return chain;
}

export default async function SubmissionDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ project: string; id: string }>;
  searchParams?: Promise<{ discard?: string; report?: string }>;
}) {
  const { project, id } = await params;
  const asked = await searchParams;
  const askedToDiscard = asked?.discard === "1";
  // The report download comes back here when the PDF could not be made (its route logs why).
  const reportFailed = asked?.report === "failed";

  // Next does not add basePath to a raw <a href> link, so it is prefixed here
  // (as in SiteHeader) and the report download works when the app is served
  // under a subpath (/controls behind Caddy).
  const basePath = process.env.NEXT_BASE_PATH || "";

  // Read in this project's own database, so an id from the URL can only reach
  // this project's answers. Opened once: each opening asks the platform for admission.
  const prisma = await projectDbFor(project, { write: false });
  const sub = await submissionIn(prisma, id);
  if (!sub) notFound();
  // A person who may only read the project is offered nothing that would change it; the actions refuse
  // them anyway.
  const access = await callerAccess(project);
  const mayWrite = access.ok && access.mayWrite;

  const chain = await loadVersionChain(prisma, sub.id, sub.checklistId);
  const filesByQ = await filesByQuestion(prisma, sub.id);
  const isDraft = sub.status === "Draft";
  const isArchived = sub.archivedAt !== null;
  // An older closed version: its amendment already exists, so reopening it would only lead there.
  const at = chain.findIndex((v) => v.id === sub.id);
  const nextVersion = at >= 0 ? (chain[at + 1] ?? null) : null;
  const previousVersion = at > 0 ? chain[at - 1] : null;
  const amended = amendmentLine(sub);

  // A closed submission shows the questions as it answered them; a draft, the template as it is now.
  const sheet = answerSheet(sub.status, sub.checklist.questions, sub.answers);
  const { answersByQ, scoresByQ, versionByQ, revisionByQ } = sheet;
  // each card version and revision the answers were given under, once, in order
  const versionsAnswered = [
    ...new Set(
      sub.answers
        .flatMap((a) => (a.systemVersionNumber !== null ? [[a.systemVersionNumber, a.systemCardRevision ?? 1]] : []))
        .sort(([v1, r1], [v2, r2]) => v1 - v2 || r1 - r2)
        .map(([v, r]) => cardVersionShort(v, r)),
    ),
  ];
  const totalQuestions = sheet.questions.length;
  const scoreValues = Object.values(scoresByQ);
  const scoredCount = scoreValues.length;
  const readiness = readinessPercent(scoreValues);
  const covered = coverage(
    answeredCount(
      sheet.questions.map((q) => ({ questionId: q.id, answer: answersByQ[q.id] ?? null, score: scoresByQ[q.id] ?? null })),
      sheet.questions.map((q) => q.id),
    ),
    totalQuestions,
  );

  // The card state the page is drawn on: the banner says when it moves, and closing is asked once when only it
  // moved. A database that cannot say leaves both out.
  const drawn: CardChange | null = await cardChange(prisma).catch(() => null);

  // One button makes the next version; nothing is asked.
  async function amend(): Promise<ActionState> {
    "use server";
    return reopenForAmendment(project, id);
  }

  return (
    <main className="page">
      <header className="page-header">
        {reportFailed && (
          <div className="error">The PDF could not be made just now. Try the download again in a moment.</div>
        )}
        <h1>
          {sub.label}{" "}
          <span className={`status status--${sub.status.toLowerCase()}`}>
            {statusLabel(sub.status)}
          </span>
          <span className="version-chip">v{sub.version}</span>
          {isArchived && <span className="status status--archived">Archived</span>}
        </h1>
        <p>
          <strong>{sub.checklist.title}</strong> ·{" "}
          {sub.checklist.source.name}
        </p>
        <p className="meta">
          Created {formatDateTime(sub.createdAt)}
          {sub.closedAt && <> · finalised {formatDateTime(sub.closedAt)}</>}
          {sub.archivedAt && <> · archived {formatDateTime(sub.archivedAt)}</>}
          {versionsAnswered.length > 0 && (
            <> · answered under {versionsAnswered.join(", ")} of the AI card</>
          )}
        </p>
        {amended && (
          <p className="meta">
            Amends {previousVersion ? (
              <Link href={`/p/${project}/submissions/${previousVersion.id}`}>v{previousVersion.version}</Link>
            ) : `v${sub.version - 1}`}: {amended}
          </p>
        )}
        {!isDraft && sub.questionsVersion !== null && (
          <p className="meta">Answered under checklist revision {sub.questionsVersion}</p>
        )}
        {!mayWrite && <p className="info-banner">You can read this project but not change it.</p>}
        <CardChangedBanner
          drawn={drawn && { version: drawn.version, revision: drawn.revision }}
          statusUrl={`${basePath}/p/${project}/api/card-state`}
        />
        {isDraft && <WhoHolds project={project} kind="fill_checklist" subject={sub.id} />}
      </header>

      <section className="readiness-summary" aria-label="Coverage and maturity summary">
        <div className="readiness-headline">
          <span className="readiness-value">
            {covered.percent !== null ? `${covered.percent}%` : "n/a"}
          </span>
          <span className="readiness-caption">Coverage</span>
        </div>
        <div className="readiness-headline">
          <span className="readiness-value">
            {readiness !== null ? `${readiness}%` : "n/a"}
          </span>
          <span className="readiness-caption">Maturity</span>
        </div>
        <div className="readiness-meta">
          <span>{covered.answered} of {totalQuestions} questions answered · {scoredCount} scored</span>
          <span className="readiness-hint">
            Coverage = questions answered out of all of them; maturity = their average score,
            100% = every scored question rated 5 (Optimized)
          </span>
        </div>
      </section>

      <div className="library-toolbar">
        <a className="btn" href={`${basePath}/p/${project}/submissions/${sub.id}/report`}>
          Download report (PDF)
        </a>
        {mayWrite && isArchived && (
          <ActionButton action={restoreSubmission.bind(null, project, sub.id)} label="Restore from archive" />
        )}
        {mayWrite && isDraft && !askedToDiscard && (
          <Link className="btn ghost" href={`/p/${project}/submissions/${sub.id}?discard=1`}>
            Discard draft
          </Link>
        )}
        {!isDraft && !isArchived && nextVersion && (
          <p className="meta">
            Replaced by{" "}
            <Link href={`/p/${project}/submissions/${nextVersion.id}`}>v{nextVersion.version}</Link>
          </p>
        )}
        {mayWrite && !isDraft && !isArchived && !nextVersion && (
          <>
            <AmendForm action={amend} nextVersion={sub.version + 1} />
            <ActionButton action={archiveSubmission.bind(null, project, sub.id)} label="Archive" className="btn ghost" />
          </>
        )}
      </div>

      {mayWrite && isDraft && askedToDiscard && (
        <section className="qf-section" aria-label="Discard draft">
          <p>Discard this draft and its answers? This cannot be undone.</p>
          <div className="qf-actions">
            <Link className="btn ghost" href={`/p/${project}/submissions/${sub.id}`}>
              Keep it
            </Link>
            <ActionButton action={discardDraft.bind(null, project, sub.id)} label="Yes, discard it" />
          </div>
        </section>
      )}

      {chain.length > 1 && (
        <section className="version-chain" aria-label="Version history">
          <h3>Version history</h3>
          <ol>
            {chain.map((v) => {
              const entry = (
                <>
                  <span className="version-chip">v{v.version}</span>
                  <span className={`status status--${v.status.toLowerCase()}`}>
                    {statusLabel(v.status)}
                  </span>
                  {v.archivedAt && (
                    <span className="status status--archived">Archived</span>
                  )}
                  {v.closedAt && (
                    <span className="meta">finalised {formatDateTime(v.closedAt)}</span>
                  )}
                  {amendmentLine(v) && <span className="meta">amended: {amendmentLine(v)}</span>}
                </>
              );
              // The version on screen is not a link: following it would only reload this page.
              return (
                <li key={v.id}>
                  {v.id === sub.id ? (
                    <span className="current" aria-current="true">
                      {entry}
                      <span className="meta">current</span>
                    </span>
                  ) : (
                    <Link href={`/p/${project}/submissions/${v.id}`}>{entry}</Link>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {isDraft && mayWrite ? (
        <DraftEditForm
          project={project}
          submissionId={sub.id}
          label={sub.label}
          questions={sub.checklist.questions}
          answersByQ={answersByQ}
          scoresByQ={scoresByQ}
          filesByQ={filesByQ}
          basePath={basePath}
          cardVersion={drawn?.version ?? null}
          cardRevision={drawn?.revision ?? null}
        />
      ) : (
        groupByCategory(sheet.questions).map((group, gi) => (
          <section key={gi} className="qf-section">
            {group.category && <h2>{group.category}</h2>}
            {group.items.map((q) => {
              const a = answersByQ[q.id];
              const score = scoresByQ[q.id];
              return (
                <div key={q.id} className="answer-block">
                  {q.article && <span className="tag tag--reg">{q.article}</span>}
                  <p className="q-text">{q.text}</p>
                  {score !== undefined && (
                    <span className={`score-badge score-badge--${score}`}>
                      {maturityLabel(score)}
                    </span>
                  )}
                  {a ? (
                    <p className="answer-text">{a}</p>
                  ) : (
                    <p className="answer-text muted">Not answered</p>
                  )}
                  <ProofFiles
                    basePath={basePath}
                    project={project}
                    submissionId={sub.id}
                    questionId={q.id}
                    files={filesByQ[q.id] ?? []}
                    editable={false}
                  />
                  {q.id in versionByQ && (
                    <p className="meta">
                      {stampOf(versionByQ, q.id, revisionByQ)}
                    </p>
                  )}
                </div>
              );
            })}
          </section>
        ))
      )}
    </main>
  );
}
