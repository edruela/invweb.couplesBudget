/** Form state for the passphrase / passkey forms (onboarding, invite, unlock, settings). */
export type UnlockFormState =
  | { status: "idle" }
  | { status: "ok" }
  | {
      status: "error";
      /** A passkey, unlock or service error code; see UnlockFormMessage for the wording. */
      error: string;
      /** Field name → problem code (e.g. passphrase → too_short). */
      fields?: Record<string, string>;
      /** After a wrong passphrase: tries left before unlocking locks for a while. */
      attemptsLeft?: number;
      /** ISO time when a passphrase lockout ends. */
      lockedUntil?: string;
    };

export const unlockIdle: UnlockFormState = { status: "idle" };
