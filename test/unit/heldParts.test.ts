import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// On every held page: who holds each part, a Take button when nobody does and the person may take it, and
// Release for the holder (docs/specs/who-does-what.md, section 7). A draft submission's parts are its sections
// (fill_checklist, subject the submission's id). What the person may do is the platform's answer (can_take,
// can_release, read through src/vendor/aisc-access/workParts.ts); a refusal is shown in its words.

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/access/callerToken", () => ({ callerToken: async () => "caller-token" }));

import HeldParts from "@/components/HeldParts";
import { changeHold } from "@/lib/holdActions";

const PARTS = [
  { key: "category:Governance", label: "Governance", holderName: "Maria Rossi", since: "2026-11-27T10:40:00+00:00",
    yours: false, canTake: false, canRelease: false },
  { key: "category:Data", label: "Data", holderName: null, since: null, yours: false, canTake: true, canRelease: false },
  { key: "questions", label: "Questions", holderName: "Me", since: "2026-11-27T09:00:00+00:00", yours: true,
    canTake: false, canRelease: true },
];

function html(parts = PARTS, on = true) {
  return renderToStaticMarkup(createElement(HeldParts, {
    project: "mcas", kind: "fill_checklist", subject: "s1", task: { on, state: "open", parts },
  }));
}

const buttons = (markup: string) => [...markup.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);

describe("who holds the sections of a submission", () => {
  it("names each section's holder and since when", () => {
    const markup = html();
    expect(markup).toContain("Governance: Maria Rossi holds it since 2026-11-27 10:40 UTC.");
    expect(markup).toContain("Data: nobody holds it.");
    expect(markup).toContain("Questions: you hold it since 2026-11-27 09:00 UTC.");
  });

  it("offers Take where the platform says the person may take, and Release where they hold the section", () => {
    expect(buttons(html())).toEqual(["Take", "Release"]);
  });

  it("offers a viewer nothing", () => {
    expect(buttons(html(PARTS.map((p) => ({ ...p, canTake: false, canRelease: false }))))).toEqual([]);
  });

  it("says nothing while the project does not hold parts", () => {
    expect(html(PARTS, false)).toBe("");
  });
});

describe("Take and Release, through the platform", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubEnv("PLATFORM_URL", "http://platform:8000");
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("takes a section as the person using the page", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    expect(await changeHold("mcas", "fill_checklist", "s1", "category:Data", "take")).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://platform:8000/projects/mcas/work/fill_checklist/s1/parts/category%3AData/take");
    expect(init.headers.Authorization).toBe("Bearer caller-token");
  });

  it("a refusal comes back in the platform's words", async () => {
    const detail = { code: "not_holder", message: "Maria Rossi holds this part since 27 Nov 10:40 UTC.", current: {} };
    fetchMock.mockResolvedValue({ ok: false, status: 409, json: async () => ({ detail }) });
    expect(await changeHold("mcas", "fill_checklist", "s1", "category:Data", "take"))
      .toEqual({ ok: false, message: detail.message });
  });
});

describe("the held page of a submission", () => {
  it("a draft's page shows who holds its sections", () => {
    const page = readFileSync("src/app/p/[project]/submissions/[id]/page.tsx", "utf8");
    expect(page).toContain('{isDraft && <WhoHolds project={project} kind="fill_checklist" subject={sub.id} />}');
  });
});
