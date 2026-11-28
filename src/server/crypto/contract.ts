/**
 * Contract between the data layer (family keys, encrypted storage, actors) and the passkey /
 * unlock flows. See docs/encryption.md. The data-layer work implements these; the passkey work
 * calls them. Keep signatures stable; change docs/encryption.md first if they must change.
 */
import "server-only";

declare const familyKeyBrand: unique symbol;
/** 32 random bytes. Only ever in memory, for the duration of a request. */
export type FamilyKey = Uint8Array & { readonly [familyKeyBrand]: true };

/** Who is calling a service, and the family key if their session is unlocked. */
export interface Actor {
  userId: string;
  familyKey: FamilyKey | null;
}

export const UNLOCK_COOKIE = "cb_unlock";
/** Fixed PRF evaluation input: SHA-256("couples-budget/prf/v1"), base64url. */
export const PRF_INPUT_LABEL = "couples-budget/prf/v1";

export interface FamilyKeyApi {
  /**
   * Unwraps the family key with the family passphrase (joining, or a device without a passkey
   * wrap yet). Counts failures per membership: 5 wrong in a row lock unlocking for 15 minutes.
   * Throws ServiceError("wrong_passphrase" | "unlock_locked" | "not_member").
   */
  unlockWithPassphrase(input: {
    userId: string;
    familyId: string;
    passphrase: string;
  }): Promise<FamilyKey>;

  /** Stores the family key wrapped for one passkey credential (PRF output → HKDF → AES-GCM → provider). */
  addPasskeyWrap(input: {
    familyId: string;
    userId: string;
    credentialId: string;
    prfOutput: Uint8Array;
    familyKey: FamilyKey;
  }): Promise<void>;

  /** Unwraps with a passkey's PRF output. Null when this credential has no wrap yet. */
  unlockWithPasskey(input: {
    userId: string;
    credentialId: string;
    prfOutput: Uint8Array;
  }): Promise<{ familyId: string; familyKey: FamilyKey } | null>;
}

export interface SessionUnlockApi {
  /**
   * Encrypts the family key into Session.unlockWrapped with a fresh random unlock key and
   * returns that key (base64url) for the cb_unlock cookie. The server never stores it.
   */
  storeSessionUnlock(input: {
    sessionToken: string;
    familyId: string;
    familyKey: FamilyKey;
  }): Promise<string>;

  /** Reverses storeSessionUnlock. Null when missing, expired or tampered. */
  readSessionUnlock(input: {
    sessionToken: string;
    cookieValue: string;
  }): Promise<{ familyId: string; familyKey: FamilyKey } | null>;
}
