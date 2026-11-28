/**
 * The claims of the person's token, verified against the realm the way the ledger's gateway check verifies it
 * (src/vendor/aisc-ledger/gatewayToken.ts), and the name they give. With AUTH_ENABLED off (local work, where
 * nothing is verified anywhere) the token's claims are read as they are. Read by callerName.ts (who attached a
 * proof file) and callerIdentity.ts (who is saving).
 *
 * Only for display and for who holds a part: what the person may do is the platform's answer (projectDbFor),
 * never this.
 */
import { keyForJwks, verifyToken, type KeyFor } from "@/vendor/aisc-ledger/gatewayToken";
import { authEnabled } from "@/vendor/aisc-ledger/switches";

export type Claims = Record<string, unknown>;

const keysByUrl = new Map<string, KeyFor>();

function unverifiedClaims(token: string): Claims | null {
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
    return claims && typeof claims === "object" && !Array.isArray(claims) ? claims : null;
  } catch {
    return null;
  }
}

/** The name a proof file's uploader is recorded by: email, user name, display name, subject; null when none is
 *  text. */
export function nameFromClaims(claims: Claims | null): string | null {
  if (!claims) return null;
  for (const key of ["email", "preferred_username", "name", "sub"]) {
    const value = claims[key];
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, 200);
  }
  return null;
}

/** The name a person is shown by: display name, user name, email, subject; null when none is text. Everything but
 *  a proof file's uploader names a person this way (docs/specs/who-does-what.md, section 7). */
export function displayNameFromClaims(claims: Claims | null): string | null {
  if (!claims) return null;
  for (const key of ["name", "preferred_username", "email", "sub"]) {
    const value = claims[key];
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, 200);
  }
  return null;
}

/** The claims of the person's token, verified unless auth is off; null when there is none that holds. */
export async function claimsOf(token: string | null, deps: { keyFor?: KeyFor } = {}): Promise<Claims | null> {
  if (!token) return null;
  if (!authEnabled()) return unverifiedClaims(token);
  const issuer = process.env.KEYCLOAK_ISSUER ?? "";
  const jwksUrl = process.env.KEYCLOAK_JWKS_URL ?? "";
  if (!issuer || (!jwksUrl && !deps.keyFor)) return null;
  let keyFor = deps.keyFor ?? keysByUrl.get(jwksUrl);
  if (!keyFor) {
    keyFor = keyForJwks(jwksUrl);
    keysByUrl.set(jwksUrl, keyFor);
  }
  return verifyToken(token, { issuer, keyFor });
}

