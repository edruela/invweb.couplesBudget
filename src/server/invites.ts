import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { newId } from "@/lib/ids";
import { z } from "zod";
import { canAcceptInvite, canInvite, inviteExpiry } from "@/domain/family";
import { MAX_PASSPHRASE_LENGTH } from "@/domain/passphrase";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { familyCrypto, identity, unlockForInvite, type Actor, type FamilyKey } from "./crypto";
import { ServiceError } from "./errors";
import { findFamilyContext, requireFamilyContext } from "./tenant";

const inviteSchema = z.object({ email: z.email().trim().toLowerCase() });
const acceptSchema = z.object({
  token: z.string().min(20).max(200),
  yourName: z.string().trim().min(1).max(80),
  passphrase: z
    .string()
    .min(1)
    .max(MAX_PASSPHRASE_LENGTH * 4),
});

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Creates the family's one open invite (replacing any earlier one) and returns the raw token. */
export async function createInvite(actor: Actor, raw: unknown) {
  const ctx = await requireFamilyContext(actor.userId);
  const crypto = familyCrypto(actor, ctx);
  const parsed = inviteSchema.safeParse(raw);
  if (!parsed.success) throw new ServiceError("invalid_input");
  const { email } = parsed.data;
  const ids = await identity();

  const [meRow, memberCount, family] = await Promise.all([
    db.user.findUniqueOrThrow({
      where: { id: actor.userId },
      select: { id: true, emailEnc: true, nameEnc: true },
    }),
    db.membership.count({ where: { familyId: ctx.familyId } }),
    db.family.findUniqueOrThrow({ where: { id: ctx.familyId }, select: { nameEnc: true } }),
  ]);
  const me = ids.user(meRow);
  const rule = canInvite({
    role: ctx.role,
    memberCount,
    inviterEmail: me.email,
    inviteeEmail: email,
  });
  if (!rule.ok) throw new ServiceError(rule.error);

  const token = randomBytes(32).toString("base64url");
  const inviteId = newId();
  await db.$transaction([
    db.invite.deleteMany({ where: { familyId: ctx.familyId, acceptedAt: null } }),
    db.invite.create({
      data: {
        id: inviteId,
        familyId: ctx.familyId,
        emailEnc: ids.encInviteEmail(ctx.familyId, inviteId, email),
        emailHash: ids.emailHash(email),
        tokenHash: hashToken(token),
        invitedById: actor.userId,
        expiresAt: inviteExpiry(new Date()),
      },
    }),
  ]);
  return {
    token,
    email,
    familyName: crypto.dec("Family", "name", ctx.familyId, family.nameEnc),
    inviterName: me.name ?? me.email,
  };
}

export async function revokeInvite(actor: Actor) {
  const ctx = await requireFamilyContext(actor.userId);
  familyCrypto(actor, ctx); // Only an unlocked session manages invites.
  if (ctx.role !== "owner") throw new ServiceError("not_owner");
  await db.invite.deleteMany({ where: { familyId: ctx.familyId, acceptedAt: null } });
}

/**
 * What the holder of an invite link may see: who invited them and for which email. Nothing else
 * about the family is exposed through the token. The family name is encrypted with the family
 * key, which the invitee only gets by entering the family passphrase, so it is always null here.
 */
export async function getInvitePreview(token: string, userId: string | null) {
  const invite = await db.invite.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      emailEnc: true,
      expiresAt: true,
      acceptedAt: true,
      familyId: true,
      family: { select: { _count: { select: { memberships: true } } } },
    },
  });
  if (!invite) return { status: "invite_not_found" as const };
  const ids = await identity();
  const invitedEmail = ids.decInviteEmail(invite.familyId, invite.id, invite.emailEnc);

  const inviter = await db.membership.findFirst({
    where: { familyId: invite.familyId, role: "owner" },
    select: { user: { select: { id: true, nameEnc: true, emailEnc: true } } },
  });
  const inviterUser = inviter ? ids.user(inviter.user) : null;
  const userRow = userId
    ? await db.user.findUnique({
        where: { id: userId },
        select: { id: true, emailEnc: true, nameEnc: true },
      })
    : null;
  const user = userRow ? ids.user(userRow) : null;
  const snapshot = {
    email: invitedEmail,
    expiresAt: invite.expiresAt,
    acceptedAt: invite.acceptedAt,
  };

  const rule = user
    ? canAcceptInvite({
        invite: snapshot,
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
    familyName: null,
    inviterName: inviterUser?.name ?? inviterUser?.email ?? "",
    invitedEmail,
    userName: user?.name ?? "",
  };
}

async function inviteRule(actor: Actor, tokenHash: string) {
  const ids = await identity();
  const invite = await db.invite.findUnique({ where: { tokenHash } });
  const [userRow, existing, memberCount] = await Promise.all([
    db.user.findUniqueOrThrow({
      where: { id: actor.userId },
      select: { id: true, emailEnc: true, nameEnc: true },
    }),
    db.membership.findUnique({ where: { userId: actor.userId } }),
    invite ? db.membership.count({ where: { familyId: invite.familyId } }) : 0,
  ]);
  const rule = canAcceptInvite({
    invite: invite
      ? {
          email: ids.decInviteEmail(invite.familyId, invite.id, invite.emailEnc),
          expiresAt: invite.expiresAt,
          acceptedAt: invite.acceptedAt,
        }
      : null,
    now: new Date(),
    userEmail: ids.user(userRow).email,
    userHasFamily: existing !== null,
    memberCount,
  });
  if (!rule.ok || !invite) throw new ServiceError(rule.ok ? "invite_not_found" : rule.error);
  return { invite, userEmail: ids.user(userRow).email };
}

/**
 * Joins the family of an invite. The family passphrase is checked first (attempts limited per
 * invite); only then is the partner added. Returns the family key so the caller can add the
 * partner's passkey wrap and unlock the session.
 */
export async function acceptInvite(
  actor: Actor,
  raw: unknown,
): Promise<{ familyId: string; familyKey: FamilyKey }> {
  const parsed = acceptSchema.safeParse(raw);
  if (!parsed.success) throw new ServiceError("invalid_input");
  const { token, yourName, passphrase } = parsed.data;
  const userId = actor.userId;
  const tokenHash = hashToken(token);

  // The passphrase is checked only for someone allowed to accept this invite.
  const { invite, userEmail } = await inviteRule(actor, tokenHash);
  const familyKey = await unlockForInvite({
    inviteId: invite.id,
    familyId: invite.familyId,
    passphrase,
  });
  const ids = await identity();

  try {
    await db.$transaction(async (tx) => {
      // Checked again inside the transaction: the invite may have been used meanwhile.
      const [current, existing, memberCount] = [
        await tx.invite.findUnique({ where: { tokenHash } }),
        await tx.membership.findUnique({ where: { userId } }),
        await tx.membership.count({ where: { familyId: invite.familyId } }),
      ];
      const rule = canAcceptInvite({
        invite: current
          ? {
              email: ids.decInviteEmail(current.familyId, current.id, current.emailEnc),
              expiresAt: current.expiresAt,
              acceptedAt: current.acceptedAt,
            }
          : null,
        now: new Date(),
        userEmail,
        userHasFamily: existing !== null,
        memberCount,
      });
      if (!rule.ok || !current) throw new ServiceError(rule.ok ? "invite_not_found" : rule.error);

      // Only accept an invite that is still open; a concurrent acceptance makes this a no-op.
      const claimed = await tx.invite.updateMany({
        where: { id: current.id, acceptedAt: null },
        data: { acceptedAt: new Date(), acceptedBy: userId },
      });
      if (claimed.count !== 1) throw new ServiceError("invite_used");

      await tx.membership.create({
        data: { familyId: current.familyId, userId, role: "partner", slot: "B" },
      });
      await tx.user.update({
        where: { id: userId },
        data: { nameEnc: ids.encUserName(userId, yourName) },
      });
    });
  } catch (error) {
    // Unique (familyId, slot) or (userId): someone else took slot B, or the user joined elsewhere.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ServiceError("family_full");
    }
    throw error;
  }
  return { familyId: invite.familyId, familyKey };
}
