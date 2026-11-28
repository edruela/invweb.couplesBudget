/**
 * Encrypted columns of family rows (docs/encryption.md), in one place: which columns, their AAD
 * names, and how a row's plain values become ciphertext and back. Pure functions of a family
 * cipher, so the seed and test helpers (relative imports) use the same code as the services.
 */
import type { FamilyCipher } from "./crypto/core";

// ---------- Expense ----------

export const EXPENSE_ENC_SELECT = {
  id: true,
  categoryEnc: true,
  subcategoryEnc: true,
  amountEnc: true,
  previousAmountEnc: true,
  removedReasonEnc: true,
} as const;

export interface ExpenseEncRow {
  id: string;
  categoryEnc: string;
  subcategoryEnc: string;
  amountEnc: string;
  previousAmountEnc: string | null;
  removedReasonEnc: string | null;
}

export interface ExpensePlain {
  category: string;
  subcategory: string;
  amount: number;
  previousAmount: number | null;
  removedReason: string | null;
}

export function decryptExpense(crypto: FamilyCipher, row: ExpenseEncRow): ExpensePlain {
  return {
    category: crypto.dec("Expense", "category", row.id, row.categoryEnc),
    subcategory: crypto.dec("Expense", "subcategory", row.id, row.subcategoryEnc),
    amount: crypto.decInt("Expense", "amount", row.id, row.amountEnc),
    previousAmount: crypto.decIntOpt("Expense", "previousAmount", row.id, row.previousAmountEnc),
    removedReason: crypto.decOpt("Expense", "removedReason", row.id, row.removedReasonEnc),
  };
}

/**
 * Encrypted columns for the plain values given. Category and subcategory also set `lineKey`
 * (the blind index), so they must be given together.
 */
export function encryptExpense(
  crypto: FamilyCipher,
  id: string,
  values: Partial<ExpensePlain>,
): {
  categoryEnc?: string;
  subcategoryEnc?: string;
  lineKey?: string;
  amountEnc?: string;
  previousAmountEnc?: string | null;
  removedReasonEnc?: string | null;
} {
  const out: ReturnType<typeof encryptExpense> = {};
  if (values.category !== undefined || values.subcategory !== undefined) {
    if (values.category === undefined || values.subcategory === undefined) {
      throw new Error("Category and subcategory are encrypted together");
    }
    out.categoryEnc = crypto.enc("Expense", "category", id, values.category);
    out.subcategoryEnc = crypto.enc("Expense", "subcategory", id, values.subcategory);
    out.lineKey = crypto.lineKey(values.category, values.subcategory);
  }
  if (values.amount !== undefined) {
    out.amountEnc = crypto.encInt("Expense", "amount", id, values.amount);
  }
  if (values.previousAmount !== undefined) {
    out.previousAmountEnc = crypto.encIntOpt(
      "Expense",
      "previousAmount",
      id,
      values.previousAmount,
    );
  }
  if (values.removedReason !== undefined) {
    out.removedReasonEnc = crypto.encOpt("Expense", "removedReason", id, values.removedReason);
  }
  return out;
}

/** All encrypted columns of a new expense. */
export function encryptNewExpense(
  crypto: FamilyCipher,
  id: string,
  values: Pick<ExpensePlain, "category" | "subcategory" | "amount"> &
    Partial<Pick<ExpensePlain, "previousAmount" | "removedReason">>,
) {
  const enc = encryptExpense(crypto, id, {
    previousAmount: null,
    removedReason: null,
    ...values,
  });
  return {
    categoryEnc: enc.categoryEnc!,
    subcategoryEnc: enc.subcategoryEnc!,
    lineKey: enc.lineKey!,
    amountEnc: enc.amountEnc!,
    previousAmountEnc: enc.previousAmountEnc ?? null,
    removedReasonEnc: enc.removedReasonEnc ?? null,
  };
}

// ---------- Allocation ----------

export const decryptSplit = (
  crypto: FamilyCipher,
  allocation: { id: string; splitPercentAEnc: string | null },
): number | null =>
  crypto.decIntOpt("Allocation", "splitPercentA", allocation.id, allocation.splitPercentAEnc);

export const encryptSplit = (crypto: FamilyCipher, allocationId: string, percentA: number | null) =>
  crypto.encIntOpt("Allocation", "splitPercentA", allocationId, percentA);

// ---------- Commitment ----------

export function decryptCommitment(
  crypto: FamilyCipher,
  row: { id: string; regularMonthlyEnc: string; specialAnnualEnc: string },
) {
  return {
    regularMonthly: crypto.decInt("Commitment", "regularMonthly", row.id, row.regularMonthlyEnc),
    specialAnnual: crypto.decInt("Commitment", "specialAnnual", row.id, row.specialAnnualEnc),
  };
}

export function encryptCommitment(
  crypto: FamilyCipher,
  id: string,
  amounts: { regularMonthly: number; specialAnnual: number },
) {
  return {
    regularMonthlyEnc: crypto.encInt("Commitment", "regularMonthly", id, amounts.regularMonthly),
    specialAnnualEnc: crypto.encInt("Commitment", "specialAnnual", id, amounts.specialAnnual),
  };
}

// ---------- ImportBatch, ReviewEvent ----------

export const encryptFileName = (crypto: FamilyCipher, batchId: string, fileName: string) =>
  crypto.enc("ImportBatch", "fileName", batchId, fileName);

export const decryptFileName = (crypto: FamilyCipher, batch: { id: string; fileNameEnc: string }) =>
  crypto.dec("ImportBatch", "fileName", batch.id, batch.fileNameEnc);

export function encryptReviewEvent(
  crypto: FamilyCipher,
  id: string,
  values: { before: unknown; after: unknown },
) {
  return {
    beforeEnc: crypto.encJson("ReviewEvent", "before", id, values.before),
    afterEnc: crypto.encJson("ReviewEvent", "after", id, values.after),
  };
}

export function decryptReviewEvent(
  crypto: FamilyCipher,
  row: { id: string; beforeEnc: string | null; afterEnc: string | null },
) {
  return {
    before: crypto.decJson("ReviewEvent", "before", row.id, row.beforeEnc),
    after: crypto.decJson("ReviewEvent", "after", row.id, row.afterEnc),
  };
}

/** Sorts by category then subcategory, the way the database used to (case-insensitive first). */
export function byCategory<T extends { category: string; subcategory: string }>(a: T, b: T) {
  return compareText(a.category, b.category) || compareText(a.subcategory, b.subcategory);
}

const collator = new Intl.Collator("en", { sensitivity: "variant" });
export const compareText = (a: string, b: string) => collator.compare(a, b);
