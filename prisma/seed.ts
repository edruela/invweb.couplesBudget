/**
 * Seeds the demo family: Daniel (owner, partner A) and Maria (partner B) Rivera, budget year 2027,
 * with the 25 expenses from fixtures/budget-import-template.csv. Safe to run more than once:
 * the demo family is recreated from scratch, with a new family key.
 *
 * Everything is encrypted like the app does it (docs/encryption.md): the family key is wrapped
 * for recovery with DEMO_FAMILY_PASSPHRASE. There are no passkeys: on first sign-in each demo user
 * creates one, then unlocks the family once with the passphrase.
 */
import "dotenv/config";
import { readFile } from "node:fs/promises";
import { PrismaPg } from "@prisma/adapter-pg";
import { checkPassphrase } from "../src/domain/passphrase";
import { totalsByBucket, validateImport } from "../src/domain/import";
import { PrismaClient } from "../src/generated/prisma/client";
import { newId } from "../src/lib/ids";
import {
  familyCipher,
  generateFamilyKey,
  identityCipher,
  loadAppKey,
  writeRecoveryWrap,
} from "../src/server/crypto/core";
import { createRegistry } from "../src/server/crypto/providers";
import { encryptFileName, encryptNewExpense } from "../src/server/records";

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
  const passphrase = process.env.DEMO_FAMILY_PASSPHRASE ?? "";
  const problem = checkPassphrase(passphrase);
  if (problem) {
    throw new Error(`Set DEMO_FAMILY_PASSPHRASE (12+ characters) in .env (problem: ${problem})`);
  }
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const providers = createRegistry();

  try {
    const csv = await readFile(DEMO.fixture, "utf8");
    const result = validateImport(csv, { currency: DEMO.currency });
    if (result.fileProblems.length > 0 || result.skipped.length > 0) {
      throw new Error(`Fixture has problems: ${JSON.stringify(result, null, 2)}`);
    }

    const ids = identityCipher(await loadAppKey(db, providers));
    const familyId = newId();
    const familyKey = generateFamilyKey();
    const crypto = familyCipher(familyId, familyKey);

    await db.$transaction(
      async (tx) => {
        const users: { id: string }[] = [];
        for (const p of DEMO.partners) {
          const existing = await tx.user.findUnique({
            where: { emailHash: ids.emailHash(p.email) },
            select: { id: true },
          });
          const id = existing?.id ?? newId();
          const data = {
            emailEnc: ids.encUserEmail(id, p.email),
            emailHash: ids.emailHash(p.email),
            nameEnc: ids.encUserName(id, p.name),
          };
          users.push(
            await tx.user.upsert({
              where: { id },
              update: data,
              create: { id, ...data, emailVerified: new Date() },
            }),
          );
        }

        // Recreate the demo family (cascades to all its data, key wraps included).
        await tx.family.deleteMany({
          where: { memberships: { some: { userId: { in: users.map((u) => u.id) } } } },
        });

        await tx.family.create({
          data: {
            id: familyId,
            nameEnc: crypto.enc("Family", "name", familyId, DEMO.familyName),
            currency: DEMO.currency,
            language: DEMO.language,
          },
        });
        await writeRecoveryWrap(tx, providers, { familyId, familyKey, passphrase });
        await tx.membership.createMany({
          data: DEMO.partners.map((p, i) => ({
            familyId,
            userId: users[i]!.id,
            role: p.role,
            slot: p.slot,
          })),
        });

        const owner = users[0]!;
        const budgetYear = await tx.budgetYear.create({
          data: { familyId, year: DEMO.year, status: "planning" },
        });
        const batchId = newId();
        await tx.importBatch.create({
          data: {
            id: batchId,
            familyId,
            budgetYearId: budgetYear.id,
            fileNameEnc: encryptFileName(crypto, batchId, "budget-import-template.csv"),
            uploadedBy: owner.id,
            importedRows: result.rows.length,
            skippedRows: result.skipped.length,
          },
        });
        await tx.expense.createMany({
          data: result.rows.map((row) => {
            const id = newId();
            return {
              id,
              familyId,
              budgetYearId: budgetYear.id,
              ...encryptNewExpense(crypto, id, row),
              bucket: row.bucket,
              source: "import" as const,
              createdBy: owner.id,
              importBatchId: batchId,
            };
          }),
        });
      },
      // Argon2id takes a moment.
      { timeout: 30_000 },
    );

    const totals = totalsByBucket(result.rows);
    console.info(
      `Seeded ${DEMO.familyName} ${DEMO.year}: ${result.rows.length} expenses ` +
        `(regular ${totals.regular / 100}/mo, special ${totals.special / 100}/yr). ` +
        `Sign in as ${DEMO.partners.map((p) => p.email).join(" or ")}, create a passkey, ` +
        `then unlock with the family passphrase from DEMO_FAMILY_PASSPHRASE.`,
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
