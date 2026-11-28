import { afterEach, describe, expect, it, vi } from "vitest";

// One name per person (docs/specs/who-does-what.md, section 7): who holds a section, who saved and who closed are
// named by the display name the identity provider gives, else the user name, else the email, else the subject.
// Only who attached a proof file keeps the email first (callerName.ts), for the proof file's own record.

const h = vi.hoisted(() => ({ token: "" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ authorization: `Bearer ${h.token}` }),
}));

import { displayNameFromClaims, nameFromClaims } from "@/lib/access/callerClaims";
import { callerIdentity } from "@/lib/access/callerIdentity";

const unsigned = (claims: object) => ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "sig"].join(".");

afterEach(() => vi.unstubAllEnvs());

describe("the name a person is shown by", () => {
  it("is the display name, else the user name, else the email, else the subject", () => {
    expect(displayNameFromClaims({ name: "Anna Rossi", preferred_username: "anna", email: "anna@aisc.local", sub: "s" }))
      .toBe("Anna Rossi");
    expect(displayNameFromClaims({ name: " ", preferred_username: "anna", email: "anna@aisc.local", sub: "s" }))
      .toBe("anna");
    expect(displayNameFromClaims({ email: "anna@aisc.local", sub: "s" })).toBe("anna@aisc.local");
    expect(displayNameFromClaims({ sub: "s" })).toBe("s");
    expect(displayNameFromClaims(null)).toBeNull();
  });

  it("names the person saving, while a proof file keeps the email", async () => {
    vi.stubEnv("AUTH_ENABLED", "false");
    h.token = unsigned({ sub: "anna-subject", preferred_username: "anna", email: "anna@aisc.local" });
    expect(await callerIdentity()).toEqual({ subject: "anna-subject", name: "anna" });
    expect(nameFromClaims({ preferred_username: "anna", email: "anna@aisc.local" })).toBe("anna@aisc.local");
  });
});
