/**
 * Merging an import file into the expenses a budget year already has.
 *
 * - A row matching an imported expense (same category + subcategory, case-insensitive) updates
 *   it and keeps whoever took it. An expense that was missing from an earlier file comes back.
 * - A row with no match becomes a new expense.
 * - Imported expenses missing from the file are marked `missing_from_import` for the review.
 * - Manually added expenses are never touched. A row matching one is skipped and reported.
 */
import type { Bucket, ImportRow, SkippedRow } from "./import";
import type { MinorUnits } from "./money";

export type ExpenseState = "active" | "removed" | "missing_from_import";

export interface ExistingExpense {
  id: string;
  lineKey: string;
  category: string;
  subcategory: string;
  bucket: Bucket;
  amount: MinorUnits;
  previousAmount: MinorUnits | null;
  source: "import" | "manual";
  state: ExpenseState;
}

export type ExpenseChange = "bucket" | "amount" | "previousAmount" | "name";

export interface PlannedUpdate {
  expense: ExistingExpense;
  row: ImportRow;
  changes: ExpenseChange[];
  /** The expense had been missing from an earlier file and is back. */
  restored: boolean;
}

export interface ImportPlan {
  add: ImportRow[];
  update: PlannedUpdate[];
  unchanged: PlannedUpdate[];
  missing: ExistingExpense[];
  /** File rows skipped because a manually added expense already uses that category + subcategory. */
  manualConflicts: SkippedRow[];
}

function changesBetween(expense: ExistingExpense, row: ImportRow): ExpenseChange[] {
  const changes: ExpenseChange[] = [];
  if (expense.category !== row.category || expense.subcategory !== row.subcategory) {
    changes.push("name");
  }
  if (expense.bucket !== row.bucket) changes.push("bucket");
  if (expense.amount !== row.amount) changes.push("amount");
  if (expense.previousAmount !== row.previousAmount) changes.push("previousAmount");
  return changes;
}

export function planImport(
  rows: readonly ImportRow[],
  existing: readonly ExistingExpense[],
): ImportPlan {
  const byKey = new Map(existing.map((e) => [e.lineKey, e]));
  const seen = new Set<string>();
  const plan: ImportPlan = { add: [], update: [], unchanged: [], missing: [], manualConflicts: [] };

  for (const row of rows) {
    const expense = byKey.get(row.key);
    if (!expense) {
      plan.add.push(row);
      continue;
    }
    seen.add(row.key);
    if (expense.source === "manual") {
      plan.manualConflicts.push({
        line: row.line,
        raw: { category: row.category, subcategory: row.subcategory, bucket: row.bucket },
        problems: [{ code: "matches_manual_expense" }],
      });
      continue;
    }
    const changes = changesBetween(expense, row);
    const restored = expense.state === "missing_from_import";
    const entry = { expense, row, changes, restored };
    if (changes.length > 0 || restored) plan.update.push(entry);
    else plan.unchanged.push(entry);
  }

  plan.missing = existing.filter(
    (e) => e.source === "import" && e.state === "active" && !seen.has(e.lineKey),
  );
  return plan;
}

/** Change against the year before, in whole percent; null when there is nothing to compare. */
export function trendPercent(amount: MinorUnits, previous: MinorUnits | null): number | null {
  if (previous === null || previous <= 0) return null;
  return Math.round(((amount - previous) / previous) * 100);
}
