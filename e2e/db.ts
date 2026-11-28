/**
 * Direct database access for end-to-end tests that need a state the UI can't reach yet
 * (for example, a family in the joint review before the planning board exists).
 * Connects like prisma/seed.ts does.
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { seedReviewCase, type CaseKey } from "../src/test/review-case";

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

/**
 * Puts the couple's family (found through the partners' emails) into the joint review with the
 * review test case from src/test/review-case.ts.
 */
export async function putCoupleIntoReview(
  ownerEmail: string,
  partnerEmail: string,
): Promise<{ year: number; expenseIds: Record<CaseKey, string> }> {
  return withDb(async (db) => {
    const memberOf = (email: string) =>
      db.membership.findFirstOrThrow({ where: { user: { email } } });
    const [owner, partner] = await Promise.all([memberOf(ownerEmail), memberOf(partnerEmail)]);
    if (owner.familyId !== partner.familyId) throw new Error("not one family");
    const budgetYear = await db.budgetYear.findFirstOrThrow({
      where: { familyId: owner.familyId },
      orderBy: { year: "desc" },
    });
    const expenseIds = await seedReviewCase(db, {
      familyId: owner.familyId,
      budgetYearId: budgetYear.id,
      owner: owner.userId,
      partner: partner.userId,
    });
    return { year: budgetYear.year, expenseIds };
  });
}
