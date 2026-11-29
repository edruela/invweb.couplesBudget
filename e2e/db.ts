/**
 * Direct database access for end-to-end tests that need a state the UI can't reach yet
 * (for example, a family in the joint review before the planning board exists).
 * Connects like prisma/seed.ts does, and encrypts like the app (docs/encryption.md): users are
 * found by email hash, and a family's key is recovered with its family passphrase.
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import {
  familyCipher,
  identityCipher,
  loadAppKey,
  recoverFamilyKey,
  type FamilyCipher,
} from "../src/server/crypto/core";
import { createRegistry } from "../src/server/crypto/providers";
import { seedReviewCase, type CaseKey } from "../src/test/review-case";

/** The family passphrase the e2e helpers type when they create a family. */
export const E2E_FAMILY_PASSPHRASE = "correct horse battery staple";

export async function withDb<T>(run: (db: PrismaClient) => Promise<T>): Promise<T> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    return await run(db);
  } finally {
    await db.$disconnect();
  }
}

const providers = createRegistry();

/** The lookup hash of an email address (users and invites are found by it). */
export async function emailHashOf(db: PrismaClient, email: string): Promise<string> {
  return identityCipher(await loadAppKey(db, providers)).emailHash(email);
}

/** The membership of the user with this email. */
export async function membershipOf(db: PrismaClient, email: string) {
  return db.membership.findFirstOrThrow({
    where: { user: { emailHash: await emailHashOf(db, email) } },
  });
}

/** Encrypts and decrypts a family's values, with the key recovered from its passphrase. */
export async function familyCryptoOf(
  db: PrismaClient,
  familyId: string,
  passphrase = E2E_FAMILY_PASSPHRASE,
): Promise<FamilyCipher> {
  const familyKey = await recoverFamilyKey(db, providers, { familyId, passphrase });
  if (!familyKey) throw new Error("Wrong family passphrase for this family");
  return familyCipher(familyId, familyKey);
}

/**
 * Puts the couple's family (found through the partners' emails) into the joint review with the
 * review test case from src/test/review-case.ts.
 */
export async function putCoupleIntoReview(
  ownerEmail: string,
  partnerEmail: string,
  passphrase = E2E_FAMILY_PASSPHRASE,
): Promise<{ year: number; expenseIds: Record<CaseKey, string> }> {
  return withDb(async (db) => {
    const [owner, partner] = await Promise.all([
      membershipOf(db, ownerEmail),
      membershipOf(db, partnerEmail),
    ]);
    if (owner.familyId !== partner.familyId) throw new Error("not one family");
    const budgetYear = await db.budgetYear.findFirstOrThrow({
      where: { familyId: owner.familyId },
      orderBy: { year: "desc" },
    });
    const familyKey = await recoverFamilyKey(db, providers, {
      familyId: owner.familyId,
      passphrase,
    });
    if (!familyKey) throw new Error("Wrong family passphrase for this family");
    const expenseIds = await seedReviewCase(db, {
      familyId: owner.familyId,
      budgetYearId: budgetYear.id,
      owner: owner.userId,
      partner: partner.userId,
      familyKey,
    });
    return { year: budgetYear.year, expenseIds };
  });
}
