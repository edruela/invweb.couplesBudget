import type { KeyContext } from "../key-provider";

/** Environment variables (a plain record, so tests can pass their own). */
export type Env = Record<string, string | undefined>;

/**
 * The key context as additional authenticated data (AES-GCM, Google Cloud KMS) or as an
 * encryption context (AWS KMS). A wrap made for one family (or for the app key) can't be
 * unwrapped as another's.
 */
export function contextAad(context: KeyContext): string {
  return `couples-budget/v1|purpose=${context.purpose}|familyId=${context.familyId ?? ""}`;
}

export function contextMap(context: KeyContext): Record<string, string> {
  return {
    app: "couples-budget",
    purpose: context.purpose,
    ...(context.familyId ? { familyId: context.familyId } : {}),
  };
}
