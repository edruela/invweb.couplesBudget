import { describe, expect, it } from "vitest";
import { expenseKey, type ImportRow } from "./import";
import { planImport, trendPercent, type ExistingExpense } from "./import-merge";

function row(
  category: string,
  subcategory: string,
  amount: number,
  extra: Partial<ImportRow> = {},
): ImportRow {
  return {
    line: 2,
    category,
    subcategory,
    bucket: "regular",
    amount,
    previousAmount: null,
    key: expenseKey(category, subcategory),
    ...extra,
  };
}

function expense(
  category: string,
  subcategory: string,
  amount: number,
  extra: Partial<ExistingExpense> = {},
): ExistingExpense {
  return {
    id: `${category}-${subcategory}`,
    lineKey: expenseKey(category, subcategory),
    category,
    subcategory,
    bucket: "regular",
    amount,
    previousAmount: null,
    source: "import",
    state: "active",
    ...extra,
  };
}

describe("planImport", () => {
  it("adds everything on the first import", () => {
    const plan = planImport([row("Food", "Groceries", 92000), row("Food", "Dining", 31000)], []);
    expect(plan.add).toHaveLength(2);
    expect(plan.update).toEqual([]);
    expect(plan.missing).toEqual([]);
  });

  it("updates matching expenses case-insensitively and reports what changed", () => {
    const existing = [expense("Food", "Groceries", 92000)];
    const plan = planImport(
      [row("food", "GROCERIES", 95000, { bucket: "special", previousAmount: 92000 })],
      existing,
    );
    expect(plan.add).toEqual([]);
    expect(plan.update).toHaveLength(1);
    expect(plan.update[0]?.expense.id).toBe("Food-Groceries");
    expect(plan.update[0]?.changes).toEqual(["name", "bucket", "amount", "previousAmount"]);
  });

  it("keeps identical rows as unchanged", () => {
    const plan = planImport(
      [row("Food", "Groceries", 92000)],
      [expense("Food", "Groceries", 92000)],
    );
    expect(plan.unchanged).toHaveLength(1);
    expect(plan.update).toEqual([]);
  });

  it("marks imported expenses missing from the new file, but not manual or removed ones", () => {
    const existing = [
      expense("Food", "Groceries", 92000),
      expense("Food", "Dining", 31000),
      expense("Home", "Kitchen", 750000, { source: "manual" }),
      expense("Pets", "Vet", 10000, { state: "removed" }),
      expense("Kids", "Camp", 20000, { state: "missing_from_import" }),
    ];
    const plan = planImport([row("Food", "Groceries", 92000)], existing);
    expect(plan.missing.map((e) => e.id)).toEqual(["Food-Dining"]);
  });

  it("brings back an expense that was missing from an earlier file", () => {
    const existing = [expense("Kids", "Camp", 20000, { state: "missing_from_import" })];
    const plan = planImport([row("Kids", "Camp", 20000)], existing);
    expect(plan.update).toEqual([expect.objectContaining({ restored: true, changes: [] })]);
  });

  it("never touches manually added expenses and reports the conflicting row", () => {
    const existing = [expense("Home", "Kitchen", 750000, { source: "manual" })];
    const plan = planImport([row("Home", "kitchen", 1000, { line: 7 })], existing);
    expect(plan.add).toEqual([]);
    expect(plan.update).toEqual([]);
    expect(plan.missing).toEqual([]);
    expect(plan.manualConflicts).toEqual([
      expect.objectContaining({ line: 7, problems: [{ code: "matches_manual_expense" }] }),
    ]);
  });
});

describe("trendPercent", () => {
  it("compares with the year before", () => {
    expect(trendPercent(14500, 13200)).toBe(10);
    expect(trendPercent(8800, 9600)).toBe(-8);
    expect(trendPercent(215000, 215000)).toBe(0);
  });

  it("has nothing to compare without a previous amount above 0", () => {
    expect(trendPercent(100, null)).toBeNull();
    expect(trendPercent(100, 0)).toBeNull();
  });
});
