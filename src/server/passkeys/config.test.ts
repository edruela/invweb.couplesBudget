import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  challengeCookieOptions,
  prfInput,
  relyingParty,
  relyingPartyFromUrl,
  sessionCookieName,
  sessionCookieOptions,
  unlockCookieOptions,
} from "./config";

describe("relying party", () => {
  it("comes from AUTH_URL", () => {
    expect(relyingPartyFromUrl("https://budget.example.com/some/path")).toEqual({
      rpID: "budget.example.com",
      origin: "https://budget.example.com",
      secure: true,
    });
    expect(relyingPartyFromUrl("http://localhost:3121")).toEqual({
      rpID: "localhost",
      origin: "http://localhost:3121",
      secure: false,
    });
  });

  it("falls back to localhost:3000 in development", () => {
    expect(relyingParty({ NODE_ENV: "test" } as NodeJS.ProcessEnv).origin).toBe(
      "http://localhost:3000",
    );
  });
});

describe("PRF input", () => {
  it("is SHA-256 of the fixed label", () => {
    const expected = createHash("sha256").update("couples-budget/prf/v1").digest();
    expect(Buffer.from(prfInput()).equals(expected)).toBe(true);
    expect(prfInput()).toHaveLength(32);
  });
});

describe("cookies", () => {
  const expires = new Date("2027-01-31T00:00:00Z");

  it("uses the Auth.js session cookie name, __Secure- on https", () => {
    expect(sessionCookieName(true)).toBe("__Secure-authjs.session-token");
    expect(sessionCookieName(false)).toBe("authjs.session-token");
    expect(sessionCookieOptions(true, expires)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      expires,
    });
  });

  it("makes cb_unlock httpOnly, SameSite=Lax, Secure in production, with the session expiry", () => {
    expect(unlockCookieOptions(expires, { secure: false, production: false })).toEqual({
      httpOnly: true,
      secure: false,
      sameSite: "lax",
      path: "/",
      expires,
    });
    expect(unlockCookieOptions(expires, { secure: false, production: true }).secure).toBe(true);
    expect(unlockCookieOptions(expires, { secure: true, production: false }).secure).toBe(true);
  });

  it("keeps the challenge cookie strict and short-lived", () => {
    expect(challengeCookieOptions(true)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: "strict",
      path: "/",
      maxAge: 300,
    });
  });
});
