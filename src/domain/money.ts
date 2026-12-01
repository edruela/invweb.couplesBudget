/**
 * Money helpers. Amounts are always integers in fixed hundredths ("cents"), whatever the family
 * currency: currency is display only, so switching it never changes stored values.
 * Never use floats for money: parsing works on the digit string.
 */

export type MinorUnits = number;

/** Stored amounts have two fixed decimals: 2150.50 is stored as 215050. */
export const STORAGE_FRACTION_DIGITS = 2;
const SCALE = 10 ** STORAGE_FRACTION_DIGITS;

/** Display precision of an ISO 4217 currency (USD → 2, JPY → 0). Display only. */
export function currencyFractionDigits(currency: string): number {
  return (
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

export type ParseAmountResult =
  { ok: true; minor: MinorUnits } | { ok: false; reason: "empty" | "not_a_number" };

export interface ParseAmountOptions {
  currency: string;
  /** Decimal separator used in the input. Defaults to ".". The other of "." and "," is the thousands separator. */
  decimalSeparator?: "." | ",";
}

const CURRENCY_SYMBOLS = /\p{Sc}/gu;
const WHITESPACE = /[\s\u00A0\u202F]/g;

function isoCodePattern(currency: string): RegExp {
  const code = currency.replace(/[^A-Za-z]/g, "");
  return new RegExp(`^${code}|${code}$`, "gi");
}

/**
 * Parses a human-entered amount such as "$2,150", "2150.5", "USD 1,234.56" or "-12" into minor
 * stored hundredths. Currency symbols, the family's ISO code, spaces and thousands separators are
 * stripped. More than two decimals are rounded half away from zero.
 */
export function parseAmount(raw: string, options: ParseAmountOptions): ParseAmountResult {
  const decimalSeparator = options.decimalSeparator ?? ".";
  const thousandsSeparator = decimalSeparator === "." ? "," : ".";

  let text = raw.trim();
  if (text === "") return { ok: false, reason: "empty" };

  text = text
    .replace(CURRENCY_SYMBOLS, "")
    .replace(WHITESPACE, "")
    .replace(isoCodePattern(options.currency), "")
    .replace(WHITESPACE, "");

  let negative = false;
  if (text.startsWith("-") || text.startsWith("\u2212")) {
    negative = true;
    text = text.slice(1);
  } else if (text.startsWith("+")) {
    text = text.slice(1);
  }

  text = text.split(thousandsSeparator).join("").replace(/'/g, "");
  if (decimalSeparator === ",") text = text.replace(",", ".");

  const match = /^(\d+)(?:\.(\d*))?$|^\.(\d+)$/.exec(text);
  if (!match) return { ok: false, reason: "not_a_number" };

  const whole = match[1] ?? "0";
  const fraction = match[2] ?? match[3] ?? "";
  const digits = STORAGE_FRACTION_DIGITS;

  const padded = (fraction + "0".repeat(digits)).slice(0, digits);
  // The fraction is ASCII digits, so comparing the next digit as text is exact.
  const roundUp = (fraction[digits] ?? "0") >= "5";

  let minor = BigInt(whole + padded);
  if (roundUp) minor += 1n;
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) return { ok: false, reason: "not_a_number" };

  // nosemgrep: cb-float-money -- minor is a whole BigInt below MAX_SAFE_INTEGER, so Number() is exact (review 2027-05-30)
  const value = Number(minor);
  return { ok: true, minor: negative && value !== 0 ? -value : value };
}

/** Converts stored hundredths to the number Intl.NumberFormat expects. Display only. */
export function minorToMajor(minor: MinorUnits): number {
  return minor / SCALE;
}

export interface FormatMoneyOptions {
  currency: string;
  language: string;
  /** Drop the fraction when the amount is whole (for example "$2,150" instead of "$2,150.00"). */
  compact?: boolean;
}

export function formatMoney(minor: MinorUnits, options: FormatMoneyOptions): string {
  const digits = currencyFractionDigits(options.currency);
  const whole = minor % SCALE === 0;
  return new Intl.NumberFormat(options.language, {
    style: "currency",
    currency: options.currency,
    minimumFractionDigits: options.compact && whole ? 0 : digits,
    maximumFractionDigits: digits,
  }).format(minorToMajor(minor));
}

/** Stored hundredths as plain text for an input field: 450000 → "4500", 450050 → "4500.50". */
export function minorToInput(minor: MinorUnits): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / SCALE);
  const cents = abs % SCALE;
  return cents === 0 ? `${sign}${whole}` : `${sign}${whole}.${String(cents).padStart(2, "0")}`;
}
