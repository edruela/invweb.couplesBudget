/**
 * The joint-review test case shared by the unit, database and end-to-end tests.
 * Amounts are in minor units (cents). Regular amounts are per month, special per year.
 *
 * Commitments
 *   Daniel (A): regular $3,000.00/mo, special $5,000.00/yr
 *   Maria  (B): regular   $800.00/mo, special $4,000.00/yr
 *
 * Expenses (who covers in brackets)
 *   Regular
 *     Housing › Rent              $1,800.00  [Daniel]
 *     Utilities › Electricity       $150.00  [Maria]
 *     Food › Groceries              $900.00  [split 50/50 → 450.00 / 450.00]
 *     Transport › Fuel              $200.00  [Maria]
 *     Leisure › Dining out          $120.00  [nobody]
 *     Utilities › Internet           $99.99  [split 30/70 → A round(29.997) = 30.00, B 69.99]
 *     Kids › Swimming                $45.00  [Daniel, but missing from the import: doesn't count]
 *     Subscriptions › Magazine       $15.00  [removed: doesn't count]
 *   Special
 *     Home › Repairs              $3,000.00  [Daniel]
 *     Travel › Summer holiday     $4,500.00  [Maria]
 *     Gifts › Holidays            $1,001.01  [split 50/50 → A round(500.505) = 500.51, B 500.50]
 *     Car › Maintenance             $700.00  [nobody]
 *     Home › Kitchen renovation   $6,000.00  [Daniel, added by hand]
 *     Hobbies › Boat              $2,000.00  [nobody, missing from the import: doesn't count]
 *
 * See review.test.ts for the expected totals, worked out by hand.
 */
// Relative imports: the end-to-end tests load this file outside Next.js.
import type { Slot } from "../domain/family";
import type { Bucket } from "../domain/import";
import type { Cover, ExpenseState } from "../domain/review";
import type { PrismaClient } from "../generated/prisma/client";
import { newId } from "../lib/ids";
import { familyCipher } from "../server/crypto/core";
import { encryptCommitment, encryptNewExpense, encryptSplit } from "../server/records";

export type CaseKey =
  | "rent"
  | "electricity"
  | "groceries"
  | "fuel"
  | "dining"
  | "internet"
  | "swimming"
  | "magazine"
  | "repairs"
  | "holiday"
  | "gifts"
  | "carMaintenance"
  | "kitchen"
  | "boat";

export interface CaseExpense {
  key: CaseKey;
  category: string;
  subcategory: string;
  bucket: Bucket;
  amount: number;
  state: ExpenseState;
  cover: Cover;
  source: "import" | "manual";
}

export const CASE_COMMITMENTS: Record<Slot, { regularMonthly: number; specialAnnual: number }> = {
  A: { regularMonthly: 300000, specialAnnual: 500000 },
  B: { regularMonthly: 80000, specialAnnual: 400000 },
};

const A: Cover = { kind: "single", slot: "A" };
const B: Cover = { kind: "single", slot: "B" };
const NONE: Cover = { kind: "none" };
const split = (percentA: number): Cover => ({ kind: "split", percentA });

const e = (
  key: CaseKey,
  category: string,
  subcategory: string,
  bucket: Bucket,
  amount: number,
  cover: Cover,
  extra: Partial<Pick<CaseExpense, "state" | "source">> = {},
): CaseExpense => ({
  key,
  category,
  subcategory,
  bucket,
  amount,
  cover,
  state: extra.state ?? "active",
  source: extra.source ?? "import",
});

export const CASE_EXPENSES: CaseExpense[] = [
  e("rent", "Housing", "Rent", "regular", 180000, A),
  e("electricity", "Utilities", "Electricity", "regular", 15000, B),
  e("groceries", "Food", "Groceries", "regular", 90000, split(50)),
  e("fuel", "Transport", "Fuel", "regular", 20000, B),
  e("dining", "Leisure", "Dining out", "regular", 12000, NONE),
  e("internet", "Utilities", "Internet", "regular", 9999, split(30)),
  e("swimming", "Kids", "Swimming", "regular", 4500, A, { state: "missing_from_import" }),
  e("magazine", "Subscriptions", "Magazine", "regular", 1500, NONE, { state: "removed" }),
  e("repairs", "Home", "Repairs", "special", 300000, A),
  e("holiday", "Travel", "Summer holiday", "special", 450000, B),
  e("gifts", "Gifts", "Holidays", "special", 100101, split(50)),
  e("carMaintenance", "Car", "Maintenance", "special", 70000, NONE),
  e("kitchen", "Home", "Kitchen renovation", "special", 600000, A, { source: "manual" }),
  e("boat", "Hobbies", "Boat", "special", 200000, NONE, { state: "missing_from_import" }),
];

/**
 * Writes the test case into a family whose two partners have joined, and moves the year into
 * the joint review as if both partners had submitted their commitments and boards. Values are
 * encrypted with the family key, like the app does. Returns the expense ids by key.
 */
export async function seedReviewCase(
  db: PrismaClient,
  ids: {
    familyId: string;
    budgetYearId: string;
    owner: string;
    partner: string;
    familyKey: Uint8Array;
  },
): Promise<Record<CaseKey, string>> {
  const { familyId, budgetYearId } = ids;
  const crypto = familyCipher(familyId, ids.familyKey);
  const userOf = (slot: Slot) => (slot === "A" ? ids.owner : ids.partner);
  const scope = { familyId, budgetYearId };

  return db.$transaction(async (tx) => {
    for (const slot of ["A", "B"] as const) {
      const where = { budgetYearId_userId: { budgetYearId, userId: userOf(slot) } };
      const existing = await tx.commitment.findUnique({ where, select: { id: true } });
      const id = existing?.id ?? newId();
      const amounts = encryptCommitment(crypto, id, CASE_COMMITMENTS[slot]);
      await tx.commitment.upsert({
        where,
        create: { id, ...scope, userId: userOf(slot), ...amounts, status: "submitted" },
        update: { ...amounts, status: "submitted" },
      });
      await tx.boardSubmission.upsert({
        where,
        create: { ...scope, userId: userOf(slot) },
        update: {},
      });
    }

    const idsByKey = {} as Record<CaseKey, string>;
    for (const x of CASE_EXPENSES) {
      const id = newId();
      await tx.expense.create({
        data: {
          id,
          ...scope,
          ...encryptNewExpense(crypto, id, x),
          bucket: x.bucket,
          source: x.source,
          state: x.state,
          createdBy: ids.owner,
        },
      });
      idsByKey[x.key] = id;
      if (x.cover.kind === "single") {
        await tx.allocation.create({
          data: { ...scope, expenseId: id, mode: "single", ownerUserId: userOf(x.cover.slot) },
        });
      } else if (x.cover.kind === "split") {
        const allocationId = newId();
        await tx.allocation.create({
          data: {
            id: allocationId,
            ...scope,
            expenseId: id,
            mode: "split",
            splitPercentAEnc: encryptSplit(crypto, allocationId, x.cover.percentA),
          },
        });
      }
    }

    await tx.budgetYear.update({
      where: { id: budgetYearId },
      data: { status: "review", rolloverEnabled: true },
    });
    return idsByKey;
  });
}
