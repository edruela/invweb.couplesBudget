/**
 * WebAuthn challenges: random, short-lived (5 minutes), single use, bound to one browser (a
 * random token in the cb_webauthn cookie; only its hash is stored) and, when someone is signed
 * in, to that user. Integration-tested in challenges.int.test.ts.
 */
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { WebAuthnPurpose } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { CHALLENGE_TTL_MS } from "./config";
import { PasskeyError } from "./errors";

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("base64url");
}

export interface IssuedChallenge {
  /** Goes into the cb_webauthn cookie. */
  token: string;
  /** base64url; goes into the WebAuthn options. */
  challenge: string;
  expiresAt: Date;
}

export async function issueChallenge(input: {
  purpose: WebAuthnPurpose;
  userId: string | null;
  now?: Date;
}): Promise<IssuedChallenge> {
  const now = input.now ?? new Date();
  const token = randomBytes(32).toString("base64url");
  const challenge = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS);
  // Keep the table small: old challenges are useless.
  await db.webAuthnChallenge.deleteMany({ where: { expiresAt: { lt: now } } });
  await db.webAuthnChallenge.create({
    data: {
      tokenHash: hashToken(token),
      purpose: input.purpose,
      challenge,
      userId: input.userId,
      expiresAt,
    },
  });
  return { token, challenge, expiresAt };
}

/**
 * Takes the challenge for this browser token and deletes it, so it can never be used again
 * (even when the rest of the check fails). Throws `challenge_invalid` when it's missing,
 * already used, expired, for another purpose, or for another user.
 */
export async function consumeChallenge(input: {
  token: string | undefined;
  purpose: WebAuthnPurpose;
  /** The signed-in user, or null when nobody is signed in. */
  userId: string | null;
  now?: Date;
}): Promise<string> {
  if (!input.token) throw new PasskeyError("challenge_invalid");
  const now = input.now ?? new Date();
  // delete() is atomic: of two concurrent uses, only one gets the row.
  const row = await db.webAuthnChallenge
    .delete({ where: { tokenHash: hashToken(input.token) } })
    .catch(() => null);
  if (!row) throw new PasskeyError("challenge_invalid");
  if (row.expiresAt.getTime() <= now.getTime()) throw new PasskeyError("challenge_invalid");
  if (row.purpose !== input.purpose) throw new PasskeyError("challenge_invalid");
  // A challenge issued to a signed-in user only works for that user; one issued while signed
  // out only works while still signed out.
  if (row.userId !== input.userId) throw new PasskeyError("challenge_invalid");
  return row.challenge;
}
