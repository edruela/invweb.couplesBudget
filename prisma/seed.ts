/**
 * Seeds the demo family: Daniel (owner, partner A) and Maria (partner B) Rivera, budget year 2027,
 * with the 25 expenses from fixtures/budget-import-template.csv. Safe to run more than once:
 * the demo family is recreated from scratch.
 */
import "dotenv/config";
import { readFile } from "node:fs/promises";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { totalsByBucket, validateImport } from "../src/domain/import";

const DEMO = {
  familyName: "Rivera family",
  currency: "USD",
  language: "en",
  year: 2027,
  fixture: new URL("../fixtures/budget-import-template.csv", import.meta.url),
  partners: [
    { email: "daniel@example.com", name: "Daniel Rivera", role: "owner", slot: "A" },
    { email: "maria@example.com", name: "Maria Rivera", role: "partner", slot: "B" },
  ] as const,
};

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

  try {
    const csv = await readFile(DEMO.fixture, "utf8");
    const result = validateImport(csv, { currency: DEMO.currency });
    if (result.fileProblems.length > 0 || result.skipped.length > 0) {
      throw new Error(`Fixture has problems: ${JSON.stringify(result, null, 2)}`);
    }

    await db.$transaction(async (tx) => {
      const users = await Promise.all(
        DEMO.partners.map((p) =>
          tx.user.upsert({
            where: { email: p.email },
            update: { name: p.name },
            create: { email: p.email, name: p.name, emailVerified: new Date() },
          }),
        ),
      );

      // Recreate the demo family (cascades to all its data).
      await tx.family.deleteMany({
        where: { memberships: { some: { userId: { in: users.map((u) => u.id) } } } },
      });

      const family = await tx.family.create({
        data: { name: DEMO.familyName, currency: DEMO.currency, language: DEMO.language },
      });
      await tx.membership.createMany({
        data: DEMO.partners.map((p, i) => ({
          familyId: family.id,
          userId: users[i]!.id,
          role: p.role,
          slot: p.slot,
        })),
      });

      const owner = users[0]!;
      const budgetYear = await tx.budgetYear.create({
        data: { familyId: family.id, year: DEMO.year, status: "planning" },
      });
      const batch = await tx.importBatch.create({
        data: {
          familyId: family.id,
          budgetYearId: budgetYear.id,
          fileName: "budget-import-template.csv",
          uploadedBy: owner.id,
          importedRows: result.rows.length,
          skippedRows: result.skipped.length,
        },
      });
      await tx.expense.createMany({
        data: result.rows.map((row) => ({
          familyId: family.id,
          budgetYearId: budgetYear.id,
          category: row.category,
          subcategory: row.subcategory,
          lineKey: row.key,
          bucket: row.bucket,
          amount: row.amount,
          previousAmount: row.previousAmount,
          source: "import" as const,
          createdBy: owner.id,
          importBatchId: batch.id,
        })),
      });
    });

    const totals = totalsByBucket(result.rows);
    console.info(
      `Seeded ${DEMO.familyName} ${DEMO.year}: ${result.rows.length} expenses ` +
        `(regular ${totals.regular / 100}/mo, special ${totals.special / 100}/yr). ` +
        `Sign in as ${DEMO.partners.map((p) => p.email).join(" or ")}.`,
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
