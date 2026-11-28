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
import { familyCrypto, type Actor } from "./crypto";
import { displayName, familyMembers } from "./members";
import { decryptCommitment, decryptFileName } from "./records";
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
 * Totals are summed here: the amounts are encrypted, so the database can't add them up.
 */
export async function getDashboard(actor: Actor): Promise<Dashboard> {
  const userId = actor.userId;
  const ctx = await requireFamilyContext(userId);
  const crypto = familyCrypto(actor, ctx);
  const [family, members] = await Promise.all([
    db.family.findUniqueOrThrow({
      where: { id: ctx.familyId },
      select: { nameEnc: true, currency: true, language: true },
    }),
    familyMembers(ctx.familyId),
  ]);
  const year = await db.budgetYear.findFirst({
    where: { familyId: ctx.familyId },
    orderBy: { year: "desc" },
    select: { id: true, year: true, status: true },
  });

  const status = year?.status ?? null;
  const shared = status === "review" || status === "approved";
  const yearScope = { familyId: ctx.familyId, budgetYearId: year?.id ?? "" };

  const [commitments, amountRows, submissions, approvals, allocations, expenses, lastImport] = year
    ? await Promise.all([
        db.commitment.findMany({
          where: yearScope,
          select: { userId: true, status: true },
        }),
        // Before the review only the signed-in partner's amounts are read.
        db.commitment.findMany({
          where: shared ? yearScope : { ...yearScope, userId },
          select: { id: true, userId: true, regularMonthlyEnc: true, specialAnnualEnc: true },
        }),
        db.boardSubmission.findMany({ where: yearScope, select: { userId: true } }),
        db.approval.findMany({ where: yearScope, select: { userId: true } }),
        db.allocation.groupBy({
          by: ["ownerUserId"],
          // Only expenses still in play: removed or missing-from-import ones aren't "taken".
          where: { ...yearScope, mode: "single", expense: { state: "active" } },
          _count: true,
        }),
        db.expense.findMany({
          where: { ...yearScope, state: "active" },
          select: { id: true, bucket: true, amountEnc: true },
        }),
        db.importBatch.findFirst({
          where: yearScope,
          orderBy: { createdAt: "desc" },
          select: { id: true, fileNameEnc: true },
        }),
      ])
    : [[], [], [], [], [], [], null];

  const memberFor = (slot: Slot) => members.find((m) => m.slot === slot) ?? null;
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
    const amountRow = amountRows.find((c) => c.userId === memberId);
    const amounts = amountRow && (isMe || shared) ? decryptCommitment(crypto, amountRow) : null;
    return {
      slot,
      name: displayName(member.user),
      isMe,
      stage: partnerStage(status ?? "setup", factsFor(memberId)),
      amounts,
      takenCount: allocations.find((a) => a.ownerUserId === memberId)?._count ?? 0,
    };
  };

  const slotFacts = (slot: Slot) => {
    const member = memberFor(slot);
    return member ? factsFor(member.user.id) : null;
  };

  let regularMonthly = 0;
  let specialAnnual = 0;
  for (const e of expenses) {
    const amount = crypto.decInt("Expense", "amount", e.id, e.amountEnc);
    if (e.bucket === "regular") regularMonthly += amount;
    else specialAnnual += amount;
  }

  return {
    family: {
      name: crypto.dec("Family", "name", ctx.familyId, family.nameEnc),
      currency: family.currency,
      language: family.language,
    },
    year: year?.year ?? null,
    status,
    steps: buildSteps({
      status: status ?? "setup",
      expenseCount: expenses.length,
      partners: [slotFacts("A"), slotFacts("B")],
    }),
    partners: [partnerFor("A"), partnerFor("B")],
    expenses: {
      count: expenses.length,
      regularMonthly,
      specialAnnual,
      lastFileName: lastImport ? decryptFileName(crypto, lastImport) : null,
    },
  };
}
