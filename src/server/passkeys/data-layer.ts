/**
 * The one place where the passkey / unlock flows meet the data layer (docs/encryption.md,
 * src/server/crypto/contract.ts). Everything in src/server/passkeys and the unlock screens
 * imports the data layer from here, so the merge only has to touch this file.
 *
 * TEMP stub until data-layer merge: replace this whole file with
 *
 *   export {
 *     addPasskeyWrap,
 *     readSessionUnlock,
 *     storeSessionUnlock,
 *     unlockWithPasskey,
 *     unlockWithPassphrase,
 *   } from "@/server/crypto";
 *   export { createFamily } from "@/server/families";
 *   export { acceptInvite } from "@/server/invites";
 *   export { getActor, requireUnlockedActor } from "@/server/session";
 */
import "server-only";
import type { Actor, FamilyKey, FamilyKeyApi, SessionUnlockApi } from "@/server/crypto/contract";
import { requireMemberUser } from "@/server/session";

function notMerged(name: string): never {
  throw new Error(`${name} is provided by the data layer (not merged yet)`);
}

// TEMP stub until data-layer merge
export const unlockWithPassphrase: FamilyKeyApi["unlockWithPassphrase"] = async () =>
  notMerged("unlockWithPassphrase");
// TEMP stub until data-layer merge
export const addPasskeyWrap: FamilyKeyApi["addPasskeyWrap"] = async () =>
  notMerged("addPasskeyWrap");
// TEMP stub until data-layer merge
export const unlockWithPasskey: FamilyKeyApi["unlockWithPasskey"] = async () =>
  notMerged("unlockWithPasskey");
// TEMP stub until data-layer merge
export const storeSessionUnlock: SessionUnlockApi["storeSessionUnlock"] = async () =>
  notMerged("storeSessionUnlock");
// TEMP stub until data-layer merge
export const readSessionUnlock: SessionUnlockApi["readSessionUnlock"] = async () => null;

type Joined = Promise<{ familyId: string; familyKey: FamilyKey }>;

// TEMP stub until data-layer merge
export const createFamily: (
  actor: Actor,
  input: {
    familyName: unknown;
    yourName: unknown;
    currency: unknown;
    year: unknown;
    passphrase: unknown;
  },
) => Joined = async () => notMerged("createFamily");

// TEMP stub until data-layer merge
export const acceptInvite: (
  actor: Actor,
  input: { token: unknown; yourName: unknown; passphrase: unknown },
) => Joined = async () => notMerged("acceptInvite");

// TEMP stub until data-layer merge
export async function requireUnlockedActor(returnTo?: string): Promise<Actor> {
  const user = await requireMemberUser(returnTo);
  return { userId: user.id, familyKey: null };
}
