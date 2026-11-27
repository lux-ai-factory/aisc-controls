import { describe, it, expect, vi, beforeEach } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// A checklist submission's page is drawn on one card state. It shows "The AI card changed since you started
// (who, when)" when that state is no longer the latest, by asking this app's card-state route now and then
// (docs/specs/who-does-what.md, section 3), and its draft form posts the state it was drawn on, so closing it
// can be asked once when only the card moved; after that question the form offers one button that closes on
// the card state the platform named.

const P1 = "3f2b8c1e-0d4a-4e7b-9a55-1c2d3e4f5a6b";
const V1 = "11111111-1111-4111-8111-111111111111";
const LATEST = { version: V1, number: 1, revision: 2, by: "Maria Rossi", at: "2026-01-20T11:02:00+00:00" };

const h = vi.hoisted(() => ({ state: undefined as unknown, change: null as unknown, sub: null as unknown }));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return { ...react, useActionState: (fn: unknown) => [h.state, fn, false] };
});
vi.mock("@/lib/useLeaveGuard", () => ({ useLeaveGuard: () => {} }));
vi.mock("@/app/p/[project]/submissions/[id]/actions", () => ({
  saveDraft: async () => undefined,
  archiveSubmission: async () => {},
  reopenForAmendment: async () => {},
  restoreSubmission: async () => {},
  discardDraft: async () => {},
}));
// who holds the sections is read from the platform (its own test is heldParts.test.ts)
vi.mock("@/components/WhoHolds", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/lib/projectDb", () => ({
  projectDbFor: async () => ({
    $queryRaw: async () => [{ change: h.change }],
    submission: { findMany: async () => [], findUnique: async () => h.sub },
    submissionAnswerFile: { findMany: async () => [] },
  }),
  callerAccess: async (pid: string) => ({ ok: true, pid, slug: pid, role: "editor", admin: false, mayWrite: true }),
}));
// the banner as the page places it: what it was drawn on and where it asks
vi.mock("@/components/CardChangedBanner", () => ({
  default: ({ drawn, statusUrl }: { drawn: unknown; statusUrl: string }) =>
    createElement("i", { "data-banner": JSON.stringify({ drawn, statusUrl }) }),
}));

import DraftEditForm from "@/app/p/[project]/submissions/[id]/DraftEditForm";
import SubmissionDetailPage from "@/app/p/[project]/submissions/[id]/page";
import { GET } from "@/app/p/[project]/api/card-state/route";

const questions = [{ id: "q1", text: "q1?", article: null, category: "Logging" }];
const draft = (extra: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(DraftEditForm, {
      project: P1, submissionId: "s1", label: "Acme", questions, answersByQ: {}, scoresByQ: {}, ...extra,
    }),
  );

beforeEach(() => {
  h.state = undefined;
  h.change = LATEST;
  h.sub = {
    id: "s1", version: 1, status: "Draft", closedAt: null, archivedAt: null, previousVersionId: null,
    amendReason: null, amendRequestedBy: null, questionsVersion: null, label: "Acme", checklistId: "chk",
    createdAt: new Date(2026, 9, 1), answers: [],
    checklist: { title: "Record keeping", source: { name: "S" }, questions: [{ ...questions[0], order: 1 }] },
  };
});

describe("the card state a submission's page was drawn on", () => {
  it("the draft form posts it", () => {
    const html = draft({ cardVersion: V1, cardRevision: 2 });
    expect(html).toContain(`<input type="hidden" name="card_version" value="${V1}"/>`);
    expect(html).toContain('<input type="hidden" name="card_revision" value="2"/>');
  });

  it("after the platform's question the form offers one button that closes on the card state it named", () => {
    h.state = { error: "The AI card is now v1 revision 3 (Maria Rossi, 11:02 UTC). Submit on revision 3?",
                confirm: { version: V1, revision: 3, label: "Finalise on revision 3" } };
    const html = draft({ cardVersion: V1, cardRevision: 2 });
    expect(html).toContain('<input type="hidden" name="card_revision" value="3"/>');
    expect(html).toMatch(/<button[^>]*value="close" name="intent"[^>]*>Finalise on revision 3<\/button>/);
    expect(html).toContain("Submit on revision 3?");
  });

  it("the page shows the banner with the card state it was drawn on, and draws the form on it", async () => {
    const html = renderToStaticMarkup(
      await SubmissionDetailPage({ params: Promise.resolve({ project: P1, id: "s1" }), searchParams: Promise.resolve({}) }),
    );
    const banner = html.match(/data-banner="([^"]*)"/)?.[1].replace(/&quot;/g, '"');
    expect(JSON.parse(banner ?? "null")).toEqual({ drawn: { version: V1, revision: 2 }, statusUrl: `/p/${P1}/api/card-state` });
  });

  it("the card-state route answers the project's latest card state and who stored it when", async () => {
    const answer = await GET(new Request("http://controls/p/x/api/card-state"), { params: Promise.resolve({ project: P1 }) });
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ change: LATEST });
  });
});
