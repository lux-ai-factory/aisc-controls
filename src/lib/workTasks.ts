/**
 * A task of the project's work, submitted through the platform.
 *
 * Closing a checklist submission is the step's own completing action, so it submits the submission's task
 * (docs/specs/who-does-what.md, section 4) through the platform's POST /projects/{p}/work/{kind}/{subject}/submit,
 * as the person closing: the platform checks they worked on it, that nobody else holds a part, and that the card
 * state their page was drawn on is still the latest.
 */
import { bearer, withoutTrailingSlash } from "@/lib/http";

/** The card state a page was drawn on: the card version and its revision. */
export type DrawnCardState = { version: string; revision: number };

/** What the platform answered: the task's state; or why not, in its words, `noTask` when it has no such task,
 *  and, when only the card state moved, the card state to go on with. */
export type SubmitAnswer =
  | { ok: true; state: "in_check" | "done" }
  | { ok: false; noTask: boolean; message: string; code?: string; moved?: DrawnCardState };

const SILENT = "The platform did not answer, so the submission was not submitted for check.";

/** How long the close waits for the platform's answer. */
const TIMEOUT_MS = 10_000;

export async function submitTask(
  project: string,
  kind: string,
  subject: string,
  drawn: DrawnCardState | null,
  opts: { platformUrl: string; token: string | null; fetchImpl?: typeof fetch },
): Promise<SubmitAnswer> {
  const base = withoutTrailingSlash(opts.platformUrl);
  if (!base) return { ok: false, noTask: false, message: SILENT };
  const path = [project, "work", kind, subject].map(encodeURIComponent);
  let response: Response;
  let body: { state?: unknown; detail?: unknown } | null = null;
  try {
    response = await (opts.fetchImpl ?? fetch)(`${base}/projects/${path[0]}/${path[1]}/${path[2]}/${path[3]}/submit`, {
      method: "POST",
      headers: { ...bearer(opts.token), "Content-Type": "application/json" },
      body: JSON.stringify(drawn ? { card_state: drawn } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await response.json().catch(() => null);
  } catch {
    return { ok: false, noTask: false, message: SILENT };
  }
  if (response.ok && (body?.state === "in_check" || body?.state === "done")) return { ok: true, state: body.state };
  const detail = body?.detail as
    | string
    | { code?: unknown; message?: unknown; current?: { values?: Partial<DrawnCardState> } }
    | undefined;
  if (detail && typeof detail === "object" && typeof detail.message === "string" && typeof detail.code === "string") {
    const values = detail.current?.values;
    const moved = detail.code === "upstream_moved_confirm" && typeof values?.version === "string"
      && typeof values.revision === "number"
      ? { moved: { version: values.version, revision: values.revision } }
      : {};
    return { ok: false, noTask: false, message: detail.message, code: detail.code, ...moved };
  }
  const message = typeof detail === "string" && detail ? detail : SILENT;
  return { ok: false, noTask: response.status === 404 && message === "No such task.", message };
}
