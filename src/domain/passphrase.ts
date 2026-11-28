/**
 * Family passphrase rules (docs/encryption.md): at least 12 characters, not all the same
 * character, typed twice, plus a friendly strength hint. Pure; used by the forms and actions.
 */

export const PASSPHRASE_MIN_LENGTH = 12;

export type PassphraseProblem = "required" | "too_short" | "all_same" | "mismatch";

/** Counts user-perceived characters, so an emoji counts once. */
function length(value: string): number {
  return Array.from(value).length;
}

/** The first problem with a new passphrase and its confirmation, or null when it's fine. */
export function passphraseProblem(passphrase: string, confirm?: string): PassphraseProblem | null {
  if (passphrase.length === 0) return "required";
  if (length(passphrase) < PASSPHRASE_MIN_LENGTH) return "too_short";
  if (new Set(Array.from(passphrase)).size === 1) return "all_same";
  if (confirm !== undefined && confirm !== passphrase) return "mismatch";
  return null;
}

/**
 * Field problems for the "choose a family passphrase" form (field → code), or null when the
 * passphrase, its confirmation and the recovery checkbox are all fine.
 */
export function newPassphraseFieldProblems(input: {
  passphrase: string;
  confirm: string;
  understood: boolean;
}): Record<string, string> | null {
  const fields: Record<string, string> = {};
  const problem = passphraseProblem(input.passphrase, input.confirm);
  if (problem === "mismatch") fields.passphraseConfirm = problem;
  else if (problem) fields.passphrase = problem;
  if (!input.understood) fields.understood = "required";
  return Object.keys(fields).length ? fields : null;
}

/** Reads the passphrase form fields (names used by NewPassphraseFields). */
export function newPassphraseInput(form: FormData) {
  return {
    passphrase: String(form.get("passphrase") ?? ""),
    confirm: String(form.get("passphraseConfirm") ?? ""),
    understood: form.get("understood") === "on",
  };
}

export type PassphraseStrength = "weak" | "fair" | "strong";

/**
 * A rough, friendly hint (not a security guarantee): longer phrases with several words or
 * kinds of characters are stronger. Anything under the minimum is weak.
 */
export function passphraseStrength(passphrase: string): PassphraseStrength {
  const len = length(passphrase);
  if (len < PASSPHRASE_MIN_LENGTH || new Set(Array.from(passphrase)).size < 5) return "weak";
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9\s]/].filter((re) =>
    re.test(passphrase),
  ).length;
  const words = passphrase.trim().split(/\s+/).filter(Boolean).length;
  if (len >= 20 && (words >= 4 || kinds >= 3)) return "strong";
  if (len >= 16 && kinds >= 3) return "strong";
  return "fair";
}
