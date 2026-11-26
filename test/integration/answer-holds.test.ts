import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// Only the holder of a section of a checklist submission saves its answers there
// (docs/specs/who-does-what.md, section 2). The first save on a section nobody holds takes it; a save
// that changes an answer of a section someone else holds is refused with who holds it, and nothing of it is
// written; a save on a submission in check is refused. Checked in the save's own transaction by the project
// database's work.claim_for_save, with holding switched on. Who may write is mocked, as in answer-stamps;
// who is saving is the person below.
//
// Runs only against a throwaway Postgres (see ./throwawayDb.ts).

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    const err = new Error("NEXT_REDIRECT") as Error & { redirectUrl: string };
    err.redirectUrl = url;
    throw err;
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/vendor/aisc-access/projectAccess", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/vendor/aisc-access/projectAccess")>()),
  admit: async (pid: string) => ({ ok: true, pid, slug: pid, role: "editor", admin: false, mayWrite: true }),
}));
vi.mock("@/lib/access/callerToken", () => ({ callerToken: async () => "caller-token" }));
const saving = vi.hoisted(() => ({ person: { subject: "anna-subject", name: "Anna Rossi" } }));
vi.mock("@/lib/access/callerIdentity", () => ({ callerIdentity: async () => saving.person }));

import { randomUUID } from "node:crypto";

import { prismaFor, projectDatabaseName, closeProjectDatabases } from "@/lib/projectDb";
import { saveDraft } from "@/app/p/[project]/submissions/[id]/actions";
import { submitForm } from "@/app/p/[project]/checklists/[id]/fill/actions";
import { hasThrowawayDb, makeProject, dropProject, rows, su } from "./throwawayDb";

const ANNA = { subject: "anna-subject", name: "Anna Rossi" };
const LUCA = { subject: "luca-subject", name: "Luca Bianchi" };

function form(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(entries)) fd.set(key, value);
  return fd;
}

describe.skipIf(!hasThrowawayDb)("a checklist's answers are saved only by the holder of their section", () => {
  let project: string;
  let checklistId: string;
  let qGov: string;
  let qData: string;

  const as = (person: { subject: string; name: string }) => {
    saving.person = person;
  };
  const answers = (submissionId: string) =>
    rows(`SELECT "questionId" || '=' || coalesce(answer, '') FROM controls.submission_answer
           WHERE "submissionId" = '${submissionId}' ORDER BY 1`, project);
  const holders = (submissionId: string) =>
    rows(`SELECT h.part || '=' || h.holder_name FROM work.hold h JOIN work.task t ON t.id = h.task
           WHERE t.kind = 'fill_checklist' AND t.subject = '${submissionId}' ORDER BY 1`, project);

  async function draft() {
    const prisma = await prismaFor(project);
    return (await prisma.submission.create({ data: { checklistId, label: "Run" } })).id;
  }

  beforeAll(async () => {
    project = makeProject();
    su("INSERT INTO work.setting (name, enabled) VALUES ('holds', true)", projectDatabaseName(project));
    const prisma = await prismaFor(project);
    const tag = randomUUID().slice(0, 8);
    const source = await prisma.source.create({ data: { name: `S ${tag}`, slug: `s-${tag}` } });
    const checklist = await prisma.checklist.create({
      data: {
        title: `C ${tag}`, sourceId: source.id, controlTopic: "Testing",
        questions: { create: [{ order: 1, text: "Who decides?", category: "Governance" },
                              { order: 2, text: "Which data?", category: "Data" }] },
      },
      include: { questions: { orderBy: { order: "asc" } } },
    });
    checklistId = checklist.id;
    [qGov, qData] = checklist.questions.map((q) => q.id);
  }, 120_000);

  afterAll(async () => {
    await closeProjectDatabases();
    if (project) dropProject(project);
  });

  it("the first save on a section nobody holds takes it for the person saving", async () => {
    const id = await draft();
    as(ANNA);
    expect((await saveDraft(project, id, undefined, form({ label: "Run", [`a:${qGov}`]: "The board" })))?.error)
      .toBeUndefined();
    expect(holders(id)).toEqual(["category:Governance=Anna Rossi"]);
  }, 60_000);

  it("an answer changed in a section someone else holds is refused with who holds it, and nothing is written", async () => {
    const id = await draft();
    as(ANNA);
    await saveDraft(project, id, undefined, form({ label: "Run", [`a:${qGov}`]: "The board" }));
    as(LUCA);
    const out = await saveDraft(project, id, undefined, form({ label: "Run", [`a:${qGov}`]: "The CEO", [`a:${qData}`]: "Loans" }));
    expect(out?.error).toMatch(/^Anna Rossi holds Governance since \d\d:\d\d UTC\. Your text is kept below/);
    expect(out && "refusal" in out ? out.refusal?.code : undefined).toBe("not_holder");
    expect(answers(id)).toEqual([`${qGov}=The board`]);
  }, 60_000);

  it("an answer left as it was does not claim its section: another section saves", async () => {
    const id = await draft();
    as(ANNA);
    await saveDraft(project, id, undefined, form({ label: "Run", [`a:${qGov}`]: "The board" }));
    as(LUCA);
    expect((await saveDraft(project, id, undefined, form({ label: "Run", [`a:${qGov}`]: "The board", [`a:${qData}`]: "Loans" })))?.error)
      .toBeUndefined();
    expect(holders(id)).toEqual(["category:Data=Luca Bianchi", "category:Governance=Anna Rossi"]);
  }, 60_000);

  it("a save on a submission in check is refused", async () => {
    const id = await draft();
    as(ANNA);
    await saveDraft(project, id, undefined, form({ label: "Run", [`a:${qGov}`]: "The board" }));
    su(`UPDATE work.task SET state = 'in_check' WHERE subject = '${id}'`, projectDatabaseName(project));
    const out = await saveDraft(project, id, undefined, form({ label: "Run", [`a:${qGov}`]: "Nobody" }));
    expect(out?.error).toMatch(/is in check/);
    expect(answers(id)).toEqual([`${qGov}=The board`]);
  }, 60_000);

  it("a new submission takes the sections it answers for the person who made it", async () => {
    as(LUCA);
    let to = "";
    try {
      await submitForm(project, checklistId, undefined, form({ label: "New", [`a:${qData}`]: "Loans" }));
    } catch (err) {
      to = (err as { redirectUrl?: string }).redirectUrl ?? String(err);
    }
    const id = to.split("/").pop() as string;
    expect(holders(id)).toEqual(["category:Data=Luca Bianchi"]);
  }, 60_000);
});
