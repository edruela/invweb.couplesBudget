import "server-only";
import { newId } from "@/lib/ids";
import { z } from "zod";
import { canEditCommitment, parseCommitment } from "@/domain/commitment";
import { db } from "@/lib/db";
import { familyCrypto, identity, type Actor } from "./crypto";
import { ServiceError } from "./errors";
import { decryptCommitment as commitmentAmounts, encryptCommitment } from "./records";
import { currentBudgetYear, requireFamilyContext } from "./tenant";

const saveInput = z.object({
  regularMonthly: z.string().max(40),
  specialAnnual: z.string().max(40),
  intent: z.enum(["draft", "submit"]),
});

/**
 * The signed-in partner's own commitment. Privacy: the other partner's commitment is only ever
 * read for its status, never its amounts.
 */
export async function getCommitmentPage(actor: Actor) {
  const userId = actor.userId;
  const ctx = await requireFamilyContext(userId);
  const crypto = familyCrypto(actor, ctx);
  const year = await currentBudgetYear(ctx);
  if (!year) throw new ServiceError("no_budget_year");

  const [family, mine, partner] = await Promise.all([
    db.family.findUniqueOrThrow({
      where: { id: ctx.familyId },
      select: { currency: true, language: true },
    }),
    db.commitment.findUnique({
      where: { budgetYearId_userId: { budgetYearId: year.id, userId } },
      select: { id: true, regularMonthlyEnc: true, specialAnnualEnc: true, status: true },
    }),
    db.membership.findFirst({
      where: { familyId: ctx.familyId, userId: { not: userId } },
      select: { user: { select: { id: true, nameEnc: true, emailEnc: true } } },
    }),
  ]);
  const partnerCommitment = partner
    ? await db.commitment.findUnique({
        where: { budgetYearId_userId: { budgetYearId: year.id, userId: partner.user.id } },
        select: { status: true },
      })
    : null;
  const partnerUser = partner ? (await identity()).user(partner.user) : null;

  const rule = canEditCommitment({ yearStatus: year.status, status: mine?.status ?? null });
  return {
    year: year.year,
    yearStatus: year.status,
    currency: family.currency,
    language: family.language,
    mine: mine ? { ...commitmentAmounts(crypto, mine), status: mine.status } : null,
    partner: partnerUser
      ? {
          name: partnerUser.name ?? partnerUser.email,
          status: partnerCommitment?.status ?? ("none" as const),
        }
      : null,
    editable: rule.ok,
    lockReason: rule.ok ? null : rule.error,
  };
}

export async function saveCommitment(actor: Actor, raw: unknown) {
  const userId = actor.userId;
  const ctx = await requireFamilyContext(userId);
  const crypto = familyCrypto(actor, ctx);
  const parsedInput = saveInput.safeParse(raw);
  if (!parsedInput.success) throw new ServiceError("invalid_input");
  const { intent, ...amountsText } = parsedInput.data;

  const family = await db.family.findUniqueOrThrow({
    where: { id: ctx.familyId },
    select: { currency: true },
  });
  const parsed = parseCommitment(amountsText, {
    currency: family.currency,
    submit: intent === "submit",
  });
  if (!parsed.ok) {
    throw new ServiceError(
      "invalid_input",
      parsed.bothZero ? { form: "both_zero" } : (parsed.fields as Record<string, string>),
    );
  }
  const status = intent === "submit" ? ("submitted" as const) : ("draft" as const);

  return db.$transaction(async (tx) => {
    const year = await currentBudgetYear(ctx);
    if (!year) throw new ServiceError("no_budget_year");
    await tx.$queryRaw`SELECT id FROM "BudgetYear" WHERE id = ${year.id} FOR UPDATE`;
    const locked = await tx.budgetYear.findUniqueOrThrow({ where: { id: year.id } });

    const existing = await tx.commitment.findUnique({
      where: { budgetYearId_userId: { budgetYearId: year.id, userId } },
      select: { id: true, status: true },
    });
    const rule = canEditCommitment({ yearStatus: locked.status, status: existing?.status ?? null });
    if (!rule.ok) throw new ServiceError(rule.error);

    if (existing) {
      await tx.commitment.update({
        where: { id: existing.id },
        data: { ...encryptCommitment(crypto, existing.id, parsed.amounts), status },
      });
    } else {
      const id = newId();
      await tx.commitment.create({
        data: {
          id,
          familyId: ctx.familyId,
          budgetYearId: year.id,
          userId,
          ...encryptCommitment(crypto, id, parsed.amounts),
          status,
        },
      });
    }
    return { status };
  });
}
