import "server-only";
import { z } from "zod";
import { MAX_COMMITMENT, parseCommitment } from "@/domain/commitment";
import type { Slot } from "@/domain/family";
import { expenseKey, type Bucket } from "@/domain/import";
import { parseAmount } from "@/domain/money";
import {
  MAX_SPLIT_PERCENT,
  MIN_SPLIT_PERCENT,
  REVIEW_GROUPS,
  bothApproved,
  groupOf,
  reviewTotals,
  sameCover,
  sharesOf,
  subtotals,
  type Cover,
  type ExpenseState,
  type ReviewGroup,
  type ReviewTotals,
  type Shares,
} from "@/domain/review";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { ServiceError } from "./errors";
import { currentBudgetYear, requireFamilyContext, type FamilyContext } from "./tenant";

/** Upper limit for one expense: 10 million in the family currency. */
export const MAX_EXPENSE_AMOUNT = MAX_COMMITMENT;
export const MAX_NAME_LENGTH = 80;
export const MAX_REASON_LENGTH = 200;

// ---------- Input ----------

const id = z.string().min(1).max(64);
const coverInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({ kind: z.literal("single"), slot: z.enum(["A", "B"]) }),
  z.object({
    kind: z.literal("split"),
    percentA: z.number().int().min(MIN_SPLIT_PERCENT).max(MAX_SPLIT_PERCENT),
  }),
]);
const assignInput = z.object({ expenseId: id, cover: coverInput });
const amountInput = z.object({ expenseId: id, amount: z.string().max(40) });
const removeInput = z.object({
  expenseId: id,
  reason: z.string().trim().max(MAX_REASON_LENGTH).optional(),
});
const restoreInput = z.object({ expenseId: id });
const addInput = z.object({
  category: z.string().max(200),
  subcategory: z.string().max(200),
  bucket: z.enum(["regular", "special"]),
  amount: z.string().max(40),
  cover: coverInput,
});
const rolloverInput = z.object({ enabled: z.boolean() });
const commitmentInput = z.object({
  slot: z.enum(["A", "B"]),
  regularMonthly: z.string().max(40),
  specialAnnual: z.string().max(40),
});

function parse<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ServiceError("invalid_input");
  return parsed.data;
}

export type AmountFieldError = "required" | "not_a_number" | "not_above_zero" | "too_large";

function parseExpenseAmount(
  text: string,
  currency: string,
): { ok: true; minor: number } | { ok: false; error: AmountFieldError } {
  const parsed = parseAmount(text, { currency });
  if (!parsed.ok)
    return { ok: false, error: parsed.reason === "empty" ? "required" : "not_a_number" };
  if (parsed.minor <= 0) return { ok: false, error: "not_above_zero" };
  if (parsed.minor > MAX_EXPENSE_AMOUNT) return { ok: false, error: "too_large" };
  return { ok: true, minor: parsed.minor };
}

// ---------- Reading ----------

export interface ReviewRow {
  id: string;
  category: string;
  subcategory: string;
  bucket: Bucket;
  amount: number;
  source: "import" | "manual";
  state: ExpenseState;
  removedReason: string | null;
  cover: Cover;
  shares: Shares;
}

export interface ReviewPartner {
  slot: Slot;
  name: string;
  isMe: boolean;
  approved: boolean;
  commitment: { regularMonthly: number; specialAnnual: number };
}

export type ReviewPage =
  | {
      open: false;
      year: number | null;
      status: "setup" | "planning" | "review" | "approved" | null;
    }
  | {
      open: true;
      year: number;
      status: "review" | "approved";
      editable: boolean;
      currency: string;
      language: string;
      rolloverEnabled: boolean;
      partners: Record<Slot, ReviewPartner>;
      totals: ReviewTotals;
      groups: { key: ReviewGroup; rows: ReviewRow[]; regular: number; special: number }[];
    };

type Client = typeof db | Prisma.TransactionClient;

async function membersOf(client: Client, familyId: string) {
  const members = await client.membership.findMany({
    where: { familyId },
    select: { slot: true, user: { select: { id: true, name: true, email: true } } },
  });
  const bySlot = (slot: Slot) => members.find((m) => m.slot === slot)?.user ?? null;
  const slotOf = (userId: string | null): Slot | null =>
    members.find((m) => m.user.id === userId)?.slot ?? null;
  return { members, bySlot, slotOf };
}

function coverOf(
  allocation: {
    mode: "single" | "split";
    ownerUserId: string | null;
    splitPercentA: number | null;
  } | null,
  slotOf: (userId: string | null) => Slot | null,
): Cover {
  if (!allocation) return { kind: "none" };
  if (allocation.mode === "split" && allocation.splitPercentA !== null) {
    return { kind: "split", percentA: allocation.splitPercentA };
  }
  const slot = slotOf(allocation.ownerUserId);
  // An owner who isn't in the family any more can't cover anything: treat it as uncovered.
  return slot ? { kind: "single", slot } : { kind: "none" };
}

const ROW_SELECT = {
  id: true,
  category: true,
  subcategory: true,
  bucket: true,
  amount: true,
  source: true,
  state: true,
  removedReason: true,
  allocation: { select: { mode: true, ownerUserId: true, splitPercentA: true } },
} as const;

/**
 * Everything the joint review shows. Both partners' amounts are read only once the year is in
 * review (or approved), so nothing leaks before the joint review.
 */
export async function getReviewPage(userId: string): Promise<ReviewPage> {
  const ctx = await requireFamilyContext(userId);
  const year = await currentBudgetYear(ctx);
  if (!year) return { open: false, year: null, status: null };
  const { bySlot, slotOf } = await membersOf(db, ctx.familyId);
  const userA = bySlot("A");
  const userB = bySlot("B");
  if ((year.status !== "review" && year.status !== "approved") || !userA || !userB) {
    return { open: false, year: year.year, status: year.status };
  }

  const scope = { familyId: ctx.familyId, budgetYearId: year.id };
  const [family, commitments, approvals, expenses] = await Promise.all([
    db.family.findUniqueOrThrow({
      where: { id: ctx.familyId },
      select: { currency: true, language: true },
    }),
    db.commitment.findMany({
      where: scope,
      select: { userId: true, regularMonthly: true, specialAnnual: true },
    }),
    db.approval.findMany({ where: scope, select: { userId: true } }),
    db.expense.findMany({
      where: scope,
      select: ROW_SELECT,
      orderBy: [{ bucket: "asc" }, { category: "asc" }, { subcategory: "asc" }],
    }),
  ]);

  const commitmentOf = (user: { id: string }) => {
    const c = commitments.find((x) => x.userId === user.id);
    return { regularMonthly: c?.regularMonthly ?? 0, specialAnnual: c?.specialAnnual ?? 0 };
  };
  const partner = (slot: Slot, user: { id: string; name: string | null; email: string }) => ({
    slot,
    name: user.name ?? user.email,
    isMe: user.id === userId,
    approved: approvals.some((a) => a.userId === user.id),
    commitment: commitmentOf(user),
  });

  const rows: ReviewRow[] = expenses.map(({ allocation, ...expense }) => {
    const cover = coverOf(allocation, slotOf);
    return { ...expense, cover, shares: sharesOf({ ...expense, cover }) };
  });

  const totals = reviewTotals({
    commitments: { A: commitmentOf(userA), B: commitmentOf(userB) },
    expenses: rows,
    rolloverEnabled: year.rolloverEnabled,
  });

  return {
    open: true,
    year: year.year,
    status: year.status,
    editable: year.status === "review",
    currency: family.currency,
    language: family.language,
    rolloverEnabled: year.rolloverEnabled,
    partners: { A: partner("A", userA), B: partner("B", userB) },
    totals,
    groups: REVIEW_GROUPS.map((key) => {
      const list = rows.filter((r) => groupOf(r) === key);
      return { key, rows: list, ...subtotals(list) };
    }),
  };
}

// ---------- Changes ----------

interface ReviewChange {
  expenseId?: string;
  action:
    "assign" | "edit_amount" | "remove" | "restore" | "add" | "rollover" | "adjust_commitment";
  before: Prisma.InputJsonValue | null;
  after: Prisma.InputJsonValue | null;
}

interface ReviewScope {
  tx: Prisma.TransactionClient;
  ctx: FamilyContext;
  year: { id: string; rolloverEnabled: boolean };
  currency: string;
  bySlot: (slot: Slot) => { id: string } | null;
  slotOf: (userId: string | null) => Slot | null;
}

/**
 * Runs one change of the joint review: locks the budget year, checks it is in review, and, when
 * something actually changed, logs it and clears both approvals. A no-op changes nothing.
 */
async function change(
  userId: string,
  run: (scope: ReviewScope) => Promise<ReviewChange[]>,
): Promise<{ changed: boolean }> {
  const ctx = await requireFamilyContext(userId);
  const family = await db.family.findUniqueOrThrow({
    where: { id: ctx.familyId },
    select: { currency: true },
  });
  return db.$transaction(async (tx) => {
    const year = await currentBudgetYear(ctx);
    if (!year) throw new ServiceError("no_budget_year");
    await tx.$queryRaw`SELECT id FROM "BudgetYear" WHERE id = ${year.id} FOR UPDATE`;
    const locked = await tx.budgetYear.findUniqueOrThrow({ where: { id: year.id } });
    if (locked.status !== "review") throw new ServiceError("review_closed");
    const { bySlot, slotOf } = await membersOf(tx, ctx.familyId);
    if (!bySlot("A") || !bySlot("B")) throw new ServiceError("partner_missing");

    const changes = await run({ tx, ctx, year: locked, currency: family.currency, bySlot, slotOf });
    if (changes.length === 0) return { changed: false };

    await tx.approval.deleteMany({ where: { familyId: ctx.familyId, budgetYearId: locked.id } });
    await tx.reviewEvent.createMany({
      data: changes.map((c) => ({
        familyId: ctx.familyId,
        budgetYearId: locked.id,
        userId,
        expenseId: c.expenseId ?? null,
        action: c.action,
        before: c.before ?? undefined,
        after: c.after ?? undefined,
      })),
    });
    return { changed: true };
  });
}

/** An expense of this family's budget year. Ids from another family are simply not found. */
async function findExpense(scope: ReviewScope, expenseId: string) {
  const expense = await scope.tx.expense.findFirst({
    where: { id: expenseId, familyId: scope.ctx.familyId, budgetYearId: scope.year.id },
    select: ROW_SELECT,
  });
  if (!expense) throw new ServiceError("expense_not_found");
  return { ...expense, cover: coverOf(expense.allocation, scope.slotOf) };
}

const label = (e: { category: string; subcategory: string; bucket: Bucket }) => ({
  category: e.category,
  subcategory: e.subcategory,
  bucket: e.bucket,
});

async function writeCover(scope: ReviewScope, expenseId: string, cover: Cover) {
  const { tx, ctx, year } = scope;
  if (cover.kind === "none") {
    await tx.allocation.deleteMany({ where: { expenseId, familyId: ctx.familyId } });
    return;
  }
  const data =
    cover.kind === "single"
      ? {
          mode: "single" as const,
          ownerUserId: scope.bySlot(cover.slot)!.id,
          splitPercentA: null,
        }
      : { mode: "split" as const, ownerUserId: null, splitPercentA: cover.percentA };
  await tx.allocation.upsert({
    where: { expenseId },
    create: { familyId: ctx.familyId, budgetYearId: year.id, expenseId, ...data },
    update: data,
  });
}

/** Assigns an active expense to partner A, partner B, a split, or nobody. */
export async function assignExpense(userId: string, raw: unknown) {
  const input = parse(assignInput, raw);
  return change(userId, async (scope) => {
    const expense = await findExpense(scope, input.expenseId);
    if (expense.state !== "active") throw new ServiceError("expense_not_active");
    if (sameCover(expense.cover, input.cover)) return [];
    await writeCover(scope, expense.id, input.cover);
    return [
      {
        expenseId: expense.id,
        action: "assign",
        before: { ...label(expense), cover: expense.cover },
        after: { ...label(expense), cover: input.cover },
      },
    ];
  });
}

/** Edits the planned amount of an active expense (per month for regular, per year for special). */
export async function editExpenseAmount(userId: string, raw: unknown) {
  const input = parse(amountInput, raw);
  return change(userId, async (scope) => {
    const amount = parseExpenseAmount(input.amount, scope.currency);
    if (!amount.ok) throw new ServiceError("invalid_input", { amount: amount.error });
    const expense = await findExpense(scope, input.expenseId);
    if (expense.state !== "active") throw new ServiceError("expense_not_active");
    if (expense.amount === amount.minor) return [];
    await scope.tx.expense.update({
      where: { id: expense.id, familyId: scope.ctx.familyId },
      data: { amount: amount.minor },
    });
    return [
      {
        expenseId: expense.id,
        action: "edit_amount",
        before: { ...label(expense), amount: expense.amount },
        after: { ...label(expense), amount: amount.minor },
      },
    ];
  });
}

/**
 * Removes an expense from this year's budget, with an optional reason. Its cover is cleared, so a
 * restored expense comes back as not covered.
 */
export async function removeExpense(userId: string, raw: unknown) {
  const input = parse(removeInput, raw);
  return change(userId, async (scope) => {
    const expense = await findExpense(scope, input.expenseId);
    if (expense.state === "removed") return [];
    const reason = input.reason ? input.reason : null;
    await scope.tx.expense.update({
      where: { id: expense.id, familyId: scope.ctx.familyId },
      data: { state: "removed", removedReason: reason },
    });
    await writeCover(scope, expense.id, { kind: "none" });
    return [
      {
        expenseId: expense.id,
        action: "remove",
        before: { ...label(expense), state: expense.state, cover: expense.cover },
        after: { ...label(expense), state: "removed", reason },
      },
    ];
  });
}

/**
 * Brings a removed or missing-from-import expense back into the budget. A missing expense keeps
 * whoever covered it; a removed one comes back as not covered.
 */
export async function restoreExpense(userId: string, raw: unknown) {
  const input = parse(restoreInput, raw);
  return change(userId, async (scope) => {
    const expense = await findExpense(scope, input.expenseId);
    if (expense.state === "active") return [];
    await scope.tx.expense.update({
      where: { id: expense.id, familyId: scope.ctx.familyId },
      data: { state: "active", removedReason: null },
    });
    return [
      {
        expenseId: expense.id,
        action: "restore",
        before: { ...label(expense), state: expense.state },
        after: { ...label(expense), state: "active", cover: expense.cover },
      },
    ];
  });
}

export type NameFieldError = "required" | "too_long";

/** Adds an expense together. Same shape and uniqueness as imported ones (category › subcategory). */
export async function addReviewExpense(userId: string, raw: unknown) {
  const input = parse(addInput, raw);
  return change(userId, async (scope) => {
    const fields: Record<string, string> = {};
    const category = input.category.trim().replace(/\s+/g, " ");
    const subcategory = input.subcategory.trim().replace(/\s+/g, " ");
    for (const [field, value] of [
      ["category", category],
      ["subcategory", subcategory],
    ] as const) {
      if (value === "") fields[field] = "required";
      else if (value.length > MAX_NAME_LENGTH) fields[field] = "too_long";
    }
    const amount = parseExpenseAmount(input.amount, scope.currency);
    if (!amount.ok) fields.amount = amount.error;
    if (Object.keys(fields).length > 0 || !amount.ok) {
      throw new ServiceError("invalid_input", fields);
    }

    const lineKey = expenseKey(category, subcategory);
    const existing = await scope.tx.expense.findUnique({
      where: { budgetYearId_lineKey: { budgetYearId: scope.year.id, lineKey } },
      select: { id: true },
    });
    if (existing) throw new ServiceError("expense_exists");

    const expense = await scope.tx.expense.create({
      data: {
        familyId: scope.ctx.familyId,
        budgetYearId: scope.year.id,
        category,
        subcategory,
        lineKey,
        bucket: input.bucket,
        amount: amount.minor,
        source: "manual",
        createdBy: scope.ctx.userId,
      },
    });
    await writeCover(scope, expense.id, input.cover);
    return [
      {
        expenseId: expense.id,
        action: "add",
        before: null,
        after: { ...label(expense), amount: amount.minor, cover: input.cover },
      },
    ];
  });
}

/** Switches the roll-over of unused regular budget into special projects on or off. */
export async function setRollover(userId: string, raw: unknown) {
  const input = parse(rolloverInput, raw);
  return change(userId, async (scope) => {
    if (scope.year.rolloverEnabled === input.enabled) return [];
    await scope.tx.budgetYear.update({
      where: { id: scope.year.id, familyId: scope.ctx.familyId },
      data: { rolloverEnabled: input.enabled },
    });
    return [
      {
        action: "rollover",
        before: { rolloverEnabled: scope.year.rolloverEnabled },
        after: { rolloverEnabled: input.enabled },
      },
    ];
  });
}

/**
 * Adjusts either partner's commitment together. The partner is picked by slot and looked up in
 * the signed-in user's family, never by a user id from the client.
 */
export async function adjustCommitment(userId: string, raw: unknown) {
  const input = parse(commitmentInput, raw);
  return change(userId, async (scope) => {
    const parsed = parseCommitment(
      { regularMonthly: input.regularMonthly, specialAnnual: input.specialAnnual },
      { currency: scope.currency, submit: true },
    );
    if (!parsed.ok) {
      throw new ServiceError(
        "invalid_input",
        parsed.bothZero ? { form: "both_zero" } : (parsed.fields as Record<string, string>),
      );
    }
    const partner = scope.bySlot(input.slot)!;
    const where = { budgetYearId_userId: { budgetYearId: scope.year.id, userId: partner.id } };
    const existing = await scope.tx.commitment.findUnique({
      where,
      select: { regularMonthly: true, specialAnnual: true },
    });
    const before = existing ?? { regularMonthly: 0, specialAnnual: 0 };
    if (
      existing &&
      existing.regularMonthly === parsed.amounts.regularMonthly &&
      existing.specialAnnual === parsed.amounts.specialAnnual
    ) {
      return [];
    }
    await scope.tx.commitment.upsert({
      where,
      create: {
        familyId: scope.ctx.familyId,
        budgetYearId: scope.year.id,
        userId: partner.id,
        ...parsed.amounts,
        status: "submitted",
      },
      update: parsed.amounts,
    });
    return [
      {
        action: "adjust_commitment",
        before: { slot: input.slot, ...before },
        after: { slot: input.slot, ...parsed.amounts },
      },
    ];
  });
}

// ---------- Approvals ----------

async function lockReviewYear(tx: Prisma.TransactionClient, ctx: FamilyContext) {
  const year = await currentBudgetYear(ctx);
  if (!year) throw new ServiceError("no_budget_year");
  await tx.$queryRaw`SELECT id FROM "BudgetYear" WHERE id = ${year.id} FOR UPDATE`;
  const locked = await tx.budgetYear.findUniqueOrThrow({ where: { id: year.id } });
  if (locked.status !== "review") throw new ServiceError("review_closed");
  return locked;
}

/**
 * The signed-in partner approves the budget. When both partners have approved, the year moves
 * to `approved`. Each partner approves for themselves only.
 */
export async function approveBudget(userId: string) {
  const ctx = await requireFamilyContext(userId);
  return db.$transaction(async (tx) => {
    const year = await lockReviewYear(tx, ctx);
    const { members } = await membersOf(tx, ctx.familyId);
    await tx.approval.upsert({
      where: { budgetYearId_userId: { budgetYearId: year.id, userId } },
      create: { familyId: ctx.familyId, budgetYearId: year.id, userId },
      update: {},
    });
    const approvals = await tx.approval.findMany({
      where: { familyId: ctx.familyId, budgetYearId: year.id },
      select: { userId: true },
    });
    const done = bothApproved(
      members.map((m) => m.user.id),
      approvals.map((a) => a.userId),
    );
    if (done) {
      await tx.budgetYear.update({
        where: { id: year.id, familyId: ctx.familyId },
        data: { status: "approved" },
      });
    }
    return { approved: done };
  });
}

/** The signed-in partner takes back their approval (only while the year is still in review). */
export async function withdrawApproval(userId: string) {
  const ctx = await requireFamilyContext(userId);
  return db.$transaction(async (tx) => {
    const year = await lockReviewYear(tx, ctx);
    await tx.approval.deleteMany({
      where: { familyId: ctx.familyId, budgetYearId: year.id, userId },
    });
  });
}
