import "server-only";
import type { Slot } from "@/domain/family";
import {
  buildSteps,
  partnerStage,
  type CommitmentStatus,
  type PartnerFacts,
  type PartnerStage,
  type Step,
} from "@/domain/progress";
import { db } from "@/lib/db";
import { requireFamilyContext } from "./tenant";

export interface DashboardPartner {
  slot: Slot;
  name: string;
  isMe: boolean;
  stage: PartnerStage;
  /** Only ever set for the signed-in partner, or for both once the year is in review. */
  amounts: { regularMonthly: number; specialAnnual: number } | null;
  /** Expenses taken on the board. A count, never amounts: taken cards are visible anyway. */
  takenCount: number;
}

export interface Dashboard {
  family: { name: string; currency: string; language: string };
  year: number | null;
  status: "setup" | "planning" | "review" | "approved" | null;
  steps: Step[];
  /** Slot A first, then slot B. A slot nobody has joined yet is null. */
  partners: [DashboardPartner | null, DashboardPartner | null];
  expenses: {
    count: number;
    regularMonthly: number;
    specialAnnual: number;
    lastFileName: string | null;
  };
}

/**
 * Everything the dashboard shows. Privacy: before the joint review the other partner's
 * commitment amounts are never read from the database, so they can't leak into the response.
 */
export async function getDashboard(userId: string): Promise<Dashboard> {
  const ctx = await requireFamilyContext(userId);
  const family = await db.family.findUniqueOrThrow({
    where: { id: ctx.familyId },
    select: {
      name: true,
      currency: true,
      language: true,
      memberships: {
        select: { slot: true, user: { select: { id: true, name: true, email: true } } },
      },
    },
  });
  const year = await db.budgetYear.findFirst({
    where: { familyId: ctx.familyId },
    orderBy: { year: "desc" },
    select: { id: true, year: true, status: true },
  });

  const status = year?.status ?? null;
  const shared = status === "review" || status === "approved";
  const yearScope = { familyId: ctx.familyId, budgetYearId: year?.id ?? "" };

  const [commitments, myCommitment, submissions, approvals, allocations, buckets, lastImport] = year
    ? await Promise.all([
        db.commitment.findMany({
          where: yearScope,
          select: {
            userId: true,
            status: true,
            ...(shared ? { regularMonthly: true, specialAnnual: true } : {}),
          },
        }),
        db.commitment.findFirst({
          where: { ...yearScope, userId },
          select: { regularMonthly: true, specialAnnual: true },
        }),
        db.boardSubmission.findMany({ where: yearScope, select: { userId: true } }),
        db.approval.findMany({ where: yearScope, select: { userId: true } }),
        db.allocation.groupBy({
          by: ["ownerUserId"],
          // Only expenses still in play: removed or missing-from-import ones aren't "taken".
          where: { ...yearScope, mode: "single", expense: { state: "active" } },
          _count: true,
        }),
        db.expense.groupBy({
          by: ["bucket"],
          where: { ...yearScope, state: "active" },
          _count: true,
          _sum: { amount: true },
        }),
        db.importBatch.findFirst({
          where: yearScope,
          orderBy: { createdAt: "desc" },
          select: { fileName: true },
        }),
      ])
    : [[], null, [], [], [], [], null];

  const memberFor = (slot: Slot) => family.memberships.find((m) => m.slot === slot) ?? null;
  const factsFor = (memberId: string): PartnerFacts => ({
    commitment: (commitments.find((c) => c.userId === memberId)?.status ??
      "none") as CommitmentStatus,
    boardSubmitted: submissions.some((s) => s.userId === memberId),
    approved: approvals.some((a) => a.userId === memberId),
  });

  const partnerFor = (slot: Slot): DashboardPartner | null => {
    const member = memberFor(slot);
    if (!member) return null;
    const memberId = member.user.id;
    const isMe = memberId === userId;
    const commitment = commitments.find((c) => c.userId === memberId);
    const sharedAmounts =
      shared && commitment && "regularMonthly" in commitment
        ? {
            regularMonthly: commitment.regularMonthly as number,
            specialAnnual: commitment.specialAnnual as number,
          }
        : null;
    return {
      slot,
      name: member.user.name ?? member.user.email,
      isMe,
      stage: partnerStage(status ?? "setup", factsFor(memberId)),
      amounts: (isMe ? myCommitment : null) ?? sharedAmounts,
      takenCount: allocations.find((a) => a.ownerUserId === memberId)?._count ?? 0,
    };
  };

  const slotFacts = (slot: Slot) => {
    const member = memberFor(slot);
    return member ? factsFor(member.user.id) : null;
  };

  const regular = buckets.find((b) => b.bucket === "regular");
  const special = buckets.find((b) => b.bucket === "special");
  const count = (regular?._count ?? 0) + (special?._count ?? 0);

  return {
    family: { name: family.name, currency: family.currency, language: family.language },
    year: year?.year ?? null,
    status,
    steps: buildSteps({
      status: status ?? "setup",
      expenseCount: count,
      partners: [slotFacts("A"), slotFacts("B")],
    }),
    partners: [partnerFor("A"), partnerFor("B")],
    expenses: {
      count,
      regularMonthly: regular?._sum.amount ?? 0,
      specialAnnual: special?._sum.amount ?? 0,
      lastFileName: lastImport?.fileName ?? null,
    },
  };
}
