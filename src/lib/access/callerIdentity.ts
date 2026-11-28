/**
 * Who is saving: the subject a part of a task is held by, and the name others see: the display name, else the
 * user name, else the email (displayNameFromClaims). Read from the person's token (callerClaims.ts). A proof file
 * keeps the email first (callerName.ts).
 */
import { headers } from "next/headers";

import { claimsOf, displayNameFromClaims } from "@/lib/access/callerClaims";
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
    name: displayNameFromClaims(claims) ?? "unknown",
  };
}
