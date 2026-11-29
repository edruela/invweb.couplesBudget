import "server-only";
import { newId } from "@/lib/ids";
import { PrismaAdapter } from "@auth/prisma-adapter";
import type { Adapter, AdapterSession, AdapterUser } from "next-auth/adapters";
import { normalizeEmail } from "@/domain/family";
import type { PrismaClient } from "@/generated/prisma/client";
import { identity } from "./crypto";

const USER_SELECT = {
  id: true,
  nameEnc: true,
  emailEnc: true,
  emailVerified: true,
  image: true,
} as const;

type UserRow = {
  id: string;
  nameEnc: string | null;
  emailEnc: string;
  emailVerified: Date | null;
  image: string | null;
};

async function toAdapterUser(row: UserRow): Promise<AdapterUser> {
  const user = (await identity()).user(row);
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerified,
    image: user.image,
  };
}

/**
 * The Auth.js Prisma adapter with encrypted identities (docs/encryption.md): names and emails
 * are stored encrypted with the app key, users are found by `emailHash`, and verification
 * tokens are stored under the email hash instead of the email.
 */
export function encryptedPrismaAdapter(db: PrismaClient): Adapter {
  const base = PrismaAdapter(db);

  return {
    ...base,

    async createUser(user) {
      const id = newId();
      const ids = await identity();
      const row = await db.user.create({
        data: {
          id,
          emailEnc: ids.encUserEmail(id, user.email),
          emailHash: ids.emailHash(user.email),
          nameEnc: user.name ? ids.encUserName(id, user.name) : null,
          emailVerified: user.emailVerified ?? null,
          image: user.image ?? null,
        },
        select: USER_SELECT,
      });
      return toAdapterUser(row);
    },

    async getUser(id) {
      const row = await db.user.findUnique({ where: { id }, select: USER_SELECT });
      return row ? toAdapterUser(row) : null;
    },

    async getUserByEmail(email) {
      const ids = await identity();
      const row = await db.user.findUnique({
        where: { emailHash: ids.emailHash(email) },
        select: USER_SELECT,
      });
      return row ? toAdapterUser(row) : null;
    },

    async getUserByAccount(providerAccountId) {
      const account = await db.account.findUnique({
        where: { provider_providerAccountId: providerAccountId },
        select: { user: { select: USER_SELECT } },
      });
      return account ? toAdapterUser(account.user) : null;
    },

    async updateUser({ id, name, email, emailVerified, image }) {
      const ids = await identity();
      const row = await db.user.update({
        where: { id },
        data: {
          ...(name !== undefined ? { nameEnc: name ? ids.encUserName(id, name) : null } : {}),
          ...(email !== undefined
            ? { emailEnc: ids.encUserEmail(id, email), emailHash: ids.emailHash(email) }
            : {}),
          ...(emailVerified !== undefined ? { emailVerified } : {}),
          ...(image !== undefined ? { image } : {}),
        },
        select: USER_SELECT,
      });
      return toAdapterUser(row);
    },

    async getSessionAndUser(sessionToken) {
      const found = await db.session.findUnique({
        where: { sessionToken },
        select: {
          sessionToken: true,
          userId: true,
          expires: true,
          user: { select: USER_SELECT },
        },
      });
      if (!found) return null;
      const { user, ...session } = found;
      return { session: session satisfies AdapterSession, user: await toAdapterUser(user) };
    },

    async deleteSession(sessionToken) {
      // A stale cookie can name a session that's already gone. Auth.js deletes it when someone
      // signs in by email, so a missing row must not fail the sign-in.
      await db.session.deleteMany({ where: { sessionToken } });
      return null;
    },

    async createVerificationToken({ identifier, token, expires }) {
      const ids = await identity();
      await db.verificationToken.create({
        data: { identifier: ids.emailHash(identifier), token, expires },
      });
      return { identifier: normalizeEmail(identifier), token, expires };
    },

    async useVerificationToken({ identifier, token }) {
      const ids = await identity();
      try {
        const used = await db.verificationToken.delete({
          where: { identifier_token: { identifier: ids.emailHash(identifier), token } },
        });
        return { identifier: normalizeEmail(identifier), token: used.token, expires: used.expires };
      } catch (error) {
        // Already used or never issued.
        if ((error as { code?: unknown } | null)?.code === "P2025") return null;
        throw error;
      }
    },
  };
}
