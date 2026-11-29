/**
 * Cookies for the passkey flows: the Auth.js session cookie (when a passkey signs someone in),
 * cb_unlock, and the challenge binding cookie. Works in route handlers and server actions.
 */
import "server-only";
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import {
  CHALLENGE_COOKIE,
  challengeCookieOptions,
  relyingParty,
  SESSION_MAX_AGE_MS,
  sessionCookieName,
  sessionCookieOptions,
  UNLOCK_COOKIE,
  unlockCookieOptions,
} from "./config";

const production = () => process.env.NODE_ENV === "production";

/** The Auth.js session token of this request, if any. */
export async function currentSessionToken(): Promise<string | null> {
  const jar = await cookies();
  return (
    jar.get(sessionCookieName(relyingParty().secure))?.value ??
    jar.get(sessionCookieName(!relyingParty().secure))?.value ??
    null
  );
}

/**
 * Creates an Auth.js database session for the user and sets the same cookie Auth.js would.
 * Used after a verified passkey assertion, the passkey equivalent of following a magic link.
 */
export async function createAuthSession(
  userId: string,
  now = new Date(),
): Promise<{ sessionToken: string; expires: Date }> {
  const sessionToken = randomBytes(32).toString("base64url");
  const expires = new Date(now.getTime() + SESSION_MAX_AGE_MS);
  await db.session.create({ data: { sessionToken, userId, expires } });
  const { secure } = relyingParty();
  (await cookies()).set(
    sessionCookieName(secure),
    sessionToken,
    sessionCookieOptions(secure, expires),
  );
  return { sessionToken, expires };
}

export async function sessionExpiry(sessionToken: string): Promise<Date | null> {
  const row = await db.session.findUnique({
    where: { sessionToken },
    select: { expires: true },
  });
  return row?.expires ?? null;
}

/** Hands the unlock key to the browser (never stored on the server). */
export async function setUnlockCookie(value: string, expires: Date): Promise<void> {
  (await cookies()).set(
    UNLOCK_COOKIE,
    value,
    unlockCookieOptions(expires, { secure: relyingParty().secure, production: production() }),
  );
}

export async function readUnlockCookie(): Promise<string | null> {
  return (await cookies()).get(UNLOCK_COOKIE)?.value ?? null;
}

export async function clearUnlockCookie(): Promise<void> {
  (await cookies()).delete(UNLOCK_COOKIE);
}

export async function setChallengeCookie(token: string): Promise<void> {
  (await cookies()).set(CHALLENGE_COOKIE, token, challengeCookieOptions(relyingParty().secure));
}

/** Reads and clears the challenge cookie: a challenge is only ever tried once. */
export async function takeChallengeCookie(): Promise<string | undefined> {
  const jar = await cookies();
  const token = jar.get(CHALLENGE_COOKIE)?.value;
  if (token) jar.delete(CHALLENGE_COOKIE);
  return token;
}
