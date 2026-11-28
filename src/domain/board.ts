/**
 * Step 2 – the planning board. Pure rules: which lane a card may go into, who may take or
 * release an expense, the budget meters, and the board filters.
 */
import type { BudgetYearStatus, CommitmentStatus } from "./commitment";
import type { Bucket } from "./import";
import { parseAmount, type MinorUnits } from "./money";

export type Lane = "backlog" | Bucket;
export const LANES: readonly Lane[] = ["backlog", "regular", "special"];

/** Who holds a card, from the signed-in partner's point of view. */
export type TakenBy = "me" | "partner" | null;

/** One card as the board API returns it. Never carries anyone's commitment or totals. */
export interface BoardCard {
  id: string;
  category: string;
  subcategory: string;
  bucket: Bucket;
  /** Minor units: per month for regular, per year for special. */
  amount: MinorUnits;
  previousAmount: MinorUnits | null;
  trend: number | null;
  isNew: boolean;
  takenBy: TakenBy;
}

/** The lane a card shows in: the partner's own cards sit in their bucket lane. */
export function laneOf(card: Pick<BoardCard, "bucket" | "takenBy">): Lane {
  return card.takenBy === "me" ? card.bucket : "backlog";
}

/** A card can only go into the lane that matches its bucket (or back to the backlog). */
export function canDropInLane(bucket: Bucket, lane: Lane): boolean {
  return lane === "backlog" || lane === bucket;
}

export type BoardRuleError =
  | "board_closed"
  | "commitment_required"
  | "board_locked"
  | "wrong_lane"
  | "expense_taken"
  | "not_your_expense"
  | "expense_not_found"
  | "duplicate_expense";

type RuleResult = { ok: true } | { ok: false; error: BoardRuleError };

export interface PlannerFacts {
  yearStatus: BudgetYearStatus;
  /** The signed-in partner's own Step 1 commitment. */
  commitmentStatus: CommitmentStatus | null;
  /** The signed-in partner has submitted their board. */
  boardSubmitted: boolean;
}

/**
 * Cards only move while the year is in planning, after the partner submitted their commitment
 * (the meters need it) and before they submit their board (submitting locks it).
 */
export function canEditBoard(facts: PlannerFacts): RuleResult {
  if (facts.yearStatus !== "planning") return { ok: false, error: "board_closed" };
  if (facts.commitmentStatus !== "submitted") return { ok: false, error: "commitment_required" };
  if (facts.boardSubmitted) return { ok: false, error: "board_locked" };
  return { ok: true };
}

export function canTake(
  facts: PlannerFacts & {
    userId: string;
    bucket: Bucket;
    lane: Lane;
    /** Owner of the expense's current allocation; null when nobody has it. */
    ownerUserId: string | null;
    allocated: boolean;
  },
): RuleResult {
  const board = canEditBoard(facts);
  if (!board.ok) return board;
  if (facts.lane === "backlog" || facts.lane !== facts.bucket) {
    return { ok: false, error: "wrong_lane" };
  }
  if (facts.allocated && facts.ownerUserId !== facts.userId) {
    return { ok: false, error: "expense_taken" };
  }
  return { ok: true };
}

/** During planning a partner can only release their own expenses. */
export function canRelease(
  facts: PlannerFacts & { userId: string; ownerUserId: string | null; allocated: boolean },
): RuleResult {
  const board = canEditBoard(facts);
  if (!board.ok) return board;
  if (facts.allocated && facts.ownerUserId !== facts.userId) {
    return { ok: false, error: "not_your_expense" };
  }
  return { ok: true };
}

// ---------- Budget meters ----------

export type MeterLevel = "ok" | "near" | "over";

/** Amber from this share of the commitment. */
export const NEAR_LIMIT_PERCENT = 85;

export interface BudgetMeter {
  commitment: MinorUnits;
  allocated: MinorUnits;
  /** Commitment minus allocated; negative when over budget. */
  remaining: MinorUnits;
  /** Allocated as a whole percent of the commitment (can pass 100). */
  percent: number;
  /** For drawing the bar: 0 to 100. */
  barPercent: number;
  level: MeterLevel;
}

/**
 * Commitment vs. allocated for one bucket. Going over is allowed but flagged: amber from 85% of
 * the commitment, red above 100%. Integer maths only.
 */
export function budgetMeter(commitment: MinorUnits, allocated: MinorUnits): BudgetMeter {
  const over = allocated > commitment;
  const near = !over && allocated > 0 && allocated * 100 >= commitment * NEAR_LIMIT_PERCENT;
  const percent =
    commitment > 0 ? Math.round((allocated * 100) / commitment) : allocated > 0 ? 100 : 0;
  return {
    commitment,
    allocated,
    remaining: commitment - allocated,
    percent,
    barPercent: Math.min(100, Math.max(0, percent)),
    level: over ? "over" : near ? "near" : "ok",
  };
}

/** The signed-in partner's meters, from their own cards only. */
export function boardMeters(
  cards: readonly Pick<BoardCard, "bucket" | "amount" | "takenBy">[],
  commitment: { regularMonthly: MinorUnits; specialAnnual: MinorUnits },
): Record<Bucket, BudgetMeter> {
  const allocated = { regular: 0, special: 0 };
  for (const card of cards) if (card.takenBy === "me") allocated[card.bucket] += card.amount;
  return {
    regular: budgetMeter(commitment.regularMonthly, allocated.regular),
    special: budgetMeter(commitment.specialAnnual, allocated.special),
  };
}

// ---------- Filters ----------

export type AvailabilityFilter = "all" | "available" | "taken";
export type AmountSort = "default" | "high" | "low";

export interface BoardFilter {
  /** Lower-cased category, or "" for all. */
  category: string;
  /** Applies to the backlog: bucket lanes only ever hold the partner's own cards. */
  availability: AvailabilityFilter;
  sort: AmountSort;
}

export const NO_FILTER: BoardFilter = { category: "", availability: "all", sort: "default" };

/** Regular amounts are monthly, special yearly: compare them per year. */
export function annualAmount(card: Pick<BoardCard, "bucket" | "amount">): MinorUnits {
  return card.bucket === "regular" ? card.amount * 12 : card.amount;
}

export function categoriesOf(cards: readonly Pick<BoardCard, "category">[]): string[] {
  const byKey = new Map<string, string>();
  for (const card of cards) {
    const key = card.category.toLocaleLowerCase("en");
    if (!byKey.has(key)) byKey.set(key, card.category);
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b, "en"));
}

/**
 * The cards of one lane, filtered and ordered. In the backlog, cards the partner has taken
 * come last.
 */
export function laneCards<T extends BoardCard>(
  cards: readonly T[],
  lane: Lane,
  filter: BoardFilter = NO_FILTER,
): T[] {
  const list = cards.filter((card) => {
    if (laneOf(card) !== lane) return false;
    if (filter.category && card.category.toLocaleLowerCase("en") !== filter.category) return false;
    if (lane === "backlog" && filter.availability === "available" && card.takenBy) return false;
    if (lane === "backlog" && filter.availability === "taken" && !card.takenBy) return false;
    return true;
  });
  const byName = (a: T, b: T) =>
    a.category.localeCompare(b.category, "en") || a.subcategory.localeCompare(b.subcategory, "en");
  const order = (a: T, b: T) => {
    if (filter.sort === "high") return annualAmount(b) - annualAmount(a) || byName(a, b);
    if (filter.sort === "low") return annualAmount(a) - annualAmount(b) || byName(a, b);
    return byName(a, b);
  };
  return list.sort((a, b) => {
    if (lane === "backlog") {
      const taken = Number(a.takenBy === "partner") - Number(b.takenBy === "partner");
      if (taken !== 0) return taken;
    }
    return order(a, b);
  });
}

// ---------- Adding an expense ----------

/** Upper limit per expense amount: 10 million in the family currency. */
export const MAX_EXPENSE: MinorUnits = 10_000_000_00;
export const MAX_NAME_LENGTH = 80;

export type ExpenseField = "category" | "subcategory" | "amount" | "bucket";
export type ExpenseFieldError = "required" | "too_long" | "not_above_zero" | "too_large";

export type ParsedNewExpense =
  | { ok: true; expense: { category: string; subcategory: string; bucket: Bucket; amount: number } }
  | { ok: false; fields: Partial<Record<ExpenseField, ExpenseFieldError>> };

/**
 * A manual expense has the same shape as an imported one. Added in a bucket lane, its bucket is
 * that lane's; added in the backlog, the partner picks it.
 */
export function parseNewExpense(
  input: { category: string; subcategory: string; amount: string; bucket: string; lane: Lane },
  options: { currency: string },
): ParsedNewExpense {
  const fields: Partial<Record<ExpenseField, ExpenseFieldError>> = {};
  const clean = (s: string) => s.trim().replace(/\s+/g, " ");
  const category = clean(input.category);
  const subcategory = clean(input.subcategory);
  for (const [field, value] of [
    ["category", category],
    ["subcategory", subcategory],
  ] as const) {
    if (value === "") fields[field] = "required";
    else if (value.length > MAX_NAME_LENGTH) fields[field] = "too_long";
  }

  const bucket = input.lane === "backlog" ? input.bucket : input.lane;
  if (bucket !== "regular" && bucket !== "special") fields.bucket = "required";

  let amount = 0;
  if (input.amount.trim() === "") fields.amount = "required";
  else {
    const parsed = parseAmount(input.amount, { currency: options.currency });
    if (!parsed.ok || parsed.minor <= 0) fields.amount = "not_above_zero";
    else if (parsed.minor > MAX_EXPENSE) fields.amount = "too_large";
    else amount = parsed.minor;
  }

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, expense: { category, subcategory, bucket: bucket as Bucket, amount } };
}
