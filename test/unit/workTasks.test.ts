import { describe, it, expect, vi } from "vitest";
import { submitTask } from "@/lib/workTasks";

// Closing a checklist submission submits its task through the platform's
// POST /projects/{p}/work/{kind}/{subject}/submit (docs/specs/who-does-what.md, section 4), as the person
// closing, with the card state the page was drawn on. What the platform answers comes back as the close reads
// it: done or in check, no such task, or its refusal in its own words.

const reply = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
const V1 = "11111111-1111-4111-8111-111111111111";
const opts = (fetchImpl: typeof fetch) => ({ platformUrl: "http://platform:8000/", token: "tok", fetchImpl });

describe("submitting a task to the platform", () => {
  it("posts to the task's submit as the caller, with the card state the page was drawn on", async () => {
    const fetchImpl = reply({ state: "in_check", round: 1, checkers_needed: 1, content_hash: "h" });
    const got = await submitTask("p1", "fill_checklist", "s1", { version: V1, revision: 2 }, opts(fetchImpl));
    expect(got).toEqual({ ok: true, state: "in_check" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://platform:8000/projects/p1/work/fill_checklist/s1/submit");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body as string)).toEqual({ card_state: { version: V1, revision: 2 } });
  });

  it("says when the project has no such task", async () => {
    const got = await submitTask("p1", "fill_checklist", "s1", null, opts(reply({ detail: "No such task." }, 404)));
    expect(got).toEqual({ ok: false, noTask: true, message: "No such task." });
  });

  it("gives a refusal in the platform's words, and the card state to go on with when only the card moved", async () => {
    const detail = { code: "upstream_moved_confirm", message: "The AI card is now v1 revision 2 (Maria Rossi, 11:02 UTC). Submit on revision 2?",
                     current: { values: { version: V1, number: 1, revision: 2 } } };
    expect(await submitTask("p1", "fill_checklist", "s1", null, opts(reply({ detail }, 409)))).toEqual({
      ok: false, noTask: false, message: detail.message, code: "upstream_moved_confirm", moved: { version: V1, revision: 2 },
    });
    const held = { code: "not_holder", message: "Luca Bianchi holds Data since 10:40 UTC. They release it, or an owner takes it over.", current: {} };
    expect(await submitTask("p1", "fill_checklist", "s1", null, opts(reply({ detail: held }, 409)))).toEqual({
      ok: false, noTask: false, message: held.message, code: "not_holder",
    });
    expect(await submitTask("p1", "fill_checklist", "s1", null, opts(reply({ detail: "Only someone who worked on this task in this round can submit it." }, 403))))
      .toEqual({ ok: false, noTask: false, message: "Only someone who worked on this task in this round can submit it." });
  });

  it("says the platform did not answer rather than guessing", async () => {
    const down = vi.fn(async () => { throw new TypeError("fetch failed"); });
    expect(await submitTask("p1", "fill_checklist", "s1", null, opts(down as unknown as typeof fetch))).toEqual({
      ok: false, noTask: false, message: "The platform did not answer, so the submission was not submitted for check.",
    });
  });
});
