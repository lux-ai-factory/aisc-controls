"use client";

import { useActionState, useRef } from "react";
import { keepTypedOnRefusal } from "@/lib/keepTypedOnRefusal";
import Link from "next/link";
import { groupByCategory } from "@/lib/questions";
import ScoreScale from "@/components/ScoreScale";
import { formatTime } from "@/lib/formatDate";
import { useLeaveGuard } from "@/lib/useLeaveGuard";
import { saveDraft, type ActionState } from "./actions";
import ProofFiles from "./ProofFiles";
import type { ProofLink } from "@/lib/proofFileShape";

type Q = {
  id: string;
  text: string;
  article: string | null;
  category: string | null;
};

export default function DraftEditForm({
  project,
  submissionId,
  label,
  questions,
  answersByQ,
  scoresByQ,
  filesByQ = {},
  basePath = "",
  cardVersion = null,
  cardRevision = null,
}: {
  project: string;
  submissionId: string;
  label: string;
  questions: Q[];
  answersByQ: Record<string, string>;
  scoresByQ: Record<string, number>;
  /** The files proving each answer, by question id. */
  filesByQ?: Record<string, ProofLink[]>;
  /** The path the app is served under, for the files' links (a raw link does not get it from Next). */
  basePath?: string;
  /** The card state the page was drawn on, posted with the form: closing is asked once when only it moved. */
  cardVersion?: string | null;
  cardRevision?: number | null;
}) {
  const action = saveDraft.bind(null, project, submissionId);
  const [state, formAction, pending] = useActionState<ActionState, FormData>(
    action,
    undefined,
  );
  const formRef = useRef<HTMLFormElement>(null);
  useLeaveGuard(formRef, pending, state?.savedAt);

  const grouped = groupByCategory(questions);
  // after the platform's one question, the form goes on with the card state it named
  const confirm = state?.confirm;
  const drawnVersion = confirm?.version ?? cardVersion;
  const drawnRevision = confirm?.revision ?? cardRevision;

  return (
    <form ref={formRef} action={formAction} onSubmit={keepTypedOnRefusal(formAction)} className="qf-form">
      {state?.error && <div className="error">{state.error}</div>}
      {drawnVersion && drawnRevision && (
        <>
          <input type="hidden" name="card_version" value={drawnVersion} />
          <input type="hidden" name="card_revision" value={drawnRevision} />
        </>
      )}
      {/* the browser formats it, so the time is the reader's own */}
      {state?.savedAt && (
        <p className="info-banner">Draft saved at {formatTime(new Date(state.savedAt))}</p>
      )}

      <section className="qf-section">
        <h2>Name</h2>
        <div className="field">
          <label htmlFor="label">Name</label>
          <input id="label" name="label" defaultValue={label} required />
        </div>
      </section>

      {grouped.map((group, gi) => (
        <section key={gi} className="qf-section">
          {group.category && <h2>{group.category}</h2>}
          {group.items.map((q) => {
            const currentScore = scoresByQ[q.id];
            return (
              <div key={q.id} className="field">
                <label htmlFor={`a:${q.id}`}>
                  {q.article && (
                    <span className="tag tag--reg">{q.article}</span>
                  )}
                  <span className="q-text">{q.text}</span>
                </label>
                <textarea
                  id={`a:${q.id}`}
                  name={`a:${q.id}`}
                  rows={3}
                  defaultValue={answersByQ[q.id] ?? ""}
                />
                <ScoreScale questionId={q.id} currentScore={currentScore} />
                <ProofFiles
                  basePath={basePath}
                  project={project}
                  submissionId={submissionId}
                  questionId={q.id}
                  files={filesByQ[q.id] ?? []}
                  editable
                />
              </div>
            );
          })}
        </section>
      ))}

      <div className="qf-actions">
        <Link className="btn ghost" href={`/p/${project}/submissions`}>
          Cancel
        </Link>
        <button
          className="btn ghost"
          type="submit"
          name="intent"
          value="save"
          disabled={pending}
        >
          {pending ? "Saving…" : "Save draft"}
        </button>
        <button
          className="btn"
          type="submit"
          name="intent"
          value="close"
          disabled={pending}
        >
          {pending ? "Saving…" : (confirm?.label ?? "Finalise submission")}
        </button>
      </div>
    </form>
  );
}
