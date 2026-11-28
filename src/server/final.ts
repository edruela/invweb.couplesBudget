import "server-only";
import type { Slot } from "@/domain/family";
import { buildFinalBudget, type FinalBudget } from "@/domain/final";
import type { ReviewEventInput } from "@/domain/decisions";
import { db } from "@/lib/db";
import { newId } from "@/lib/ids";
import { familyCrypto, type Actor } from "./crypto";
import { ServiceError } from "./errors";
import { decryptReviewEvent, encryptReviewEvent } from "./records";
import { getReviewPage, type ReviewPartner } from "./review";
import { currentBudgetYear, requireFamilyContext } from "./tenant";

export interface FinalData {
  year: number;
  familyName: string;
  currency: string;
  language: string;
  rolloverEnabled: boolean;
  partners: Record<Slot, ReviewPartner>;
  budget: FinalBudget;
  /** The review log, oldest first, with the partner who made each change. */
  events: ReviewEventInput[];
}

export type FinalPage =
  | { open: false; year: number | null; status: "setup" | "planning" | "review" | null }
  | ({ open: true } & FinalData);

/**
 * The approved budget of the signed-in user's family. It reads through the joint review
 * (`getReviewPage`), so the final page, the CSV and the PDF use the same rows and totals.
 */
export async function getFinalPage(actor: Actor): Promise<FinalPage> {
  const ctx = await requireFamilyContext(actor.userId);
  const crypto = familyCrypto(actor, ctx);
  const year = await currentBudgetYear(ctx);
  if (!year) return { open: false, year: null, status: null };
  if (year.status !== "approved") return { open: false, year: year.year, status: year.status };

  const review = await getReviewPage(actor);
  if (!review.open || review.status !== "approved" || review.year !== year.year) {
    // Reopened between the two reads.
    return { open: false, year: year.year, status: "review" };
  }

  const [family, events, members] = await Promise.all([
    db.family.findUniqueOrThrow({ where: { id: ctx.familyId }, select: { nameEnc: true } }),
    db.reviewEvent.findMany({
      where: { familyId: ctx.familyId, budgetYearId: year.id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        userId: true,
        action: true,
        beforeEnc: true,
        afterEnc: true,
        createdAt: true,
      },
    }),
    db.membership.findMany({
      where: { familyId: ctx.familyId },
      select: { userId: true, slot: true },
    }),
  ]);
  const slotOf = (id: string): Slot | null => members.find((m) => m.userId === id)?.slot ?? null;

  const rows = review.groups.flatMap((g) => g.rows);
  const budget = buildFinalBudget({
    commitments: { A: review.partners.A.commitment, B: review.partners.B.commitment },
    expenses: rows,
    rolloverEnabled: review.rolloverEnabled,
  });

  return {
    open: true,
    year: review.year,
    familyName: crypto.dec("Family", "name", ctx.familyId, family.nameEnc),
    currency: review.currency,
    language: review.language,
    rolloverEnabled: review.rolloverEnabled,
    partners: review.partners,
    budget,
    events: events.map((e) => ({
      id: e.id,
      action: e.action,
      ...decryptReviewEvent(crypto, e),
      createdAt: e.createdAt,
      actor: slotOf(e.userId),
    })),
  };
}

/** The approved budget for an export. Refused (409 `budget_not_approved`) until it's approved. */
export async function requireFinalData(actor: Actor): Promise<FinalData> {
  const page = await getFinalPage(actor);
  if (!page.open) {
    throw new ServiceError(page.year === null ? "no_budget_year" : "budget_not_approved");
  }
  return page;
}

/**
 * Reopens the approved budget for changes: back to the joint review, both approvals cleared, and
 * the reopening logged. Either partner can do it. The budget year row is locked so a reopen
 * can't interleave with an approval or a second reopen.
 */
export async function reopenBudget(actor: Actor): Promise<void> {
  const ctx = await requireFamilyContext(actor.userId);
  const crypto = familyCrypto(actor, ctx);
  await db.$transaction(async (tx) => {
    const year = await currentBudgetYear(ctx);
    if (!year) throw new ServiceError("no_budget_year");
    await tx.$queryRaw`SELECT id FROM "BudgetYear" WHERE id = ${year.id} FOR UPDATE`;
    const locked = await tx.budgetYear.findUniqueOrThrow({ where: { id: year.id } });
    if (locked.status !== "approved") throw new ServiceError("budget_not_approved");

    await tx.budgetYear.update({
      where: { id: locked.id, familyId: ctx.familyId },
      data: { status: "review" },
    });
    await tx.approval.deleteMany({ where: { familyId: ctx.familyId, budgetYearId: locked.id } });
    const eventId = newId();
    await tx.reviewEvent.create({
      data: {
        id: eventId,
        familyId: ctx.familyId,
        budgetYearId: locked.id,
        userId: actor.userId,
        action: "reopen",
        ...encryptReviewEvent(crypto, eventId, {
          before: { status: "approved" },
          after: { status: "review" },
        }),
      },
    });
  });
}
