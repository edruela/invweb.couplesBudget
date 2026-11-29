import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { canAcceptInvite, canInvite, inviteExpiry, normalizeEmail } from "@/domain/family";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { ServiceError } from "./errors";
import { findFamilyContext, requireFamilyContext } from "./tenant";

const inviteSchema = z.object({ email: z.email().trim().toLowerCase() });
const acceptSchema = z.object({
  token: z.string().min(20).max(200),
  yourName: z.string().trim().min(1).max(80),
});

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Creates the family's one open invite (replacing any earlier one) and returns the raw token. */
export async function createInvite(userId: string, raw: unknown) {
  const ctx = await requireFamilyContext(userId);
  const parsed = inviteSchema.safeParse(raw);
  if (!parsed.success) throw new ServiceError("invalid_input");
  const { email } = parsed.data;

  const [me, memberCount, family] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, name: true } }),
    db.membership.count({ where: { familyId: ctx.familyId } }),
    db.family.findUniqueOrThrow({ where: { id: ctx.familyId }, select: { name: true } }),
  ]);
  const rule = canInvite({
    role: ctx.role,
    memberCount,
    inviterEmail: me.email,
    inviteeEmail: email,
  });
  if (!rule.ok) throw new ServiceError(rule.error);

  const token = randomBytes(32).toString("base64url");
  await db.$transaction([
    db.invite.deleteMany({ where: { familyId: ctx.familyId, acceptedAt: null } }),
    db.invite.create({
      data: {
        familyId: ctx.familyId,
        email,
        tokenHash: hashToken(token),
        invitedById: userId,
        expiresAt: inviteExpiry(new Date()),
      },
    }),
  ]);
  return { token, email, familyName: family.name, inviterName: me.name ?? me.email };
}

export async function revokeInvite(userId: string) {
  const ctx = await requireFamilyContext(userId);
  if (ctx.role !== "owner") throw new ServiceError("not_owner");
  await db.invite.deleteMany({ where: { familyId: ctx.familyId, acceptedAt: null } });
}

/**
 * What the holder of an invite link may see: the family name and who invited them. Nothing
 * else about the family is exposed through the token.
 */
export async function getInvitePreview(token: string, userId: string | null) {
  const invite = await db.invite.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      email: true,
      expiresAt: true,
      acceptedAt: true,
      familyId: true,
      family: { select: { name: true, _count: { select: { memberships: true } } } },
    },
  });
  if (!invite) return { status: "invite_not_found" as const };

  const inviter = await db.membership.findFirst({
    where: { familyId: invite.familyId, role: "owner" },
    select: { user: { select: { name: true, email: true } } },
  });
  const user = userId
    ? await db.user.findUnique({ where: { id: userId }, select: { email: true, name: true } })
    : null;

  const rule = user
    ? canAcceptInvite({
        invite,
        now: new Date(),
        userEmail: user.email,
        userHasFamily: (await findFamilyContext(userId!)) !== null,
        memberCount: invite.family._count.memberships,
      })
    : invite.acceptedAt
      ? ({ ok: false, error: "invite_used" } as const)
      : invite.expiresAt <= new Date()
        ? ({ ok: false, error: "invite_expired" } as const)
        : ({ ok: true } as const);

  return {
    status: rule.ok ? ("ok" as const) : rule.error,
    familyName: invite.family.name,
    inviterName: inviter?.user.name ?? inviter?.user.email ?? "",
    invitedEmail: invite.email,
    userName: user?.name ?? "",
  };
}

export async function acceptInvite(userId: string, raw: unknown) {
  const parsed = acceptSchema.safeParse(raw);
  if (!parsed.success) throw new ServiceError("invalid_input");
  const { token, yourName } = parsed.data;

  try {
    return await db.$transaction(async (tx) => {
      const invite = await tx.invite.findUnique({ where: { tokenHash: hashToken(token) } });
      const [user, existing, memberCount] = await Promise.all([
        tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } }),
        tx.membership.findUnique({ where: { userId } }),
        invite ? tx.membership.count({ where: { familyId: invite.familyId } }) : 0,
      ]);
      const rule = canAcceptInvite({
        invite,
        now: new Date(),
        userEmail: normalizeEmail(user.email),
        userHasFamily: existing !== null,
        memberCount,
      });
      if (!rule.ok || !invite) throw new ServiceError(rule.ok ? "invite_not_found" : rule.error);

      // Only accept an invite that is still open; a concurrent acceptance makes this a no-op.
      const claimed = await tx.invite.updateMany({
        where: { id: invite.id, acceptedAt: null },
        data: { acceptedAt: new Date(), acceptedBy: userId },
      });
      if (claimed.count !== 1) throw new ServiceError("invite_used");

      await tx.membership.create({
        data: { familyId: invite.familyId, userId, role: "partner", slot: "B" },
      });
      await tx.user.update({ where: { id: userId }, data: { name: yourName } });
      return { familyId: invite.familyId };
    });
  } catch (error) {
    // Unique (familyId, slot) or (userId): someone else took slot B, or the user joined elsewhere.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ServiceError("family_full");
    }
    throw error;
  }
}
