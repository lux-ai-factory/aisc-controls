/**
 * Who is saving: the subject a part of a task is held by, and the name others see (the name callerName.ts gives
 * beside a proof file). Read from the person's token (callerClaims.ts).
 */
import { headers } from "next/headers";

import { claimsOf, nameFromClaims } from "@/lib/access/callerClaims";
import { tokenFromHeaders } from "@/lib/access/callerToken";

/** The caller's subject and name; "unknown" for either the token does not give. */
export async function callerIdentity(): Promise<{ subject: string; name: string }> {
  let claims: Record<string, unknown> | null = null;
  try {
    claims = await claimsOf(tokenFromHeaders(await headers()));
  } catch {
    claims = null;
  }
  const sub = claims?.sub;
  return {
    subject: typeof sub === "string" && sub.trim() ? sub.trim() : "unknown",
    name: nameFromClaims(claims) ?? "unknown",
  };
}
