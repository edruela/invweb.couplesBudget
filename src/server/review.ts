import "server-only";
import { newId } from "@/lib/ids";
import { z } from "zod";
import { MAX_COMMITMENT, parseCommitment } from "@/domain/commitment";
import type { Slot } from "@/domain/family";
import type { Bucket } from "@/domain/import";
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
import { familyCrypto, type Actor, type FamilyCipher } from "./crypto";
import { ServiceError } from "./errors";
import { displayName, familyMembers } from "./members";
import {
  byCategory,
  decryptCommitment,
  decryptExpense,
  decryptSplit,
  encryptCommitment,
  encryptExpense,
  encryptNewExpense,
  encryptReviewEvent,
  encryptSplit,
  EXPENSE_ENC_SELECT,
} from "./records";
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
  const members = await familyMembers(familyId, client);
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
  ...EXPENSE_ENC_SELECT,
  bucket: true,
  source: true,
  state: true,
  allocation: {
    select: { id: true, mode: true, ownerUserId: true, splitPercentAEnc: true },
  },
} as const;

type EncryptedRow = Prisma.ExpenseGetPayload<{ select: typeof ROW_SELECT }>;

/** An expense row with its values decrypted and its cover worked out. */
function plainRow(
  crypto: FamilyCipher,
  row: EncryptedRow,
  slotOf: (id: string | null) => Slot | null,
) {
  const plain = decryptExpense(crypto, row);
  const allocation = row.allocation
    ? {
        id: row.allocation.id,
        mode: row.allocation.mode,
        ownerUserId: row.allocation.ownerUserId,
        splitPercentA: decryptSplit(crypto, row.allocation),
      }
    : null;
  return {
    id: row.id,
    category: plain.category,
    subcategory: plain.subcategory,
    bucket: row.bucket,
    amount: plain.amount,
    source: row.source,
    state: row.state,
    removedReason: plain.removedReason,
    cover: coverOf(allocation, slotOf),
  };
}

const BUCKET_ORDER: Record<Bucket, number> = { regular: 0, special: 1 };

/**
 * Everything the joint review shows. Both partners' amounts are read only once the year is in
 * review (or approved), so nothing leaks before the joint review.
 */
export async function getReviewPage(actor: Actor): Promise<ReviewPage> {
  const userId = actor.userId;
  const ctx = await requireFamilyContext(userId);
  const crypto = familyCrypto(actor, ctx);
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
      select: { id: true, userId: true, regularMonthlyEnc: true, specialAnnualEnc: true },
    }),
    db.approval.findMany({ where: scope, select: { userId: true } }),
    db.expense.findMany({ where: scope, select: ROW_SELECT }),
  ]);

  const commitmentOf = (user: { id: string }) => {
    const c = commitments.find((x) => x.userId === user.id);
    return c ? decryptCommitment(crypto, c) : { regularMonthly: 0, specialAnnual: 0 };
  };
  const partner = (slot: Slot, user: { id: string; name: string | null; email: string }) => ({
    slot,
    name: displayName(user),
    isMe: user.id === userId,
    approved: approvals.some((a) => a.userId === user.id),
    commitment: commitmentOf(user),
  });

  const rows: ReviewRow[] = expenses
    .map((row) => {
      const expense = plainRow(crypto, row, slotOf);
      return { ...expense, shares: sharesOf(expense) };
    })
    .sort((a, b) => BUCKET_ORDER[a.bucket] - BUCKET_ORDER[b.bucket] || byCategory(a, b));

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
  before: unknown;
  after: unknown;
}

interface ReviewScope {
  tx: Prisma.TransactionClient;
  ctx: FamilyContext;
  crypto: FamilyCipher;
  year: { id: string; rolloverEnabled: boolean };
  currency: string;
  bySlot: (slot: Slot) => { id: string } | null;
  slotOf: (userId: string | null) => Slot | null;
}

/**
 * Runs one change of the joint review: locks the budget year, checks it is in review, and, when
 * something actually changed, logs it (encrypted) and clears both approvals. A no-op changes
 * nothing.
 */
async function change(
  actor: Actor,
  run: (scope: ReviewScope) => Promise<ReviewChange[]>,
): Promise<{ changed: boolean }> {
  const userId = actor.userId;
  const ctx = await requireFamilyContext(userId);
  const crypto = familyCrypto(actor, ctx);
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

    const changes = await run({
      tx,
      ctx,
      crypto,
      year: locked,
      currency: family.currency,
      bySlot,
      slotOf,
    });
    if (changes.length === 0) return { changed: false };

    await tx.approval.deleteMany({ where: { familyId: ctx.familyId, budgetYearId: locked.id } });
    await tx.reviewEvent.createMany({
      data: changes.map((c) => {
        const id = newId();
        return {
          id,
          familyId: ctx.familyId,
          budgetYearId: locked.id,
          userId,
          expenseId: c.expenseId ?? null,
          action: c.action,
          ...encryptReviewEvent(crypto, id, { before: c.before, after: c.after }),
        };
      }),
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
  return {
    ...plainRow(scope.crypto, expense, scope.slotOf),
    allocationId: expense.allocation?.id ?? null,
  };
}

const label = (e: { category: string; subcategory: string; bucket: Bucket }) => ({
  category: e.category,
  subcategory: e.subcategory,
  bucket: e.bucket,
});

async function writeCover(
  scope: ReviewScope,
  expense: { id: string; allocationId: string | null },
  cover: Cover,
) {
  const { tx, ctx, year, crypto } = scope;
  if (cover.kind === "none") {
    await tx.allocation.deleteMany({ where: { expenseId: expense.id, familyId: ctx.familyId } });
    return;
  }
  // The allocation's id is part of the split's AAD, so it is fixed before writing.
  const allocationId = expense.allocationId ?? newId();
  const data =
    cover.kind === "single"
      ? {
          mode: "single" as const,
          ownerUserId: scope.bySlot(cover.slot)!.id,
          splitPercentAEnc: null,
        }
      : {
          mode: "split" as const,
          ownerUserId: null,
          splitPercentAEnc: encryptSplit(crypto, allocationId, cover.percentA),
        };
  if (expense.allocationId) {
    await tx.allocation.update({
      where: { id: allocationId, familyId: ctx.familyId },
      data,
    });
  } else {
    await tx.allocation.create({
      data: {
        id: allocationId,
        familyId: ctx.familyId,
        budgetYearId: year.id,
        expenseId: expense.id,
        ...data,
      },
    });
  }
}

/** Assigns an active expense to partner A, partner B, a split, or nobody. */
export async function assignExpense(actor: Actor, raw: unknown) {
  const input = parse(assignInput, raw);
  return change(actor, async (scope) => {
    const expense = await findExpense(scope, input.expenseId);
    if (expense.state !== "active") throw new ServiceError("expense_not_active");
    if (sameCover(expense.cover, input.cover)) return [];
    await writeCover(scope, expense, input.cover);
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
export async function editExpenseAmount(actor: Actor, raw: unknown) {
  const input = parse(amountInput, raw);
  return change(actor, async (scope) => {
    const amount = parseExpenseAmount(input.amount, scope.currency);
    if (!amount.ok) throw new ServiceError("invalid_input", { amount: amount.error });
    const expense = await findExpense(scope, input.expenseId);
    if (expense.state !== "active") throw new ServiceError("expense_not_active");
    if (expense.amount === amount.minor) return [];
    await scope.tx.expense.update({
      where: { id: expense.id, familyId: scope.ctx.familyId },
      data: encryptExpense(scope.crypto, expense.id, { amount: amount.minor }),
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
export async function removeExpense(actor: Actor, raw: unknown) {
  const input = parse(removeInput, raw);
  return change(actor, async (scope) => {
    const expense = await findExpense(scope, input.expenseId);
    if (expense.state === "removed") return [];
    const reason = input.reason ? input.reason : null;
    await scope.tx.expense.update({
      where: { id: expense.id, familyId: scope.ctx.familyId },
      data: {
        state: "removed",
        ...encryptExpense(scope.crypto, expense.id, { removedReason: reason }),
      },
    });
    await writeCover(scope, expense, { kind: "none" });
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
export async function restoreExpense(actor: Actor, raw: unknown) {
  const input = parse(restoreInput, raw);
  return change(actor, async (scope) => {
    const expense = await findExpense(scope, input.expenseId);
    if (expense.state === "active") return [];
    await scope.tx.expense.update({
      where: { id: expense.id, familyId: scope.ctx.familyId },
      data: { state: "active", removedReasonEnc: null },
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
export async function addReviewExpense(actor: Actor, raw: unknown) {
  const input = parse(addInput, raw);
  return change(actor, async (scope) => {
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

    const id = newId();
    const encrypted = encryptNewExpense(scope.crypto, id, {
      category,
      subcategory,
      amount: amount.minor,
    });
    const existing = await scope.tx.expense.findUnique({
      where: {
        budgetYearId_lineKey: { budgetYearId: scope.year.id, lineKey: encrypted.lineKey },
      },
      select: { id: true },
    });
    if (existing) throw new ServiceError("expense_exists");

    await scope.tx.expense.create({
      data: {
        id,
        familyId: scope.ctx.familyId,
        budgetYearId: scope.year.id,
        ...encrypted,
        bucket: input.bucket,
        source: "manual",
        createdBy: scope.ctx.userId,
      },
    });
    const expense = { id, category, subcategory, bucket: input.bucket, allocationId: null };
    await writeCover(scope, expense, input.cover);
    return [
      {
        expenseId: id,
        action: "add",
        before: null,
        after: { ...label(expense), amount: amount.minor, cover: input.cover },
      },
    ];
  });
}

/** Switches the roll-over of unused regular budget into special projects on or off. */
export async function setRollover(actor: Actor, raw: unknown) {
  const input = parse(rolloverInput, raw);
  return change(actor, async (scope) => {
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
export async function adjustCommitment(actor: Actor, raw: unknown) {
  const input = parse(commitmentInput, raw);
  return change(actor, async (scope) => {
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
    const row = await scope.tx.commitment.findUnique({
      where,
      select: { id: true, regularMonthlyEnc: true, specialAnnualEnc: true },
    });
    const existing = row ? decryptCommitment(scope.crypto, row) : null;
    const before = existing ?? { regularMonthly: 0, specialAnnual: 0 };
    if (
      existing &&
      existing.regularMonthly === parsed.amounts.regularMonthly &&
      existing.specialAnnual === parsed.amounts.specialAnnual
    ) {
      return [];
    }
    if (row) {
      await scope.tx.commitment.update({
        where: { id: row.id },
        data: encryptCommitment(scope.crypto, row.id, parsed.amounts),
      });
    } else {
      const id = newId();
      await scope.tx.commitment.create({
        data: {
          id,
          familyId: scope.ctx.familyId,
          budgetYearId: scope.year.id,
          userId: partner.id,
          ...encryptCommitment(scope.crypto, id, parsed.amounts),
          status: "submitted",
        },
      });
    }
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
export async function approveBudget(actor: Actor) {
  const userId = actor.userId;
  const ctx = await requireFamilyContext(userId);
  familyCrypto(actor, ctx); // Only an unlocked session can approve.
  return db.$transaction(async (tx) => {
    const year = await lockReviewYear(tx, ctx);
    const members = await tx.membership.findMany({
      where: { familyId: ctx.familyId },
      select: { userId: true },
    });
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
      members.map((m) => m.userId),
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
export async function withdrawApproval(actor: Actor) {
  const userId = actor.userId;
  const ctx = await requireFamilyContext(userId);
  familyCrypto(actor, ctx); // Only an unlocked session can change approvals.
  return db.$transaction(async (tx) => {
    const year = await lockReviewYear(tx, ctx);
    await tx.approval.deleteMany({
      where: { familyId: ctx.familyId, budgetYearId: year.id, userId },
    });
  });
}
