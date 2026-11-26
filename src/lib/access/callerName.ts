/**
 * Who is making this request, as a name to show beside what they did (who attached a proof file).
 *
 * Read from the person's token, verified against the realm the way the ledger's gateway check verifies it
 * (src/vendor/aisc-ledger/gatewayToken.ts): their email, else their user name, else their subject. Null
 * when the token is missing or does not verify. With AUTH_ENABLED off (local work, where nothing is
 * verified anywhere) the token's claims are read as they are.
 *
 * Only for display: what the person may do is the platform's answer (projectDbFor), never this.
 */
import { headers } from "next/headers";

import { tokenFromHeaders } from "@/lib/access/callerToken";
import { claimsOf, nameFromClaims } from "@/lib/access/callerClaims";

export { claimsOf, nameFromClaims };

export async function callerName(): Promise<string | null> {
  try {
    return nameFromClaims(await claimsOf(tokenFromHeaders(await headers())));
  } catch {
    return null;
  }
}
