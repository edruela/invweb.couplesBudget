import "server-only";
import { z } from "zod";
import { canCreateFamily, SUPPORTED_CURRENCIES } from "@/domain/family";
import { SUPPORTED_LOCALES } from "@/i18n/config";
import { db } from "@/lib/db";
import { ServiceError } from "./errors";
import { findFamilyContext, requireFamilyContext } from "./tenant";

const name = z.string().trim().min(1).max(80);

export const createFamilySchema = z.object({
  familyName: name,
  yourName: name,
  currency: z.enum(SUPPORTED_CURRENCIES),
  year: z.coerce.number().int().min(2000).max(2100),
});

export const familySettingsSchema = z.object({
  name,
  currency: z.enum(SUPPORTED_CURRENCIES),
  language: z.enum(SUPPORTED_LOCALES),
});

function parse<T>(schema: z.ZodType<T>, raw: unknown): T {
  const result = schema.safeParse(raw);
  if (!result.success) throw new ServiceError("invalid_input");
  return result.data;
}

export async function createFamily(userId: string, raw: unknown) {
  const input = parse(createFamilySchema, raw);
  const rule = canCreateFamily({ userHasFamily: (await findFamilyContext(userId)) !== null });
  if (!rule.ok) throw new ServiceError(rule.error);

  return db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { name: input.yourName } });
    const family = await tx.family.create({
      data: { name: input.familyName, currency: input.currency, language: "en" },
    });
    // Membership.userId is unique, so a concurrent second create fails here.
    await tx.membership.create({
      data: { familyId: family.id, userId, role: "owner", slot: "A" },
    });
    await tx.budgetYear.create({ data: { familyId: family.id, year: input.year } });
    return { familyId: family.id };
  });
}

export async function getFamilySettings(userId: string) {
  const ctx = await requireFamilyContext(userId);
  const family = await db.family.findUniqueOrThrow({
    where: { id: ctx.familyId },
    select: {
      name: true,
      currency: true,
      language: true,
      memberships: {
        orderBy: { slot: "asc" },
        select: { role: true, slot: true, user: { select: { id: true, name: true, email: true } } },
      },
      invites: {
        where: { acceptedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { email: true, expiresAt: true },
      },
    },
  });

  return {
    name: family.name,
    currency: family.currency,
    language: family.language,
    myRole: ctx.role,
    members: family.memberships.map((m) => ({
      name: m.user.name ?? m.user.email,
      email: m.user.email,
      role: m.role,
      slot: m.slot,
      isMe: m.user.id === userId,
    })),
    openInvite: family.invites[0] ?? null,
  };
}

export async function updateFamilySettings(userId: string, raw: unknown) {
  const ctx = await requireFamilyContext(userId);
  const input = parse(familySettingsSchema, raw);
  await db.family.update({ where: { id: ctx.familyId }, data: input });
}

/** Header data for the app shell. */
export async function getShellInfo(userId: string) {
  const ctx = await findFamilyContext(userId);
  if (!ctx) return null;
  const family = await db.family.findUniqueOrThrow({
    where: { id: ctx.familyId },
    select: {
      name: true,
      language: true,
      budgetYears: { orderBy: { year: "desc" }, take: 1, select: { year: true } },
    },
  });
  return { familyName: family.name, year: family.budgetYears[0]?.year ?? null };
}

export async function getFamilyLanguage(userId: string): Promise<string | null> {
  const ctx = await findFamilyContext(userId);
  if (!ctx) return null;
  const family = await db.family.findUnique({
    where: { id: ctx.familyId },
    select: { language: true },
  });
  return family?.language ?? null;
}
