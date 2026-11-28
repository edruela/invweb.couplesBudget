/**
 * Expense import (v0): validates the CSV exported from the family's finance system.
 * Pure functions only; saving and merging live elsewhere.
 */
import { parseCsv } from "./csv";
import { parseAmount, type MinorUnits } from "./money";

export type Bucket = "regular" | "special";

export const REQUIRED_COLUMNS = ["category", "subcategory", "bucket", "amount"] as const;
export const OPTIONAL_COLUMNS = ["previous_amount"] as const;
type Column = (typeof REQUIRED_COLUMNS)[number] | (typeof OPTIONAL_COLUMNS)[number];

export interface ImportRow {
  line: number;
  category: string;
  subcategory: string;
  bucket: Bucket;
  /** Minor units: per month for regular, per year for special. */
  amount: MinorUnits;
  previousAmount: MinorUnits | null;
  key: string;
}

export type RowProblem =
  | { code: "missing_value"; column: (typeof REQUIRED_COLUMNS)[number] }
  | { code: "unknown_bucket"; value: string }
  | { code: "amount_not_above_zero"; value: string }
  | { code: "previous_amount_not_a_number"; value: string }
  | { code: "duplicate"; firstLine: number }
  | { code: "matches_manual_expense" };

export interface SkippedRow {
  line: number;
  raw: Partial<Record<Column, string>>;
  problems: RowProblem[];
}

export type FileProblem =
  | { code: "empty_file" }
  | { code: "unsupported_encoding" }
  | { code: "missing_columns"; columns: string[] };

/**
 * Import files must be UTF-8 CSV. Decodes strictly: returns null when the bytes aren't valid
 * UTF-8 (for example a Windows-1252 export), so the user gets a clear message instead of
 * garbled names.
 */
export function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export interface ImportValidation {
  fileProblems: FileProblem[];
  rows: ImportRow[];
  skipped: SkippedRow[];
}

export interface ValidateImportOptions {
  currency: string;
  decimalSeparator?: "." | ",";
}

/** Case-insensitive identity of an expense: category + subcategory is unique within a budget year. */
export function expenseKey(category: string, subcategory: string): string {
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLocaleLowerCase("en");
  return `${norm(category)}\u001f${norm(subcategory)}`;
}

export function validateImport(text: string, options: ValidateImportOptions): ImportValidation {
  // U+FFFD means the file was decoded from something that wasn't UTF-8.
  if (text.includes("\uFFFD")) {
    return { fileProblems: [{ code: "unsupported_encoding" }], rows: [], skipped: [] };
  }
  const records = parseCsv(text);
  const header = records[0];
  if (!header) return { fileProblems: [{ code: "empty_file" }], rows: [], skipped: [] };

  const index = new Map<string, number>();
  header.fields.forEach((name, i) => {
    const key = name.trim().toLowerCase();
    if (!index.has(key)) index.set(key, i);
  });

  const missing = REQUIRED_COLUMNS.filter((c) => !index.has(c));
  if (missing.length > 0) {
    return { fileProblems: [{ code: "missing_columns", columns: missing }], rows: [], skipped: [] };
  }

  const rows: ImportRow[] = [];
  const skipped: SkippedRow[] = [];
  const firstLineByKey = new Map<string, number>();
  const amountOptions = { currency: options.currency, decimalSeparator: options.decimalSeparator };

  for (const record of records.slice(1)) {
    const get = (column: Column) => {
      const i = index.get(column);
      return i === undefined ? "" : (record.fields[i] ?? "").trim();
    };
    const raw: SkippedRow["raw"] = {
      category: get("category"),
      subcategory: get("subcategory"),
      bucket: get("bucket"),
      amount: get("amount"),
      ...(index.has("previous_amount") ? { previous_amount: get("previous_amount") } : {}),
    };

    const problems: RowProblem[] = [];
    for (const column of REQUIRED_COLUMNS) {
      if (get(column) === "") problems.push({ code: "missing_value", column });
    }

    const bucketText = get("bucket").toLowerCase();
    if (bucketText !== "" && bucketText !== "regular" && bucketText !== "special") {
      problems.push({ code: "unknown_bucket", value: get("bucket") });
    }

    let amount: MinorUnits | null = null;
    if (get("amount") !== "") {
      const parsed = parseAmount(get("amount"), amountOptions);
      if (parsed.ok && parsed.minor > 0) amount = parsed.minor;
      else problems.push({ code: "amount_not_above_zero", value: get("amount") });
    }

    let previousAmount: MinorUnits | null = null;
    if (get("previous_amount") !== "") {
      const parsed = parseAmount(get("previous_amount"), amountOptions);
      if (parsed.ok) previousAmount = parsed.minor;
      else problems.push({ code: "previous_amount_not_a_number", value: get("previous_amount") });
    }

    const key = expenseKey(get("category"), get("subcategory"));
    const firstLine = firstLineByKey.get(key);
    if (get("category") !== "" && get("subcategory") !== "" && firstLine !== undefined) {
      problems.push({ code: "duplicate", firstLine });
    }

    if (problems.length > 0 || amount === null) {
      skipped.push({ line: record.line, raw, problems });
      continue;
    }

    firstLineByKey.set(key, record.line);
    rows.push({
      line: record.line,
      category: get("category"),
      subcategory: get("subcategory"),
      bucket: bucketText as Bucket,
      amount,
      previousAmount,
      key,
    });
  }

  return { fileProblems: [], rows, skipped };
}

export function totalsByBucket(
  rows: Pick<ImportRow, "bucket" | "amount">[],
): Record<Bucket, MinorUnits> {
  return rows.reduce((acc, row) => ({ ...acc, [row.bucket]: acc[row.bucket] + row.amount }), {
    regular: 0,
    special: 0,
  } as Record<Bucket, MinorUnits>);
}
