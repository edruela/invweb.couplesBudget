/**
 * Family encryption for the app (docs/encryption.md), bound to the app's database client and the
 * configured key provider. Services use `familyCrypto` and `identity`; the passkey / unlock flows
 * use `familyKeys` and `sessionUnlock` (the contract in ./contract.ts).
 */
import "server-only";
import { db } from "@/lib/db";
import { ServiceError } from "../errors";
import type { Actor, FamilyKey, FamilyKeyApi, SessionUnlockApi } from "./contract";
import * as core from "./core";
import { DecryptError, type SubKeys } from "./primitives";
import { keyProviders } from "./providers";

export type { Actor, FamilyKey, FamilyKeyApi, SessionUnlockApi } from "./contract";
export { PRF_INPUT_LABEL, UNLOCK_COOKIE } from "./contract";
export {
  asFamilyKey,
  generateFamilyKey,
  MAX_UNLOCK_ATTEMPTS,
  UNLOCK_LOCK_MS,
  type FamilyCipher,
  type IdentityCipher,
} from "./core";

// ---------- App key ----------

let appKey: Promise<SubKeys> | null = null;

/** Names and emails (app key). The app key is loaded once per process and kept in memory. */
export async function identity(): Promise<core.IdentityCipher> {
  appKey ??= core.loadAppKey(db, keyProviders()).catch((error: unknown) => {
    appKey = null;
    throw error;
  });
  return core.identityCipher(await appKey);
}

// ---------- Family data ----------

const ciphers = new WeakMap<Uint8Array, core.FamilyCipher>();

/**
 * Encrypts and decrypts the family's data for a service call. Throws `family_locked` when the
 * actor's session isn't unlocked. A key for another family simply fails to decrypt (the AAD
 * names the family), so it can't be used to read or write this one.
 */
export function familyCrypto(actor: Actor, ctx: { familyId: string }): core.FamilyCipher {
  if (!actor.familyKey) throw new ServiceError("family_locked");
  const cached = ciphers.get(actor.familyKey);
  if (cached && cached.familyId === ctx.familyId) return cached;
  const cipher = core.familyCipher(ctx.familyId, actor.familyKey);
  ciphers.set(actor.familyKey, cipher);
  return cipher;
}

/** Writes the family's recovery wrap (inside the family-creation transaction). */
export function writeRecoveryWrap(
  client: core.Client,
  input: { familyId: string; familyKey: FamilyKey; passphrase: string },
) {
  return core.writeRecoveryWrap(client, keyProviders(), input);
}

function attemptError(reason: "wrong_passphrase" | "unlock_locked"): never {
  throw new ServiceError(reason);
}

/**
 * Checks the family passphrase of an invite's family before the invitee joins. Attempts are
 * counted on the invite (the invitee has no membership yet). Throws `wrong_passphrase` or
 * `unlock_locked`.
 */
export async function unlockForInvite(input: {
  inviteId: string;
  familyId: string;
  passphrase: string;
}): Promise<FamilyKey> {
  const outcome = await core.limitedAttempt(core.attemptCounter(db, "invite", input.inviteId), () =>
    core.recoverFamilyKey(db, keyProviders(), input),
  );
  return outcome.ok ? outcome.value : attemptError(outcome.reason);
}

// ---------- Contract: family keys ----------

async function unlockWithPassphrase(input: {
  userId: string;
  familyId: string;
  passphrase: string;
}): Promise<FamilyKey> {
  const membership = await db.membership.findFirst({
    where: { userId: input.userId, familyId: input.familyId },
    select: { id: true },
  });
  if (!membership) throw new ServiceError("not_member");
  const outcome = await core.limitedAttempt(
    core.attemptCounter(db, "membership", membership.id),
    () => core.recoverFamilyKey(db, keyProviders(), input),
  );
  return outcome.ok ? outcome.value : attemptError(outcome.reason);
}

async function addPasskeyWrap(input: {
  familyId: string;
  userId: string;
  credentialId: string;
  prfOutput: Uint8Array;
  familyKey: FamilyKey;
}): Promise<void> {
  const membership = await db.membership.findFirst({
    where: { userId: input.userId, familyId: input.familyId },
    select: { id: true },
  });
  if (!membership) throw new ServiceError("not_member");
  await core.writePasskeyWrap(db, keyProviders(), input);
}

async function unlockWithPasskey(input: {
  userId: string;
  credentialId: string;
  prfOutput: Uint8Array;
}): Promise<{ familyId: string; familyKey: FamilyKey } | null> {
  try {
    return await core.unwrapWithPasskey(db, keyProviders(), input);
  } catch (error) {
    // A PRF output that doesn't open the wrap: treat it like a missing wrap, so the user is asked
    // for the passphrase once and the wrap is rewritten for this credential.
    if (error instanceof DecryptError) {
      console.warn("Passkey wrap could not be opened; asking for the passphrase instead");
      return null;
    }
    throw error;
  }
}

export const familyKeys: FamilyKeyApi = { unlockWithPassphrase, addPasskeyWrap, unlockWithPasskey };

// ---------- Contract: session unlock ----------

export const sessionUnlock: SessionUnlockApi = {
  storeSessionUnlock: (input) => core.storeSessionUnlock(db, input),
  readSessionUnlock: (input) => core.readSessionUnlock(db, input),
};

export { unlockWithPassphrase, addPasskeyWrap, unlockWithPasskey };
export const { storeSessionUnlock, readSessionUnlock } = sessionUnlock;
