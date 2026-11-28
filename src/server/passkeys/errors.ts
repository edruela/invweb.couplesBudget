/** Expected passkey failures. The UI shows `passkeys.errors.<code>`. */
export type PasskeyErrorCode =
  /** The challenge is missing, used, expired, or belongs to someone else. */
  | "challenge_invalid"
  /** The browser sent something that isn't a WebAuthn response. */
  | "invalid_response"
  /** The signature, origin, RP id or user verification didn't check out. */
  | "verification_failed"
  /** No passkey with this credential id (or not this user's). */
  | "unknown_credential"
  /** The new credential can't evaluate PRF: it can't unlock family data. */
  | "prf_unsupported"
  /** The assertion came back without a PRF result. */
  | "prf_missing"
  /** The passkey belongs to another account than the one signed in. */
  | "wrong_account"
  /** Not signed in. */
  | "signed_out"
  /** Removing it would leave the account without a passkey. */
  | "last_passkey";

export class PasskeyError extends Error {
  constructor(readonly code: PasskeyErrorCode) {
    super(code);
    this.name = "PasskeyError";
  }
}

/** HTTP status for a passkey error in the API routes. */
export function passkeyErrorStatus(code: PasskeyErrorCode): number {
  switch (code) {
    case "signed_out":
      return 401;
    case "wrong_account":
      return 403;
    case "unknown_credential":
      return 404;
    case "last_passkey":
      return 409;
    case "prf_unsupported":
    case "prf_missing":
      return 422;
    default:
      return 400;
  }
}

/** Codes thrown by the data layer as ServiceError that the unlock screens explain. */
export type UnlockErrorCode = "wrong_passphrase" | "unlock_locked" | "not_member";

/** The `code` of a ServiceError-like error, without depending on the ServiceErrorCode union. */
export function errorCode(error: unknown): string | null {
  if (error instanceof PasskeyError) return error.code;
  if (
    error instanceof Error &&
    error.name === "ServiceError" &&
    typeof (error as { code?: unknown }).code === "string"
  ) {
    return (error as unknown as { code: string }).code;
  }
  return null;
}
