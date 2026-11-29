import { describe, expect, it } from "vitest";
import { caseInput } from "@/test/final-helpers";
import { CASE_COMMITMENTS } from "@/test/review-case";
import { buildFinalBudget, coverLabel } from "./final";
import { reviewTotals } from "./review";

const build = (rolloverEnabled = true, expenses = caseInput()) =>
  buildFinalBudget({ commitments: CASE_COMMITMENTS, expenses, rolloverEnabled });

const names = (lines: { expense: { id: string }; share: number; splitPercent: number | null }[]) =>
  lines.map((l) => [l.expense.id, l.share, l.splitPercent]);

describe("buildFinalBudget", () => {
  it("uses exactly the joint review totals", () => {
    for (const rolloverEnabled of [true, false]) {
      const budget = build(rolloverEnabled);
      expect(budget.totals).toEqual(
        reviewTotals({ commitments: CASE_COMMITMENTS, expenses: caseInput(), rolloverEnabled }),
      );
    }
  });

  it("lists what each partner pays each month: own items plus shares of splits", () => {
    const { partners } = build();
    // Daniel: Rent 1,800 + half of Groceries 450 + 30% of Internet 30.00 = 2,280.00
    expect(names(partners.A.regular)).toEqual([
      ["rent", 180000, null],
      ["groceries", 45000, 50],
      ["internet", 3000, 30],
    ]);
    expect(partners.A.regularTotal).toBe(228000);
    // Maria: Groceries 450 + Fuel 200 + Electricity 150 + 70% of Internet 69.99 = 869.99
    expect(names(partners.B.regular)).toEqual([
      ["groceries", 45000, 50],
      ["fuel", 20000, null],
      ["electricity", 15000, null],
      ["internet", 6999, 70],
    ]);
    expect(partners.B.regularTotal).toBe(86999);
  });

  it("lists each partner's special projects, and every list adds up to the covered totals", () => {
    const budget = build();
    expect(names(budget.partners.A.special)).toEqual([
      ["kitchen", 600000, null],
      ["repairs", 300000, null],
      ["gifts", 50051, 50],
    ]);
    expect(names(budget.partners.B.special)).toEqual([
      ["holiday", 450000, null],
      ["gifts", 50050, 50],
    ]);
    for (const slot of ["A", "B"] as const) {
      expect(budget.partners[slot].regularTotal).toBe(budget.totals.regular[slot].covered);
      expect(budget.partners[slot].specialTotal).toBe(budget.totals.special[slot].covered);
    }
  });

  it("leaves missing and removed expenses out of the partners' lists, even with an owner", () => {
    const budget = build();
    const all = [...budget.partners.A.regular, ...budget.partners.A.special];
    expect(all.map((l) => l.expense.id)).not.toContain("swimming");
    expect(budget.missing.map((e) => e.id)).toEqual(["boat", "swimming"]);
    expect(budget.removed.map((e) => [e.id, e.removedReason])).toEqual([
      ["magazine", "We read it online"],
    ]);
  });

  it("lists uncovered expenses and all special projects with their owner, largest first", () => {
    const budget = build();
    expect(budget.uncovered.map((e) => e.id)).toEqual(["carMaintenance", "dining"]);
    expect(budget.specialProjects.map((e) => [e.id, coverLabel(e.cover), e.shares])).toEqual([
      ["kitchen", "A", { A: 600000, B: 0 }],
      ["holiday", "B", { A: 0, B: 450000 }],
      ["repairs", "A", { A: 300000, B: 0 }],
      ["gifts", "split", { A: 50051, B: 50050 }],
    ]);
  });

  it("orders every expense for the export: active, then missing, then removed", () => {
    const budget = build();
    expect(budget.expenses).toHaveLength(14);
    expect(budget.expenses.map((e) => e.state)).toEqual([
      ...Array<string>(11).fill("active"),
      "missing_from_import",
      "missing_from_import",
      "removed",
    ]);
    // Within a state: regular before special, then by category and subcategory.
    expect(budget.expenses.slice(0, 3).map((e) => e.id)).toEqual(["groceries", "rent", "dining"]);
  });

  it("gives empty lists when nobody covers anything", () => {
    const budget = build(
      true,
      caseInput().map((e) => ({ ...e, cover: { kind: "none" as const } })),
    );
    expect(budget.partners.A.regular).toEqual([]);
    expect(budget.partners.B.specialTotal).toBe(0);
    expect(budget.specialProjects).toEqual([]);
    // All of Daniel's and Maria's regular budget is unused, so it all rolls over.
    expect(budget.totals.rollover.A.annual).toBe(300000 * 12);
  });
});
