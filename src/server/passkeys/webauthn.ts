/**
 * WebAuthn registration and authentication against the Passkey table. Callers consume the
 * challenge first (challenges.ts) and pass it in. Integration-tested in webauthn.int.test.ts
 * with a software authenticator.
 *
 * Passkeys are discoverable (`residentKey: "required"`), always user-verified, and must support
 * the PRF extension: a credential that can't evaluate PRF is refused and never stored.
 */
import "server-only";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticatorTransport,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server";
import { db } from "@/lib/db";
import type { RelyingParty } from "./config";
import { PasskeyError } from "./errors";
import {
  parseAuthenticationResponse,
  parseRegistrationResponse,
  prfExtensionInputs,
  readPrfOutput,
  registrationSupportsPrf,
  withoutPrfOutput,
} from "./prf";

const TIMEOUT_MS = 120_000;

/** The library base64url-encodes string challenges as text; hand it the raw bytes instead. */
function challengeBytes(challenge: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Buffer.from(challenge, "base64url"));
}

export async function registrationOptions(input: {
  rp: RelyingParty;
  rpName: string;
  user: { id: string; email: string; name: string | null };
  challenge: string;
}): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const existing = await db.passkey.findMany({
    where: { userId: input.user.id },
    select: { credentialId: true, transports: true },
  });
  return generateRegistrationOptions({
    rpName: input.rpName,
    rpID: input.rp.rpID,
    userName: input.user.email,
    userDisplayName: input.user.name ?? input.user.email,
    userID: new TextEncoder().encode(input.user.id),
    // Bytes, so the options carry exactly the stored base64url challenge.
    challenge: challengeBytes(input.challenge),
    timeout: TIMEOUT_MS,
    attestationType: "none",
    excludeCredentials: existing.map((p) => ({ id: p.credentialId, transports: p.transports })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    extensions: prfExtensionInputs(),
  });
}

export interface StoredPasskey {
  id: string;
  credentialId: string;
}

/**
 * Verifies a new credential and stores it. Throws `prf_unsupported` (storing nothing) when the
 * credential can't evaluate PRF.
 */
export async function verifyRegistration(input: {
  rp: RelyingParty;
  userId: string;
  expectedChallenge: string;
  response: unknown;
}): Promise<StoredPasskey> {
  const response = parseRegistrationResponse(input.response);
  if (!response) throw new PasskeyError("invalid_response");

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: input.expectedChallenge,
      expectedOrigin: input.rp.origin,
      expectedRPID: input.rp.rpID,
      requireUserVerification: true,
    });
  } catch {
    throw new PasskeyError("verification_failed");
  }
  if (!verification.verified) throw new PasskeyError("verification_failed");

  if (!registrationSupportsPrf(response)) throw new PasskeyError("prf_unsupported");

  const info = verification.registrationInfo;
  const created = await db.passkey
    .create({
      data: {
        userId: input.userId,
        credentialId: info.credential.id,
        publicKey: Buffer.from(info.credential.publicKey),
        counter: BigInt(info.credential.counter),
        transports: info.credential.transports ?? response.response.transports ?? [],
        deviceType: info.credentialDeviceType,
        backedUp: info.credentialBackedUp,
      },
      select: { id: true, credentialId: true },
    })
    .catch(() => {
      // credentialId is unique: the same authenticator registered twice.
      throw new PasskeyError("verification_failed");
    });
  return created;
}

export async function authenticationOptions(input: {
  rp: RelyingParty;
  challenge: string;
  /** Signed in: only offer this user's passkeys. Null: any discoverable passkey. */
  userId: string | null;
  /** Narrow to one of the user's credentials (for example the one just used on /unlock). */
  credentialId?: string;
}): Promise<PublicKeyCredentialRequestOptionsJSON> {
  let allowCredentials: { id: string; transports?: AuthenticatorTransport[] }[] | undefined;
  if (input.userId) {
    const mine = await db.passkey.findMany({
      where: { userId: input.userId },
      select: { credentialId: true, transports: true },
    });
    const chosen = mine.filter((p) => !input.credentialId || p.credentialId === input.credentialId);
    allowCredentials = (chosen.length ? chosen : mine).map((p) => ({
      id: p.credentialId,
      transports: p.transports as AuthenticatorTransport[],
    }));
  }
  return generateAuthenticationOptions({
    rpID: input.rp.rpID,
    // Bytes, so the options carry exactly the stored base64url challenge.
    challenge: challengeBytes(input.challenge),
    timeout: TIMEOUT_MS,
    userVerification: "required",
    allowCredentials,
    extensions: prfExtensionInputs(),
  });
}

export interface VerifiedAssertion {
  userId: string;
  credentialId: string;
  /** 32 bytes. Use it for the family key and drop it: never store or log it. */
  prfOutput: Uint8Array;
}

/**
 * Verifies an assertion and returns its PRF output. With `userId`, the passkey must belong to
 * that user (`wrong_account` otherwise). Throws `prf_missing` when no PRF result came back.
 */
export async function verifyAssertion(input: {
  rp: RelyingParty;
  expectedChallenge: string;
  response: unknown;
  userId: string | null;
  now?: Date;
}): Promise<VerifiedAssertion> {
  const response = parseAuthenticationResponse(input.response);
  if (!response) throw new PasskeyError("invalid_response");

  const passkey = await db.passkey.findUnique({ where: { credentialId: response.id } });
  if (!passkey) throw new PasskeyError("unknown_credential");
  if (input.userId && passkey.userId !== input.userId) throw new PasskeyError("wrong_account");

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: withoutPrfOutput(response),
      expectedChallenge: input.expectedChallenge,
      expectedOrigin: input.rp.origin,
      expectedRPID: input.rp.rpID,
      requireUserVerification: true,
      credential: {
        id: passkey.credentialId,
        publicKey: new Uint8Array(passkey.publicKey),
        counter: Number(passkey.counter),
        transports: passkey.transports,
      },
    });
  } catch {
    throw new PasskeyError("verification_failed");
  }
  if (!verification.verified) throw new PasskeyError("verification_failed");

  await db.passkey.update({
    where: { id: passkey.id },
    data: {
      counter: BigInt(verification.authenticationInfo.newCounter),
      backedUp: verification.authenticationInfo.credentialBackedUp,
      lastUsedAt: input.now ?? new Date(),
    },
  });

  const prfOutput = readPrfOutput(response);
  if (!prfOutput) throw new PasskeyError("prf_missing");
  return { userId: passkey.userId, credentialId: passkey.credentialId, prfOutput };
}

export async function hasPasskey(userId: string): Promise<boolean> {
  return (await db.passkey.count({ where: { userId } })) > 0;
}

export interface PasskeySummary {
  id: string;
  deviceType: "multiDevice" | "singleDevice";
  backedUp: boolean;
  createdAt: Date;
  lastUsedAt: Date | null;
}

export async function listPasskeys(userId: string): Promise<PasskeySummary[]> {
  const rows = await db.passkey.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: { id: true, deviceType: true, backedUp: true, createdAt: true, lastUsedAt: true },
  });
  return rows.map((r) => ({
    ...r,
    deviceType: r.deviceType === "multiDevice" ? "multiDevice" : "singleDevice",
  }));
}

/**
 * Removes one of the user's passkeys and its family key wrap. Never the last one: a passkey
 * is required to use the app.
 */
export async function removePasskey(userId: string, passkeyId: string): Promise<void> {
  await db.$transaction(
    async (tx) => {
      const mine = await tx.passkey.findMany({
        where: { userId },
        select: { id: true, credentialId: true },
      });
      const target = mine.find((p) => p.id === passkeyId);
      if (!target) throw new PasskeyError("unknown_credential");
      if (mine.length <= 1) throw new PasskeyError("last_passkey");
      await tx.familyKeyWrap.deleteMany({ where: { credentialId: target.credentialId, userId } });
      await tx.passkey.delete({ where: { id: target.id } });
    },
    { isolationLevel: "Serializable" },
  );
}

/** The user's most recently created credential (usually the one on this device). */
export async function newestCredentialId(userId: string): Promise<string | null> {
  const row = await db.passkey.findFirst({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: { credentialId: true },
  });
  return row?.credentialId ?? null;
}

/** Which of the user's credentials can already unlock their family (have a passkey wrap). */
export async function wrappedCredentialIds(userId: string): Promise<string[]> {
  const wraps = await db.familyKeyWrap.findMany({
    where: { userId, kind: "passkey", credentialId: { not: null } },
    select: { credentialId: true },
  });
  return wraps.flatMap((w) => (w.credentialId ? [w.credentialId] : []));
}
