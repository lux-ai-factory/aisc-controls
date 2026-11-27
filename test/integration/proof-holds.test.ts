import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

// Attaching or removing a proof file of an answer is a save on the answer's section
// (docs/specs/who-does-what.md, section 2): with holding switched on, the first one takes the section, and one
// by someone else than its holder is refused with who holds it, and nothing of it is written; with holding off,
// files are attached and removed as before. The platform's file store is replaced at its boundary
// (src/lib/proofStore.ts), who may write is mocked, and who is saving is the person below. Throwaway Postgres only.

const saving = vi.hoisted(() => ({ person: { subject: "anna-subject", name: "Anna Rossi" } }));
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
vi.mock("@/lib/access/callerName", () => ({ callerName: async () => saving.person.name }));
vi.mock("@/lib/access/callerIdentity", () => ({ callerIdentity: async () => saving.person }));
vi.mock("@/lib/systemVersion", () => ({ latestVersion: async () => null }));
vi.mock("@/lib/proofStore", async (importOriginal) => {
  const { createHash, randomUUID } = await import("node:crypto");
  return {
    ...(await importOriginal<typeof import("@/lib/proofStore")>()),
    storeProofFile: async (_pid: string, name: string, bytes: Uint8Array) => ({
      ok: true,
      file: { id: randomUUID(), name, mime: "application/pdf", size: bytes.length,
              sha256: createHash("sha256").update(bytes).digest("hex") },
    }),
  };
});

import { randomUUID } from "node:crypto";

import { prismaFor, projectDatabaseName, closeProjectDatabases } from "@/lib/projectDb";
import { saveDraft } from "@/app/p/[project]/submissions/[id]/actions";
import { POST as attach } from "@/app/p/[project]/submissions/[id]/questions/[question]/files/route";
import { DELETE as remove } from "@/app/p/[project]/submissions/[id]/questions/[question]/files/[file]/route";
import { hasThrowawayDb, makeProject, dropProject, rows, su } from "./throwawayDb";

const ANNA = { subject: "anna-subject", name: "Anna Rossi" };
const LUCA = { subject: "luca-subject", name: "Luca Bianchi" };
const PDF = new TextEncoder().encode("%PDF-1.7 a proof\n%%EOF\n");

function form(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(entries)) fd.set(key, value);
  return fd;
}

const OWN_PAGE = { "x-requested-with": "aisc-controls", "sec-fetch-site": "same-origin" };

function attachRequest(name = "policy.pdf"): Request {
  const body = new FormData();
  body.set("file", new File([PDF], name, { type: "application/pdf" }));
  return new Request("https://controls.test/p/x/files", { method: "POST", body, headers: OWN_PAGE });
}

const removeRequest = () => new Request("https://controls.test/p/x/files/f", { method: "DELETE", headers: OWN_PAGE });

describe.skipIf(!hasThrowawayDb)("a proof file of an answer is attached or removed only by the holder of its section", () => {
  let project: string;
  let checklistId: string;
  let qGov: string;

  const as = (person: { subject: string; name: string }) => {
    saving.person = person;
  };
  const holding = (on: boolean) =>
    su(`INSERT INTO work.setting (name, enabled) VALUES ('holds', ${on})
        ON CONFLICT (name) DO UPDATE SET enabled = EXCLUDED.enabled`, projectDatabaseName(project));
  const files = (submissionId: string) =>
    rows(`SELECT f.name FROM controls.submission_answer_file f JOIN controls.submission_answer a ON a.id = f.answer_id
           WHERE a."submissionId" = '${submissionId}' ORDER BY f.name`, project);
  const holders = (submissionId: string) =>
    rows(`SELECT h.part || '=' || h.holder_name FROM work.hold h JOIN work.task t ON t.id = h.task
           WHERE t.kind = 'fill_checklist' AND t.subject = '${submissionId}' ORDER BY 1`, project);
  const at = (submission: string) => ({ params: Promise.resolve({ project, id: submission, question: qGov }) });
  const atFile = (submission: string, file: string) =>
    ({ params: Promise.resolve({ project, id: submission, question: qGov, file }) });

  /** A draft whose Governance answer Anna saved, so that, with holding on, she holds that section. */
  async function annasDraft() {
    const prisma = await prismaFor(project);
    const id = (await prisma.submission.create({ data: { checklistId, label: "Run" } })).id;
    as(ANNA);
    await saveDraft(project, id, undefined, form({ label: "Run", [`a:${qGov}`]: "The board" }));
    return id;
  }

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
    vi.stubEnv("LEDGER_MODE", "record");
    vi.stubEnv("AUTH_ENABLED", "false");
  });

  it("the first file attached in a section nobody holds takes it for the person attaching", async () => {
    holding(true);
    const prisma = await prismaFor(project);
    const id = (await prisma.submission.create({ data: { checklistId, label: "Run" } })).id;
    as(LUCA);
    expect((await attach(attachRequest(), at(id))).status).toBe(201);
    expect(holders(id)).toEqual(["category:Governance=Luca Bianchi"]);
  }, 60_000);

  it("a file attached in a section someone else holds is refused with who holds it, and nothing is written", async () => {
    holding(true);
    const id = await annasDraft();
    as(LUCA);
    const res = await attach(attachRequest("luca.pdf"), at(id));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toMatch(/^Anna Rossi holds Governance since \d\d:\d\d UTC\. Your text is kept below/);
    expect(body.refusal?.code).toBe("not_holder");
    expect(files(id)).toEqual([]);
  }, 60_000);

  it("a file removed in a section someone else holds is refused with who holds it, and the file stays", async () => {
    holding(true);
    const id = await annasDraft();
    const { file } = await (await attach(attachRequest("anna.pdf"), at(id))).json();
    as(LUCA);
    const res = await remove(removeRequest(), atFile(id, file.id));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toMatch(/^Anna Rossi holds Governance since/);
    expect(body.refusal?.code).toBe("not_holder");
    expect(files(id)).toEqual(["anna.pdf"]);
  }, 60_000);

  it("with holding off, anybody attaches and removes files as before, and nobody takes the section", async () => {
    holding(false);
    const id = await annasDraft();
    as(LUCA);
    const res = await attach(attachRequest("luca.pdf"), at(id));
    expect(res.status).toBe(201);
    const { file } = await res.json();
    expect(files(id)).toEqual(["luca.pdf"]);
    expect((await remove(removeRequest(), atFile(id, file.id))).status).toBe(200);
    expect(files(id)).toEqual([]);
    expect(holders(id)).toEqual([]);
  }, 60_000);
});
