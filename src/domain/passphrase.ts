/**
 * Family passphrase rules (docs/encryption.md): at least 12 characters, at most 1024, not one
 * character repeated, typed twice, plus a friendly strength hint. Pure; shared by the forms,
 * the actions and the server (which re-checks with `checkPassphrase`).
 */

export const MIN_PASSPHRASE_LENGTH = 12;
export const MAX_PASSPHRASE_LENGTH = 1024;
/** Kept for the forms. */
export const PASSPHRASE_MIN_LENGTH = MIN_PASSPHRASE_LENGTH;

/** Problems the server checks. */
export type PassphraseRuleProblem = "too_short" | "too_long" | "one_character";
/** Problems the forms show (adds an empty field and a mismatched confirmation). */
export type PassphraseProblem = "required" | PassphraseRuleProblem | "mismatch";

/** Counts user-perceived characters (after NFC), so emoji and accents count once. */
function chars(value: string): string[] {
  return Array.from(value.normalize("NFC"));
}

function length(value: string): number {
  return chars(value).length;
}

export function checkPassphrase(passphrase: string): PassphraseRuleProblem | null {
  const list = chars(passphrase);
  if (list.length < MIN_PASSPHRASE_LENGTH) return "too_short";
  if (list.length > MAX_PASSPHRASE_LENGTH) return "too_long";
  if (new Set(list).size === 1) return "one_character";
  return null;
}

/** The first problem with a new passphrase and its confirmation, or null when it's fine. */
export function passphraseProblem(passphrase: string, confirm?: string): PassphraseProblem | null {
  if (passphrase.length === 0) return "required";
  const rule = checkPassphrase(passphrase);
  if (rule) return rule;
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
  if (len < MIN_PASSPHRASE_LENGTH || new Set(chars(passphrase)).size < 5) return "weak";
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9\s]/].filter((re) =>
    re.test(passphrase),
  ).length;
  const words = passphrase.trim().split(/\s+/).filter(Boolean).length;
  if (len >= 20 && (words >= 4 || kinds >= 3)) return "strong";
  if (len >= 16 && kinds >= 3) return "strong";
  return "fair";
}
