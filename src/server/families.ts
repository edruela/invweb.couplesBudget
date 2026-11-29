import "server-only";
import { newId } from "@/lib/ids";
import { z } from "zod";
import { canCreateFamily, SUPPORTED_CURRENCIES } from "@/domain/family";
import { checkPassphrase, MAX_PASSPHRASE_LENGTH } from "@/domain/passphrase";
import { SUPPORTED_LOCALES } from "@/i18n/config";
import { db } from "@/lib/db";
import {
  familyCrypto,
  generateFamilyKey,
  identity,
  writeRecoveryWrap,
  type Actor,
  type FamilyKey,
} from "./crypto";
import { ServiceError } from "./errors";
import { findFamilyContext, requireFamilyContext } from "./tenant";

const name = z.string().trim().min(1).max(80);

export const createFamilySchema = z.object({
  familyName: name,
  yourName: name,
  currency: z.enum(SUPPORTED_CURRENCIES),
  year: z.coerce.number().int().min(2000).max(2100),
  // Not trimmed: the passphrase is used exactly as typed.
  passphrase: z.string().max(MAX_PASSPHRASE_LENGTH * 4),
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

/**
 * Creates a family with the signed-in user as owner (partner A). Generates the family key,
 * writes its recovery wrap (family passphrase) and encrypts the family name. Returns the key so
 * the caller can add the creator's passkey wrap and unlock the session; it is never stored in
 * plain text.
 */
export async function createFamily(
  actor: Actor,
  raw: unknown,
): Promise<{ familyId: string; familyKey: FamilyKey }> {
  const input = parse(createFamilySchema, raw);
  const problem = checkPassphrase(input.passphrase);
  if (problem) throw new ServiceError("passphrase_too_weak", { passphrase: problem });
  const userId = actor.userId;
  const rule = canCreateFamily({ userHasFamily: (await findFamilyContext(userId)) !== null });
  if (!rule.ok) throw new ServiceError(rule.error);

  const familyId = newId();
  const familyKey = generateFamilyKey();
  const crypto = familyCrypto({ userId, familyKey }, { familyId });
  const ids = await identity();

  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { nameEnc: ids.encUserName(userId, input.yourName) },
    });
    await tx.family.create({
      data: {
        id: familyId,
        nameEnc: crypto.enc("Family", "name", familyId, input.familyName),
        currency: input.currency,
        language: "en",
      },
    });
    // Membership.userId is unique, so a concurrent second create fails here.
    await tx.membership.create({ data: { familyId, userId, role: "owner", slot: "A" } });
    await tx.budgetYear.create({ data: { familyId, year: input.year } });
    await writeRecoveryWrap(tx, { familyId, familyKey, passphrase: input.passphrase });
  });
  return { familyId, familyKey };
}

export async function getFamilySettings(actor: Actor) {
  const ctx = await requireFamilyContext(actor.userId);
  const crypto = familyCrypto(actor, ctx);
  const ids = await identity();
  const family = await db.family.findUniqueOrThrow({
    where: { id: ctx.familyId },
    select: {
      nameEnc: true,
      currency: true,
      language: true,
      memberships: {
        orderBy: { slot: "asc" },
        select: {
          role: true,
          slot: true,
          user: { select: { id: true, nameEnc: true, emailEnc: true } },
        },
      },
      invites: {
        where: { acceptedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { id: true, emailEnc: true, expiresAt: true },
      },
    },
  });
  const invite = family.invites[0];

  return {
    name: crypto.dec("Family", "name", ctx.familyId, family.nameEnc),
    currency: family.currency,
    language: family.language,
    myRole: ctx.role,
    members: family.memberships.map((m) => {
      const user = ids.user(m.user);
      return {
        name: user.name ?? user.email,
        email: user.email,
        role: m.role,
        slot: m.slot,
        isMe: user.id === actor.userId,
      };
    }),
    openInvite: invite
      ? {
          email: ids.decInviteEmail(ctx.familyId, invite.id, invite.emailEnc),
          expiresAt: invite.expiresAt,
        }
      : null,
  };
}

export async function updateFamilySettings(actor: Actor, raw: unknown) {
  const ctx = await requireFamilyContext(actor.userId);
  const crypto = familyCrypto(actor, ctx);
  const input = parse(familySettingsSchema, raw);
  await db.family.update({
    where: { id: ctx.familyId },
    data: {
      nameEnc: crypto.enc("Family", "name", ctx.familyId, input.name),
      currency: input.currency,
      language: input.language,
    },
  });
}

/** Header data for the app shell. */
export async function getShellInfo(actor: Actor) {
  const ctx = await findFamilyContext(actor.userId);
  if (!ctx) return null;
  const crypto = familyCrypto(actor, ctx);
  const family = await db.family.findUniqueOrThrow({
    where: { id: ctx.familyId },
    select: {
      nameEnc: true,
      budgetYears: { orderBy: { year: "desc" }, take: 1, select: { year: true } },
    },
  });
  return {
    familyName: crypto.dec("Family", "name", ctx.familyId, family.nameEnc),
    year: family.budgetYears[0]?.year ?? null,
  };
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
