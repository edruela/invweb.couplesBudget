/**
 * Step 4 – the final, approved budget. Builds the read-only view model the final page, the CSV
 * export and the PDF export all share, from the same totals, split and roll-over functions as the
 * joint review (./review.ts). Pure functions, integer minor units only.
 */
import type { Slot } from "./family";
import type { Bucket } from "./import";
import type { MinorUnits } from "./money";
import {
  reviewTotals,
  sharesOf,
  type CommitmentAmounts,
  type Cover,
  type ExpenseState,
  type ReviewTotals,
} from "./review";

export const SLOTS: readonly Slot[] = ["A", "B"];

export interface FinalExpenseInput {
  id: string;
  category: string;
  subcategory: string;
  bucket: Bucket;
  /** Per month for regular, per year for special. */
  amount: MinorUnits;
  source: "import" | "manual";
  state: ExpenseState;
  removedReason: string | null;
  cover: Cover;
}

export interface FinalExpense extends FinalExpenseInput {
  /** Each partner's part of the amount (0 for both when it isn't active or covered). */
  shares: { A: MinorUnits; B: MinorUnits };
}

/** One line of a partner's list: their own expense, or their share of a split. */
export interface PartnerLine {
  expense: FinalExpense;
  /** What this partner pays: the full amount, or their share of a split. */
  share: MinorUnits;
  /** This partner's percentage of a split; null when they cover it alone. */
  splitPercent: number | null;
}

export interface PartnerBudget {
  slot: Slot;
  commitment: CommitmentAmounts;
  /** Regular expenses, per month: own items plus shares of splits. */
  regular: PartnerLine[];
  regularTotal: MinorUnits;
  /** Special projects, per year: own items plus shares of splits. */
  special: PartnerLine[];
  specialTotal: MinorUnits;
}

export interface FinalBudget {
  totals: ReviewTotals;
  partners: Record<Slot, PartnerBudget>;
  /** Every active special project with its owner (splits carry both shares). */
  specialProjects: FinalExpense[];
  /** Active expenses nobody covers: not part of the budget. */
  uncovered: FinalExpense[];
  /** Removed during the review, kept for reference with their reason. */
  removed: FinalExpense[];
  /** Missing from the latest import and never restored: not part of the budget. */
  missing: FinalExpense[];
  /** Every expense, active first, for the CSV export. */
  expenses: FinalExpense[];
}

const byAmountThenName = (a: FinalExpense, b: FinalExpense) =>
  b.amount - a.amount ||
  a.category.localeCompare(b.category) ||
  a.subcategory.localeCompare(b.subcategory);

const lineOrder = (a: PartnerLine, b: PartnerLine) =>
  b.share - a.share || byAmountThenName(a.expense, b.expense);

function linesFor(slot: Slot, bucket: Bucket, expenses: readonly FinalExpense[]): PartnerLine[] {
  const lines: PartnerLine[] = [];
  for (const expense of expenses) {
    if (expense.state !== "active" || expense.bucket !== bucket) continue;
    const share = expense.shares[slot];
    const { cover } = expense;
    if (cover.kind === "single" && cover.slot === slot) {
      lines.push({ expense, share, splitPercent: null });
    } else if (cover.kind === "split") {
      lines.push({
        expense,
        share,
        splitPercent: slot === "A" ? cover.percentA : 100 - cover.percentA,
      });
    }
  }
  return lines.sort(lineOrder);
}

const sum = (lines: readonly PartnerLine[]) => lines.reduce((total, l) => total + l.share, 0);

/**
 * The final budget. Totals come from `reviewTotals`, and each partner's list adds up to their
 * covered total in that bucket, so the screen, the CSV and the PDF always agree.
 */
export function buildFinalBudget(input: {
  commitments: Record<Slot, CommitmentAmounts>;
  expenses: readonly FinalExpenseInput[];
  rolloverEnabled: boolean;
}): FinalBudget {
  const expenses: FinalExpense[] = input.expenses.map((e) => ({ ...e, shares: sharesOf(e) }));
  const totals = reviewTotals({
    commitments: input.commitments,
    expenses,
    rolloverEnabled: input.rolloverEnabled,
  });

  const partner = (slot: Slot): PartnerBudget => {
    const regular = linesFor(slot, "regular", expenses);
    const special = linesFor(slot, "special", expenses);
    return {
      slot,
      commitment: input.commitments[slot],
      regular,
      regularTotal: sum(regular),
      special,
      specialTotal: sum(special),
    };
  };

  const active = expenses.filter((e) => e.state === "active");
  const stateOrder: Record<ExpenseState, number> = {
    active: 0,
    missing_from_import: 1,
    removed: 2,
  };

  return {
    totals,
    partners: { A: partner("A"), B: partner("B") },
    specialProjects: active
      .filter((e) => e.bucket === "special" && e.cover.kind !== "none")
      .sort(byAmountThenName),
    uncovered: active.filter((e) => e.cover.kind === "none").sort(byAmountThenName),
    removed: expenses.filter((e) => e.state === "removed").sort(byAmountThenName),
    missing: expenses.filter((e) => e.state === "missing_from_import").sort(byAmountThenName),
    expenses: [...expenses].sort(
      (a, b) =>
        stateOrder[a.state] - stateOrder[b.state] ||
        a.bucket.localeCompare(b.bucket) ||
        a.category.localeCompare(b.category) ||
        a.subcategory.localeCompare(b.subcategory),
    ),
  };
}

/** Who covers an expense, as one of the final budget's labels. */
export type CoverLabel = "A" | "B" | "split" | "none";

export function coverLabel(cover: Cover): CoverLabel {
  if (cover.kind === "single") return cover.slot;
  if (cover.kind === "split") return "split";
  return "none";
}
