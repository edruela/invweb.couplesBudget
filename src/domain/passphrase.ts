/**
 * Family passphrase rules (docs/encryption.md): at least 12 characters and not one character
 * repeated. Confirming it twice and the "can't be recovered" checkbox are checked by the form.
 */
export const MIN_PASSPHRASE_LENGTH = 12;
export const MAX_PASSPHRASE_LENGTH = 1024;

export type PassphraseProblem = "too_short" | "too_long" | "one_character";

export function checkPassphrase(passphrase: string): PassphraseProblem | null {
  // Count characters, not UTF-16 code units, so emoji and accents count once.
  const chars = Array.from(passphrase.normalize("NFC"));
  if (chars.length < MIN_PASSPHRASE_LENGTH) return "too_short";
  if (chars.length > MAX_PASSPHRASE_LENGTH) return "too_long";
  if (new Set(chars).size === 1) return "one_character";
  return null;
}
