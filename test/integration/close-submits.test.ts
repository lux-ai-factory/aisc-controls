import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

// Closing a checklist submission is the step's own completing action: it submits the submission's task
// (fill_checklist, subject the submission's id) through the platform, as the person closing
// (docs/specs/who-does-what.md, sections 1 and 4). The answers are saved first, as a draft save, so the task
// the platform checks holds them; a close the platform refuses leaves the submission a draft with them, and
// says why in the platform's words; when only the card state moved, the platform's one question comes back
// with the card state to close on. While the project's holding is off, closing works as before and the
// platform is not asked. Who may write is mocked, as in answer-holds; the platform's submit is mocked here
// (its own tests are the platform's, and src/lib/workTasks.ts's unit test covers the call).
//
// Runs only against a throwaway Postgres (see ./throwawayDb.ts).

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { redirectUrl: url });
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
vi.mock("@/lib/access/callerIdentity", () => ({
  callerIdentity: async () => ({ subject: "anna-subject", name: "Anna Rossi" }),
}));
const platform = vi.hoisted(() => ({ submitTask: vi.fn(), seen: [] as string[] }));
vi.mock("@/lib/workTasks", () => ({ submitTask: platform.submitTask }));

import { randomUUID } from "node:crypto";

import { prismaFor, projectDatabaseName, closeProjectDatabases } from "@/lib/projectDb";
import { saveDraft } from "@/app/p/[project]/submissions/[id]/actions";
import { hasThrowawayDb, makeProject, dropProject, rows, su } from "./throwawayDb";

const V1 = "11111111-1111-4111-8111-111111111111";

function form(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(entries)) fd.set(key, value);
  return fd;
}

describe.skipIf(!hasThrowawayDb)("closing a checklist submission submits its task", () => {
  let project: string;
  let checklistId: string;
  let qGov: string;

  const status = (id: string) => rows(`SELECT status FROM controls.submission WHERE id = '${id}'`, project)[0];
  const answers = (id: string) =>
    rows(`SELECT coalesce(answer, '') FROM controls.submission_answer WHERE "submissionId" = '${id}'`, project);
  const holding = (on: boolean) =>
    su(`INSERT INTO work.setting (name, enabled) VALUES ('holds', ${on})
        ON CONFLICT (name) DO UPDATE SET enabled = ${on}`, projectDatabaseName(project));

  async function draft() {
    const prisma = await prismaFor(project);
    return (await prisma.submission.create({ data: { checklistId, label: "Run" } })).id;
  }

  const close = (id: string, extra: Record<string, string> = {}) =>
    saveDraft(project, id, undefined, form({ label: "Run", intent: "close", [`a:${qGov}`]: "The board", ...extra }));

  beforeAll(async () => {
    project = makeProject();
    const prisma = await prismaFor(project);
    const tag = randomUUID().slice(0, 8);
    const source = await prisma.source.create({ data: { name: `S ${tag}`, slug: `s-${tag}` } });
    const checklist = await prisma.checklist.create({
      data: {
        title: `C ${tag}`, sourceId: source.id, controlTopic: "Testing",
        questions: { create: [{ order: 1, text: "Who decides?", category: "Governance" }] },
      },
      include: { questions: true },
    });
    checklistId = checklist.id;
    qGov = checklist.questions[0].id;
  }, 120_000);

  afterAll(async () => {
    await closeProjectDatabases();
    if (project) dropProject(project);
  });

  beforeEach(() => {
    platform.submitTask.mockReset();
    platform.seen = [];
  });

  it("submits the submission's task as the person closing, with the answers saved, then closes it", async () => {
    holding(true);
    const id = await draft();
    platform.submitTask.mockImplementation(async () => {
      platform.seen.push(`${status(id)}:${answers(id).join(",")}`);
      return { ok: true, state: "done" };
    });
    const out = await close(id, { card_version: V1, card_revision: "2" });
    expect(out?.error).toBeUndefined();
    expect(platform.submitTask).toHaveBeenCalledWith(project, "fill_checklist", id, { version: V1, revision: 2 },
      expect.objectContaining({ token: "caller-token" }));
    expect(platform.seen).toEqual(["Draft:The board"]);
    expect(status(id)).toBe("Closed");
  }, 60_000);

  it("a close the platform refuses leaves a draft with the answers saved, and says why in its words", async () => {
    holding(true);
    const id = await draft();
    const message = "Luca Bianchi holds Data since 10:40 UTC. They release it, or an owner takes it over.";
    platform.submitTask.mockResolvedValue({ ok: false, noTask: false, message, code: "not_holder" });
    const out = await close(id);
    expect(out?.error).toBe(message);
    expect(status(id)).toBe("Draft");
    expect(answers(id)).toEqual(["The board"]);
  }, 60_000);

  it("when only the card state moved it asks once, with the card state to close on", async () => {
    holding(true);
    const id = await draft();
    const message = "The AI card is now v1 revision 2 (Maria Rossi, 11:02 UTC). Submit on revision 2?";
    platform.submitTask.mockResolvedValue({ ok: false, noTask: false, message, code: "upstream_moved_confirm",
                                            moved: { version: V1, revision: 2 } });
    const out = await close(id, { card_version: V1, card_revision: "1" });
    expect(out?.error).toBe(message);
    expect(out?.confirm).toEqual({ version: V1, revision: 2, label: "Finalise on revision 2" });
    expect(status(id)).toBe("Draft");
  }, 60_000);

  it("a project with no task for the submission closes it as before", async () => {
    holding(true);
    const id = await draft();
    platform.submitTask.mockResolvedValue({ ok: false, noTask: true, message: "No such task." });
    expect((await close(id))?.error).toBeUndefined();
    expect(status(id)).toBe("Closed");
  }, 60_000);

  it("while holding is off the platform is not asked and closing works as before", async () => {
    holding(false);
    const id = await draft();
    expect((await close(id))?.error).toBeUndefined();
    expect(platform.submitTask).not.toHaveBeenCalled();
    expect(status(id)).toBe("Closed");
  }, 60_000);
});
