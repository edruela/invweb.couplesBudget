/**
 * The passkey flows of docs/encryption.md ("Unlocking a session", "Flows"), on top of
 * webauthn.ts, the challenge store, the cookies, and the data layer contract.
 */
import "server-only";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server";
import type { FamilyKey } from "@/server/crypto/contract";
import { safeCallbackUrl } from "@/lib/safe-redirect";
import { db } from "@/lib/db";
import { getSessionUser, type SessionUser } from "@/server/session";
import { findFamilyContext } from "@/server/tenant";
import { consumeChallenge, issueChallenge } from "./challenges";
import { relyingParty, SESSION_MAX_AGE_MS } from "./config";
import { storeSessionUnlock, unlockWithPasskey } from "./data-layer";
import { PasskeyError } from "./errors";
import {
  createAuthSession,
  currentSessionToken,
  sessionExpiry,
  setChallengeCookie,
  setUnlockCookie,
  takeChallengeCookie,
} from "./session-cookies";
import {
  authenticationOptions,
  registrationOptions,
  verifyAssertion,
  verifyRegistration,
  type StoredPasskey,
  type VerifiedAssertion,
} from "./webauthn";

async function requireSignedIn(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new PasskeyError("signed_out");
  return user;
}

export async function beginRegistration(
  rpName: string,
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const user = await requireSignedIn();
  const issued = await issueChallenge({ purpose: "registration", userId: user.id });
  await setChallengeCookie(issued.token);
  return registrationOptions({ rp: relyingParty(), rpName, user, challenge: issued.challenge });
}

export async function finishRegistration(response: unknown): Promise<StoredPasskey> {
  const user = await requireSignedIn();
  const expectedChallenge = await consumeChallenge({
    token: await takeChallengeCookie(),
    purpose: "registration",
    userId: user.id,
  });
  return verifyRegistration({ rp: relyingParty(), userId: user.id, expectedChallenge, response });
}

export async function beginAuthentication(input: {
  credentialId?: string;
  /** The sign-in page's autofill (conditional) request: its own challenge cookie. */
  autofill?: boolean;
}): Promise<PublicKeyCredentialRequestOptionsJSON> {
  const user = await getSessionUser();
  const issued = await issueChallenge({ purpose: "authentication", userId: user?.id ?? null });
  await setChallengeCookie(issued.token, { autofill: input.autofill === true });
  return authenticationOptions({
    rp: relyingParty(),
    challenge: issued.challenge,
    userId: user?.id ?? null,
    credentialId: input.credentialId,
  });
}

/** Verifies an assertion made by the signed-in user (onboarding, invite, /unlock). */
export async function assertSignedInUser(response: unknown): Promise<VerifiedAssertion> {
  const user = await requireSignedIn();
  return verifyFor(user.id, response);
}

async function verifyFor(userId: string | null, response: unknown, autofill = false) {
  const expectedChallenge = await consumeChallenge({
    token: await takeChallengeCookie({ autofill }),
    purpose: "authentication",
    userId,
  });
  return verifyAssertion({ rp: relyingParty(), expectedChallenge, response, userId });
}

/**
 * Stores the family key for this browser's session and hands the unlock key to the browser
 * (cb_unlock, same expiry as the session).
 */
export async function unlockCurrentSession(input: {
  familyId: string;
  familyKey: FamilyKey;
  sessionToken?: string;
}): Promise<void> {
  const sessionToken = input.sessionToken ?? (await currentSessionToken());
  if (!sessionToken) throw new PasskeyError("signed_out");
  const value = await storeSessionUnlock({
    sessionToken,
    familyId: input.familyId,
    familyKey: input.familyKey,
  });
  const expires = (await sessionExpiry(sessionToken)) ?? new Date(Date.now() + SESSION_MAX_AGE_MS);
  await setUnlockCookie(value, expires);
}

export type PasskeySignInResult =
  | { status: "unlocked"; redirect: string }
  /** Signed in, but this credential has no wrap yet: the family passphrase is needed once. */
  | { status: "needs_passphrase"; credentialId: string; redirect: string }
  /** Signed in, no family yet (onboarding or an invite comes next). */
  | { status: "no_family"; redirect: string };

/**
 * "Sign in with passkey" (and the one-tap unlock on /unlock): verifies the assertion, signs the
 * user in when they aren't yet (a new Auth.js session), and unlocks the session with the
 * credential's family key wrap.
 */
export async function passkeySignIn(input: {
  response: unknown;
  next: unknown;
  /** The assertion came from the autofill request (see beginAuthentication). */
  autofill?: boolean;
}): Promise<PasskeySignInResult> {
  const signedIn = await getSessionUser();
  const assertion = await verifyFor(signedIn?.id ?? null, input.response, input.autofill === true);

  let sessionToken: string;
  if (signedIn) {
    const token = await currentSessionToken();
    if (!token) throw new PasskeyError("signed_out");
    sessionToken = token;
  } else {
    sessionToken = (await createAuthSession(assertion.userId)).sessionToken;
  }

  const next = safeCallbackUrl(input.next);
  const unlocked = await unlockWithPasskey(assertion);
  if (unlocked) {
    await unlockCurrentSession({ ...unlocked, sessionToken });
    return { status: "unlocked", redirect: next === "/" ? "/dashboard" : next };
  }
  if (!(await findFamilyContext(assertion.userId))) return { status: "no_family", redirect: next };
  return {
    status: "needs_passphrase",
    credentialId: assertion.credentialId,
    redirect: `/unlock?next=${encodeURIComponent(next)}`,
  };
}

export const MAX_FAILED_UNLOCKS = 5;

export interface UnlockAttempts {
  /** Wrong passphrases left before unlocking locks for 15 minutes. */
  attemptsLeft: number;
  lockedUntil: Date | null;
}

/** For the attempt-limit messages on the passphrase forms. */
export async function unlockAttempts(userId: string, now = new Date()): Promise<UnlockAttempts> {
  const m = await db.membership.findUnique({
    where: { userId },
    select: { failedUnlocks: true, unlockLockedUntil: true },
  });
  const lockedUntil =
    m?.unlockLockedUntil && m.unlockLockedUntil.getTime() > now.getTime()
      ? m.unlockLockedUntil
      : null;
  return {
    attemptsLeft: Math.max(0, MAX_FAILED_UNLOCKS - (m?.failedUnlocks ?? 0)),
    lockedUntil,
  };
}
