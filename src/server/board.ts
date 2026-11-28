import "server-only";
import { z } from "zod";
import {
  boardMeters,
  canEditBoard,
  canRelease,
  canTake,
  parseNewExpense,
  type BoardCard,
  type BoardRuleError,
  type BudgetMeter,
  type PlannerFacts,
} from "@/domain/board";
import type { BudgetYearStatus } from "@/domain/commitment";
import type { Slot } from "@/domain/family";
import { expenseKey, type Bucket } from "@/domain/import";
import { trendPercent } from "@/domain/import-merge";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { ServiceError } from "./errors";
import { currentBudgetYear, requireFamilyContext, type FamilyContext } from "./tenant";

export interface BoardPartner {
  name: string;
  slot: Slot;
}

/**
 * What the board shows the signed-in partner. Privacy: before the joint review it never carries
 * the other partner's commitment, meters or totals. Their taken expenses are only the expense
 * itself with `takenBy: "partner"`.
 */
export interface BoardView {
  year: number;
  status: BudgetYearStatus;
  currency: string;
  language: string;
  me: BoardPartner;
  partner: BoardPartner | null;
  /** The signed-in partner's own commitment. */
  commitment: {
    status: "draft" | "submitted";
    regularMonthly: number;
    specialAnnual: number;
  } | null;
  /** The signed-in partner's own meters. */
  meters: Record<Bucket, BudgetMeter> | null;
  boardSubmitted: boolean;
  /** Status only, never amounts. */
  partnerBoardSubmitted: boolean;
  editable: boolean;
  lockReason: BoardRuleError | null;
  cards: BoardCard[];
}

async function requireYear(ctx: FamilyContext) {
  const year = await currentBudgetYear(ctx);
  if (!year) throw new ServiceError("no_budget_year");
  return year;
}

export async function getBoard(userId: string): Promise<BoardView> {
  const ctx = await requireFamilyContext(userId);
  const year = await requireYear(ctx);
  const scope = { familyId: ctx.familyId, budgetYearId: year.id };

  const [family, members, commitment, submissions, expenses] = await Promise.all([
    db.family.findUniqueOrThrow({
      where: { id: ctx.familyId },
      select: { currency: true, language: true },
    }),
    db.membership.findMany({
      where: { familyId: ctx.familyId },
      select: { slot: true, user: { select: { id: true, name: true, email: true } } },
    }),
    // Only ever the signed-in partner's own commitment.
    db.commitment.findUnique({
      where: { budgetYearId_userId: { budgetYearId: year.id, userId } },
      select: { familyId: true, status: true, regularMonthly: true, specialAnnual: true },
    }),
    db.boardSubmission.findMany({ where: scope, select: { userId: true } }),
    db.expense.findMany({
      where: { ...scope, state: "active" },
      select: {
        id: true,
        category: true,
        subcategory: true,
        bucket: true,
        amount: true,
        previousAmount: true,
        source: true,
        allocation: { select: { ownerUserId: true } },
      },
      orderBy: [{ category: "asc" }, { subcategory: "asc" }],
    }),
  ]);

  const mine = commitment && commitment.familyId === ctx.familyId ? commitment : null;
  const memberOf = (member: (typeof members)[number]): BoardPartner => ({
    name: member.user.name ?? member.user.email,
    slot: member.slot,
  });
  const meMember = members.find((m) => m.user.id === userId);
  const partnerMember = members.find((m) => m.user.id !== userId);

  const cards: BoardCard[] = expenses.map((e) => ({
    id: e.id,
    category: e.category,
    subcategory: e.subcategory,
    bucket: e.bucket,
    amount: e.amount,
    previousAmount: e.previousAmount,
    trend: trendPercent(e.amount, e.previousAmount),
    isNew: e.source === "manual",
    takenBy: !e.allocation ? null : e.allocation.ownerUserId === userId ? "me" : "partner",
  }));

  const boardSubmitted = submissions.some((s) => s.userId === userId);
  const rule = canEditBoard({
    yearStatus: year.status,
    commitmentStatus: mine?.status ?? null,
    boardSubmitted,
  });

  return {
    year: year.year,
    status: year.status,
    currency: family.currency,
    language: family.language,
    me: meMember ? memberOf(meMember) : { name: "", slot: ctx.slot },
    partner: partnerMember ? memberOf(partnerMember) : null,
    commitment: mine
      ? {
          status: mine.status,
          regularMonthly: mine.regularMonthly,
          specialAnnual: mine.specialAnnual,
        }
      : null,
    meters: mine ? boardMeters(cards, mine) : null,
    boardSubmitted,
    partnerBoardSubmitted: submissions.some((s) => s.userId !== userId),
    editable: rule.ok,
    lockReason: rule.ok ? null : rule.error,
    cards,
  };
}

/**
 * Starts a board change: locks the budget year row so status changes and takes can't interleave,
 * and gathers the partner's own facts for the rules.
 */
async function lockPlanner(tx: Prisma.TransactionClient, ctx: FamilyContext) {
  const year = await requireYear(ctx);
  await tx.$queryRaw`SELECT id FROM "BudgetYear" WHERE id = ${year.id} FOR UPDATE`;
  const locked = await tx.budgetYear.findUniqueOrThrow({ where: { id: year.id } });
  // One query at a time: a transaction runs on a single connection.
  const commitment = await tx.commitment.findUnique({
    where: { budgetYearId_userId: { budgetYearId: year.id, userId: ctx.userId } },
    select: { status: true },
  });
  const submission = await tx.boardSubmission.findUnique({
    where: { budgetYearId_userId: { budgetYearId: year.id, userId: ctx.userId } },
    select: { id: true },
  });
  const facts: PlannerFacts = {
    yearStatus: locked.status,
    commitmentStatus: commitment?.status ?? null,
    boardSubmitted: !!submission,
  };
  return { year: locked, facts };
}

async function findActiveExpense(
  tx: Prisma.TransactionClient,
  ctx: FamilyContext,
  id: string,
  budgetYearId: string,
) {
  const expense = await tx.expense.findFirst({
    where: { id, familyId: ctx.familyId, budgetYearId, state: "active" },
    select: {
      id: true,
      bucket: true,
      allocation: { select: { id: true, ownerUserId: true } },
    },
  });
  if (!expense) throw new ServiceError("expense_not_found");
  return expense;
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

const takeInput = z.object({
  expenseId: z.string().min(1).max(64),
  lane: z.enum(["backlog", "regular", "special"]),
});

/** Takes an expense into the partner's bucket lane. First come, first served. */
export async function takeExpense(userId: string, raw: unknown) {
  const ctx = await requireFamilyContext(userId);
  const input = takeInput.safeParse(raw);
  if (!input.success) throw new ServiceError("invalid_input");

  try {
    return await db.$transaction(async (tx) => {
      const { year, facts } = await lockPlanner(tx, ctx);
      const board = canEditBoard(facts);
      if (!board.ok) throw new ServiceError(board.error);
      const expense = await findActiveExpense(tx, ctx, input.data.expenseId, year.id);
      const rule = canTake({
        ...facts,
        userId,
        bucket: expense.bucket,
        lane: input.data.lane,
        ownerUserId: expense.allocation?.ownerUserId ?? null,
        allocated: !!expense.allocation,
      });
      if (!rule.ok) throw new ServiceError(rule.error);
      if (expense.allocation) return { expenseId: expense.id };

      // The unique expenseId is the real lock: a second take fails here even without the row lock.
      await tx.allocation.create({
        data: {
          familyId: ctx.familyId,
          budgetYearId: year.id,
          expenseId: expense.id,
          mode: "single",
          ownerUserId: userId,
        },
      });
      return { expenseId: expense.id };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ServiceError("expense_taken");
    throw error;
  }
}

const releaseInput = z.object({ expenseId: z.string().min(1).max(64) });

/** Returns one of the partner's own expenses to the backlog. */
export async function releaseExpense(userId: string, raw: unknown) {
  const ctx = await requireFamilyContext(userId);
  const input = releaseInput.safeParse(raw);
  if (!input.success) throw new ServiceError("invalid_input");

  return db.$transaction(async (tx) => {
    const { year, facts } = await lockPlanner(tx, ctx);
    const board = canEditBoard(facts);
    if (!board.ok) throw new ServiceError(board.error);
    const expense = await findActiveExpense(tx, ctx, input.data.expenseId, year.id);
    const rule = canRelease({
      ...facts,
      userId,
      ownerUserId: expense.allocation?.ownerUserId ?? null,
      allocated: !!expense.allocation,
    });
    if (!rule.ok) throw new ServiceError(rule.error);
    if (expense.allocation) {
      await tx.allocation.delete({ where: { id: expense.allocation.id, familyId: ctx.familyId } });
    }
    return { expenseId: expense.id };
  });
}

const addInput = z.object({
  category: z.string().max(200),
  subcategory: z.string().max(200),
  amount: z.string().max(40),
  bucket: z.string().max(20).default(""),
  lane: z.enum(["backlog", "regular", "special"]),
});

/**
 * Adds a manual expense. Added in a bucket lane, it is created and taken by the partner at once;
 * added in the backlog it is free for either partner.
 */
export async function addExpense(userId: string, raw: unknown) {
  const ctx = await requireFamilyContext(userId);
  const input = addInput.safeParse(raw);
  if (!input.success) throw new ServiceError("invalid_input");
  const family = await db.family.findUniqueOrThrow({
    where: { id: ctx.familyId },
    select: { currency: true },
  });
  const parsed = parseNewExpense(input.data, { currency: family.currency });
  if (!parsed.ok) throw new ServiceError("invalid_input", parsed.fields);
  const { expense } = parsed;
  const lineKey = expenseKey(expense.category, expense.subcategory);

  try {
    return await db.$transaction(async (tx) => {
      const { year, facts } = await lockPlanner(tx, ctx);
      const board = canEditBoard(facts);
      if (!board.ok) throw new ServiceError(board.error);

      const existing = await tx.expense.findUnique({
        where: { budgetYearId_lineKey: { budgetYearId: year.id, lineKey } },
        select: { id: true },
      });
      if (existing) throw new ServiceError("duplicate_expense", { subcategory: "duplicate" });

      const created = await tx.expense.create({
        data: {
          familyId: ctx.familyId,
          budgetYearId: year.id,
          ...expense,
          lineKey,
          source: "manual",
          createdBy: userId,
        },
        select: { id: true },
      });
      if (input.data.lane !== "backlog") {
        await tx.allocation.create({
          data: {
            familyId: ctx.familyId,
            budgetYearId: year.id,
            expenseId: created.id,
            mode: "single",
            ownerUserId: userId,
          },
        });
      }
      return { expenseId: created.id };
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ServiceError("duplicate_expense", { subcategory: "duplicate" });
    }
    throw error;
  }
}

/**
 * Submits the partner's board, which locks it. When both partners have submitted, the year moves
 * to the joint review in the same transaction.
 */
export async function submitBoard(userId: string) {
  const ctx = await requireFamilyContext(userId);
  return db.$transaction(async (tx) => {
    const { year, facts } = await lockPlanner(tx, ctx);
    const board = canEditBoard(facts);
    if (!board.ok) throw new ServiceError(board.error);

    await tx.boardSubmission.create({
      data: { familyId: ctx.familyId, budgetYearId: year.id, userId },
    });
    const submitted = await tx.boardSubmission.count({
      where: { familyId: ctx.familyId, budgetYearId: year.id },
    });
    const partners = await tx.membership.count({ where: { familyId: ctx.familyId } });
    if (partners === 2 && submitted === 2) {
      await tx.budgetYear.update({ where: { id: year.id }, data: { status: "review" } });
      return { status: "review" as const };
    }
    return { status: year.status };
  });
}
