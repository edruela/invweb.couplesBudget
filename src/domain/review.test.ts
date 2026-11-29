import { describe, expect, it } from "vitest";
import { CASE_COMMITMENTS, CASE_EXPENSES } from "@/test/review-case";
import {
  bothApproved,
  groupOf,
  reviewTotals,
  sameCover,
  sharesOf,
  splitShares,
  subtotals,
  type Cover,
  type ReviewExpense,
} from "./review";

const caseExpenses = (): ReviewExpense[] =>
  CASE_EXPENSES.map((x) => ({
    id: x.key,
    bucket: x.bucket,
    amount: x.amount,
    state: x.state,
    cover: x.cover,
  }));

const totalsFor = (expenses: ReviewExpense[], rolloverEnabled = true) =>
  reviewTotals({ commitments: CASE_COMMITMENTS, expenses, rolloverEnabled });

const change = (expenses: ReviewExpense[], id: string, patch: Partial<ReviewExpense>) =>
  expenses.map((x) => (x.id === id ? { ...x, ...patch } : x));

describe("splitShares", () => {
  it("splits 50/50 and gives the odd cent to partner A", () => {
    // 1,001.01 × 50% = 500.505 → A 500.51, B 1,001.01 − 500.51 = 500.50
    expect(splitShares(100101, 50)).toEqual({ A: 50051, B: 50050 });
  });

  it("splits by other percentages, and the shares always add up", () => {
    // 99.99 × 30% = 29.997 → A 30.00, B 69.99
    expect(splitShares(9999, 30)).toEqual({ A: 3000, B: 6999 });
    // 700.00 × 60% = 420.00 → A 420.00, B 280.00
    expect(splitShares(70000, 60)).toEqual({ A: 42000, B: 28000 });
    // 0.01 × 33% = 0.0033 → A 0.00, B 0.01
    expect(splitShares(1, 33)).toEqual({ A: 0, B: 1 });
    for (const amount of [1, 3, 99, 1001, 33333, 100101]) {
      for (const percent of [1, 33, 50, 67, 99]) {
        const { A, B } = splitShares(amount, percent);
        expect(A + B).toBe(amount);
        expect(Number.isInteger(A) && Number.isInteger(B)).toBe(true);
      }
    }
  });
});

describe("which expenses count", () => {
  it("counts only active expenses, and puts each in one group", () => {
    const byKey = Object.fromEntries(caseExpenses().map((x) => [x.id, x]));
    expect(groupOf(byKey.rent!)).toBe("A");
    expect(groupOf(byKey.electricity!)).toBe("B");
    expect(groupOf(byKey.groceries!)).toBe("split");
    expect(groupOf(byKey.dining!)).toBe("uncovered");
    expect(groupOf(byKey.magazine!)).toBe("removed");
    // Covered by Daniel, but missing from the import: own group, counts for nobody.
    expect(groupOf(byKey.swimming!)).toBe("missing");
    expect(sharesOf(byKey.swimming!)).toEqual({ A: 0, B: 0 });
    expect(sharesOf({ ...byKey.rent!, state: "removed" })).toEqual({ A: 0, B: 0 });
  });

  it("adds up group subtotals per bucket", () => {
    const uncovered = caseExpenses().filter((x) => groupOf(x) === "uncovered");
    expect(subtotals(uncovered)).toEqual({ regular: 12000, special: 70000 });
  });
});

describe("review totals for the test case", () => {
  it("adds up each bucket per partner and for the family, with roll-over on", () => {
    const totals = totalsFor(caseExpenses());

    // Regular covered: Daniel 1,800.00 + 450.00 (groceries) + 30.00 (internet) = 2,280.00
    //                  Maria 150.00 + 450.00 + 200.00 + 69.99 = 869.99
    expect(totals.regular.A).toEqual({ available: 300000, covered: 228000, balance: 72000 });
    // Maria is over her regular budget: 800.00 − 869.99 = −69.99
    expect(totals.regular.B).toEqual({ available: 80000, covered: 86999, balance: -6999 });
    // Family: 3,800.00 available, 3,149.99 covered, 650.01 left
    expect(totals.regular.family).toEqual({ available: 380000, covered: 314999, balance: 65001 });
    // Not covered: Dining out 120.00 (Swimming is missing, Magazine removed)
    expect(totals.regular.uncovered).toBe(12000);

    // Roll-over: Daniel (3,000.00 − 2,280.00) × 12 = 720.00 × 12 = 8,640.00
    //            Maria is over budget: max(0, −69.99) × 12 = 0
    expect(totals.rollover.A).toEqual({ unusedMonthly: 72000, annual: 864000, applied: 864000 });
    expect(totals.rollover.B).toEqual({ unusedMonthly: 0, annual: 0, applied: 0 });

    // Special covered: Daniel 3,000.00 + 500.51 + 6,000.00 = 9,500.51
    //                  Maria 4,500.00 + 500.50 = 5,000.50
    // Daniel available 5,000.00 + 8,640.00 = 13,640.00 → 13,640.00 − 9,500.51 = 4,139.49
    expect(totals.special.A).toEqual({
      available: 1364000,
      rollover: 864000,
      covered: 950051,
      balance: 413949,
    });
    // Maria available 4,000.00 → 4,000.00 − 5,000.50 = −1,000.50
    expect(totals.special.B).toEqual({
      available: 400000,
      rollover: 0,
      covered: 500050,
      balance: -100050,
    });
    // Family: 9,000.00 + 8,640.00 = 17,640.00, covered 14,501.01, left 3,138.99
    expect(totals.special.family).toEqual({
      available: 1764000,
      rollover: 864000,
      covered: 1450101,
      balance: 313899,
    });
    // Not covered: Car maintenance 700.00 (Boat is missing from the import)
    expect(totals.special.uncovered).toBe(70000);
  });

  it("shows but doesn't add the roll-over when it is off", () => {
    const totals = totalsFor(caseExpenses(), false);
    expect(totals.rollover.A).toEqual({ unusedMonthly: 72000, annual: 864000, applied: 0 });
    // Daniel 5,000.00 − 9,500.51 = −4,500.51
    expect(totals.special.A).toEqual({
      available: 500000,
      rollover: 0,
      covered: 950051,
      balance: -450051,
    });
    // Family 9,000.00 − 14,501.01 = −5,501.01
    expect(totals.special.family).toEqual({
      available: 900000,
      rollover: 0,
      covered: 1450101,
      balance: -550101,
    });
    // Regular totals don't depend on the roll-over.
    expect(totals.regular).toEqual(totalsFor(caseExpenses(), true).regular);
  });

  it("follows the changes made in the review", () => {
    let expenses = caseExpenses();

    // 1. Dining out (120.00/mo) to Daniel: his regular covered 2,400.00, unused 600.00,
    //    roll-over 600.00 × 12 = 7,200.00, special available 5,000.00 + 7,200.00 = 12,200.00.
    expenses = change(expenses, "dining", { cover: { kind: "single", slot: "A" } });
    let totals = totalsFor(expenses);
    expect(totals.regular.A.balance).toBe(60000);
    expect(totals.regular.family).toEqual({ available: 380000, covered: 326999, balance: 53001 });
    expect(totals.rollover.A.applied).toBe(720000);
    // 12,200.00 − 9,500.51 = 2,699.49
    expect(totals.special.A).toMatchObject({ available: 1220000, balance: 269949 });

    // 2. Car maintenance (700.00/yr) split 60/40: Daniel 420.00, Maria 280.00.
    //    Daniel covered 9,920.51 → 12,200.00 − 9,920.51 = 2,279.49
    //    Maria covered 5,280.50 → 4,000.00 − 5,280.50 = −1,280.50
    expenses = change(expenses, "carMaintenance", { cover: { kind: "split", percentA: 60 } });
    totals = totalsFor(expenses);
    expect(totals.special.A).toMatchObject({ covered: 992051, balance: 227949 });
    expect(totals.special.B).toMatchObject({ covered: 528050, balance: -128050 });
    expect(totals.special.uncovered).toBe(0);
    // Family: 16,200.00 available, 15,201.01 covered, 998.99 left
    expect(totals.special.family).toEqual({
      available: 1620000,
      rollover: 720000,
      covered: 1520101,
      balance: 99899,
    });

    // 3. Electricity (150.00/mo, Maria) removed: Maria regular covered 719.99, 80.01 left,
    //    roll-over 80.01 × 12 = 960.12, special available 4,960.12 − 5,280.50 = −320.38.
    expenses = change(expenses, "electricity", { state: "removed", cover: { kind: "none" } });
    totals = totalsFor(expenses);
    expect(totals.regular.B).toEqual({ available: 80000, covered: 71999, balance: 8001 });
    expect(totals.rollover.B).toEqual({ unusedMonthly: 8001, annual: 96012, applied: 96012 });
    expect(totals.special.B).toEqual({
      available: 496012,
      rollover: 96012,
      covered: 528050,
      balance: -32038,
    });
    // Family regular 3,800.00 − 3,119.99 = 680.01; special 9,000.00 + 7,200.00 + 960.12
    // = 17,160.12, − 15,201.01 = 1,959.11
    expect(totals.regular.family.balance).toBe(68001);
    expect(totals.special.family).toEqual({
      available: 1716012,
      rollover: 816012,
      covered: 1520101,
      balance: 195911,
    });
  });

  it("counts a restored missing expense once it is active again", () => {
    // Swimming 45.00/mo back as active, still Daniel's: covered 2,280.00 + 45.00 = 2,325.00
    const totals = totalsFor(change(caseExpenses(), "swimming", { state: "active" }));
    expect(totals.regular.A.covered).toBe(232500);
    // Roll-over (3,000.00 − 2,325.00) × 12 = 675.00 × 12 = 8,100.00
    expect(totals.rollover.A.annual).toBe(810000);
  });

  it("works with no expenses at all", () => {
    const totals = totalsFor([]);
    // Daniel 3,000.00 × 12 = 36,000.00 roll-over; Maria 800.00 × 12 = 9,600.00
    expect(totals.rollover.A.applied).toBe(3600000);
    expect(totals.rollover.B.applied).toBe(960000);
    expect(totals.special.family.available).toBe(500000 + 400000 + 3600000 + 960000);
  });
});

describe("helpers", () => {
  it("compares covers", () => {
    const a: Cover = { kind: "single", slot: "A" };
    expect(sameCover(a, { kind: "single", slot: "A" })).toBe(true);
    expect(sameCover(a, { kind: "single", slot: "B" })).toBe(false);
    expect(sameCover({ kind: "split", percentA: 50 }, { kind: "split", percentA: 60 })).toBe(false);
    expect(sameCover({ kind: "none" }, { kind: "none" })).toBe(true);
    expect(sameCover({ kind: "none" }, a)).toBe(false);
  });

  it("needs both partners' approval", () => {
    expect(bothApproved(["a", "b"], ["a"])).toBe(false);
    expect(bothApproved(["a", "b"], ["b", "a"])).toBe(true);
    expect(bothApproved(["a"], ["a"])).toBe(false);
  });
});
