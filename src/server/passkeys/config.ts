/**
 * Pure configuration helpers for WebAuthn: relying party, PRF input, cookie names and
 * attributes. No database, no Next.js: unit-tested in config.test.ts.
 */
import { createHash } from "node:crypto";
import { PRF_INPUT_LABEL, UNLOCK_COOKIE } from "@/server/crypto/contract";

export interface RelyingParty {
  /** The registrable domain passkeys are bound to, e.g. "budget.example.com" or "localhost". */
  rpID: string;
  /** The exact origin the browser reports, e.g. "https://budget.example.com". */
  origin: string;
  /** True when the app is served over https: secure cookie names and attributes. */
  secure: boolean;
}

/** The relying party for an app URL (AUTH_URL). */
export function relyingPartyFromUrl(appUrl: string): RelyingParty {
  const url = new URL(appUrl);
  return { rpID: url.hostname, origin: url.origin, secure: url.protocol === "https:" };
}

/** From AUTH_URL; local development falls back to http://localhost:3000. */
export function relyingParty(env: NodeJS.ProcessEnv = process.env): RelyingParty {
  return relyingPartyFromUrl(env.AUTH_URL || "http://localhost:3000");
}

/** The fixed PRF evaluation input: SHA-256(PRF_INPUT_LABEL). Not a secret. */
export function prfInput(): Uint8Array {
  return new Uint8Array(createHash("sha256").update(PRF_INPUT_LABEL, "utf8").digest());
}

export const CHALLENGE_TTL_MS = 5 * 60 * 1000;
/** Matches Auth.js's default `session.maxAge` (30 days), which src/auth.ts keeps. */
export const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Holds the random token that binds a WebAuthn challenge to this browser. */
export const CHALLENGE_COOKIE = "cb_webauthn";
/**
 * The same for the sign-in page's autofill request, which waits in the background while the
 * "Sign in with passkey" button can start its own: one cookie each, so neither overwrites the
 * other's challenge.
 */
export const AUTOFILL_CHALLENGE_COOKIE = "cb_webauthn_autofill";

/** The Auth.js session cookie name: the same rule Auth.js uses (`__Secure-` on https). */
export function sessionCookieName(secure: boolean): string {
  return secure ? "__Secure-authjs.session-token" : "authjs.session-token";
}

export interface CookieOptions {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax" | "strict";
  path: "/";
  expires?: Date;
  maxAge?: number;
}

/** Exactly the attributes Auth.js gives its session cookie. */
export function sessionCookieOptions(secure: boolean, expires: Date): CookieOptions {
  return { httpOnly: true, secure, sameSite: "lax", path: "/", expires };
}

/**
 * The cb_unlock cookie (docs/encryption.md, "Unlocking a session"): httpOnly, Secure in
 * production (and whenever the app runs on https), SameSite=Lax, same expiry as the session.
 */
export function unlockCookieOptions(
  expires: Date,
  { secure, production }: { secure: boolean; production: boolean },
): CookieOptions {
  return { httpOnly: true, secure: secure || production, sameSite: "lax", path: "/", expires };
}

export function challengeCookieOptions(secure: boolean): CookieOptions {
  return {
    httpOnly: true,
    secure,
    sameSite: "strict",
    path: "/",
    maxAge: CHALLENGE_TTL_MS / 1000,
  };
}

export { UNLOCK_COOKIE };
