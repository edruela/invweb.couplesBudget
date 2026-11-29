/**
 * Step 3 – joint review: who covers what, the totals per bucket and partner, and the roll-over
 * of unused regular budget into special projects. Pure functions, integer minor units only.
 */
import type { Slot } from "./family";
import type { Bucket } from "./import";
import type { MinorUnits } from "./money";

export type ExpenseState = "active" | "removed" | "missing_from_import";

/** Who covers an expense. "none" means nobody took it yet (uncovered). */
export type Cover =
  { kind: "none" } | { kind: "single"; slot: Slot } | { kind: "split"; percentA: number };

/** A split must give each partner a share: 1–99 % for partner A, the rest for partner B. */
export const MIN_SPLIT_PERCENT = 1;
export const MAX_SPLIT_PERCENT = 99;
export const DEFAULT_SPLIT_PERCENT = 50;

export interface ReviewExpense {
  id: string;
  bucket: Bucket;
  /** Per month for regular, per year for special. */
  amount: MinorUnits;
  state: ExpenseState;
  cover: Cover;
}

export interface CommitmentAmounts {
  regularMonthly: MinorUnits;
  specialAnnual: MinorUnits;
}

export interface Shares {
  A: MinorUnits;
  B: MinorUnits;
}

/**
 * Splits an amount between the partners in whole cents. A's share is rounded to the nearest cent
 * (half up) and B gets the rest, so the shares always add up to the amount.
 */
export function splitShares(amount: MinorUnits, percentA: number): Shares {
  const a = Math.round((amount * percentA) / 100);
  return { A: a, B: amount - a };
}

/** How much of an expense each partner covers. Only active expenses count. */
export function sharesOf(expense: ReviewExpense): Shares {
  if (expense.state !== "active") return { A: 0, B: 0 };
  const { cover, amount } = expense;
  if (cover.kind === "single")
    return cover.slot === "A" ? { A: amount, B: 0 } : { A: 0, B: amount };
  if (cover.kind === "split") return splitShares(amount, cover.percentA);
  return { A: 0, B: 0 };
}

export type ReviewGroup = "uncovered" | "A" | "B" | "split" | "removed" | "missing";

export const REVIEW_GROUPS: readonly ReviewGroup[] = [
  "uncovered",
  "A",
  "B",
  "split",
  "removed",
  "missing",
];

/**
 * The review list an expense belongs to. Missing-from-import expenses stay in their own group
 * until the couple restores or removes them, whoever covered them before.
 */
export function groupOf(expense: ReviewExpense): ReviewGroup {
  if (expense.state === "removed") return "removed";
  if (expense.state === "missing_from_import") return "missing";
  if (expense.cover.kind === "single") return expense.cover.slot;
  if (expense.cover.kind === "split") return "split";
  return "uncovered";
}

export interface Balance {
  available: MinorUnits;
  covered: MinorUnits;
  /** available − covered. Negative means short (over budget). */
  balance: MinorUnits;
}

export interface SpecialBalance extends Balance {
  /** Roll-over included in `available` (0 when the roll-over is off). */
  rollover: MinorUnits;
}

export interface Rollover {
  /** max(0, regular commitment − regular covered), per month. */
  unusedMonthly: MinorUnits;
  /** unusedMonthly × 12: what the roll-over would add, shown even when it is off. */
  annual: MinorUnits;
  /** What is actually added to special projects: `annual` when on, 0 when off. */
  applied: MinorUnits;
}

export interface ReviewTotals {
  regular: { A: Balance; B: Balance; family: Balance; uncovered: MinorUnits };
  special: {
    A: SpecialBalance;
    B: SpecialBalance;
    family: SpecialBalance;
    uncovered: MinorUnits;
  };
  rollover: { enabled: boolean; A: Rollover; B: Rollover };
}

function balance(available: MinorUnits, covered: MinorUnits): Balance {
  return { available, covered, balance: available - covered };
}

/**
 * Totals per bucket for each partner and the family. Special projects available includes each
 * partner's roll-over: max(0, regular commitment − regular covered) × 12, when it is on.
 */
export function reviewTotals(input: {
  commitments: Record<Slot, CommitmentAmounts>;
  expenses: readonly ReviewExpense[];
  rolloverEnabled: boolean;
}): ReviewTotals {
  const covered = {
    regular: { A: 0, B: 0 },
    special: { A: 0, B: 0 },
  };
  const uncovered = { regular: 0, special: 0 };

  for (const expense of input.expenses) {
    if (expense.state !== "active") continue;
    if (expense.cover.kind === "none") {
      uncovered[expense.bucket] += expense.amount;
      continue;
    }
    const shares = sharesOf(expense);
    covered[expense.bucket].A += shares.A;
    covered[expense.bucket].B += shares.B;
  }

  const { A: commitA, B: commitB } = input.commitments;
  const rolloverFor = (commit: CommitmentAmounts, regularCovered: MinorUnits): Rollover => {
    const unusedMonthly = Math.max(0, commit.regularMonthly - regularCovered);
    const annual = unusedMonthly * 12;
    return { unusedMonthly, annual, applied: input.rolloverEnabled ? annual : 0 };
  };
  const rollA = rolloverFor(commitA, covered.regular.A);
  const rollB = rolloverFor(commitB, covered.regular.B);

  const special = (commit: CommitmentAmounts, roll: Rollover, coveredAmount: MinorUnits) => ({
    ...balance(commit.specialAnnual + roll.applied, coveredAmount),
    rollover: roll.applied,
  });

  return {
    regular: {
      A: balance(commitA.regularMonthly, covered.regular.A),
      B: balance(commitB.regularMonthly, covered.regular.B),
      family: balance(
        commitA.regularMonthly + commitB.regularMonthly,
        covered.regular.A + covered.regular.B,
      ),
      uncovered: uncovered.regular,
    },
    special: {
      A: special(commitA, rollA, covered.special.A),
      B: special(commitB, rollB, covered.special.B),
      family: {
        ...balance(
          commitA.specialAnnual + commitB.specialAnnual + rollA.applied + rollB.applied,
          covered.special.A + covered.special.B,
        ),
        rollover: rollA.applied + rollB.applied,
      },
      uncovered: uncovered.special,
    },
    rollover: { enabled: input.rolloverEnabled, A: rollA, B: rollB },
  };
}

/** Sum of the full amounts in a list, per bucket (for group subtotals). */
export function subtotals(expenses: readonly Pick<ReviewExpense, "bucket" | "amount">[]) {
  const sums = { regular: 0, special: 0 };
  for (const e of expenses) sums[e.bucket] += e.amount;
  return sums;
}

/** Same cover? Used to skip no-op changes, which must not clear approvals. */
export function sameCover(a: Cover, b: Cover): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "single" && b.kind === "single") return a.slot === b.slot;
  if (a.kind === "split" && b.kind === "split") return a.percentA === b.percentA;
  return true;
}

/** Both partners have approved: the year can move to `approved`. */
export function bothApproved(memberIds: readonly string[], approvedIds: readonly string[]) {
  return memberIds.length === 2 && memberIds.every((id) => approvedIds.includes(id));
}
