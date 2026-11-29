import "server-only";
import { newId } from "@/lib/ids";
import { z } from "zod";
import {
  expenseKey,
  totalsByBucket,
  validateImport,
  type FileProblem,
  type ImportRow,
  type SkippedRow,
} from "@/domain/import";
import {
  planImport,
  trendPercent,
  type ExistingExpense,
  type ImportPlan,
} from "@/domain/import-merge";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { familyCrypto, type Actor, type FamilyCipher } from "./crypto";
import { ServiceError } from "./errors";
import {
  decryptExpense,
  decryptFileName,
  encryptExpense,
  encryptFileName,
  encryptNewExpense,
  EXPENSE_ENC_SELECT,
} from "./records";
import { currentBudgetYear, requireFamilyContext, type FamilyContext } from "./tenant";

/** Upload limit. A family's file has a few dozen rows; this leaves plenty of room. */
export const MAX_IMPORT_BYTES = 512 * 1024;

const importInput = z.object({
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .transform((name) => name.split(/[\\/]/).pop() ?? name),
  text: z.string().max(MAX_IMPORT_BYTES),
});

const IMPORT_OPEN = new Set(["setup", "planning"]);

export type RowChange = "new" | "updated" | "unchanged" | "restored";

export interface PreviewRow {
  line: number;
  subcategory: string;
  bucket: "regular" | "special";
  amount: number;
  previousAmount: number | null;
  trend: number | null;
  change: RowChange;
}

export interface ImportPreview {
  fileName: string;
  fileProblems: FileProblem[];
  ready: number;
  regularMonthly: number;
  specialAnnual: number;
  skipped: SkippedRow[];
  groups: { category: string; rows: PreviewRow[]; regularMonthly: number; specialAnnual: number }[];
  merge: {
    isFirstImport: boolean;
    added: number;
    updated: number;
    unchanged: number;
    missing: { category: string; subcategory: string }[];
  };
}

async function openYear(ctx: FamilyContext) {
  const year = await currentBudgetYear(ctx);
  if (!year) throw new ServiceError("no_budget_year");
  if (!IMPORT_OPEN.has(year.status)) throw new ServiceError("import_closed");
  return year;
}

const EXISTING_SELECT = {
  ...EXPENSE_ENC_SELECT,
  bucket: true,
  source: true,
  state: true,
} as const;

/**
 * The year's expenses, decrypted. `lineKey` here is the plain normalized key the import rows
 * carry (`expenseKey`), not the stored blind index, so the merge can match on it in memory.
 */
async function existingExpenses(
  client: Pick<typeof db, "expense"> | Prisma.TransactionClient,
  crypto: FamilyCipher,
  familyId: string,
  budgetYearId: string,
): Promise<ExistingExpense[]> {
  const rows = await client.expense.findMany({
    where: { familyId, budgetYearId },
    select: EXISTING_SELECT,
  });
  return rows.map((row) => {
    const plain = decryptExpense(crypto, row);
    return {
      id: row.id,
      lineKey: expenseKey(plain.category, plain.subcategory),
      category: plain.category,
      subcategory: plain.subcategory,
      bucket: row.bucket,
      amount: plain.amount,
      previousAmount: plain.previousAmount,
      source: row.source,
      state: row.state,
    };
  });
}

function analyse(raw: unknown, currency: string, existing: ExistingExpense[]) {
  const parsed = importInput.safeParse(raw);
  if (!parsed.success) throw new ServiceError("invalid_input");
  const { fileName, text } = parsed.data;
  const validation = validateImport(text, { currency });
  const plan = planImport(validation.rows, existing);
  return { fileName, validation, plan };
}

function rowsToImport(plan: ImportPlan): { row: ImportRow; change: RowChange }[] {
  return [
    ...plan.add.map((row) => ({ row, change: "new" as const })),
    ...plan.update.map((u) => ({
      row: u.row,
      change: u.restored && u.changes.length === 0 ? ("restored" as const) : ("updated" as const),
    })),
    ...plan.unchanged.map((u) => ({ row: u.row, change: "unchanged" as const })),
  ].sort((a, b) => a.row.line - b.row.line);
}

/** Validates the file and shows what confirming would do. Saves nothing. */
export async function previewImport(actor: Actor, raw: unknown): Promise<ImportPreview> {
  const userId = actor.userId;
  const ctx = await requireFamilyContext(userId);
  const crypto = familyCrypto(actor, ctx);
  const year = await openYear(ctx);
  const family = await db.family.findUniqueOrThrow({
    where: { id: ctx.familyId },
    select: { currency: true },
  });
  const existing = await existingExpenses(db, crypto, ctx.familyId, year.id);
  const { fileName, validation, plan } = analyse(raw, family.currency, existing);

  const toImport = rowsToImport(plan);
  const totals = totalsByBucket(toImport.map((r) => r.row));

  const groups: ImportPreview["groups"] = [];
  for (const { row, change } of toImport) {
    let group = groups.find((g) => g.category.toLowerCase() === row.category.toLowerCase());
    if (!group) {
      group = { category: row.category, rows: [], regularMonthly: 0, specialAnnual: 0 };
      groups.push(group);
    }
    group.rows.push({
      line: row.line,
      subcategory: row.subcategory,
      bucket: row.bucket,
      amount: row.amount,
      previousAmount: row.previousAmount,
      trend: trendPercent(row.amount, row.previousAmount),
      change,
    });
    if (row.bucket === "regular") group.regularMonthly += row.amount;
    else group.specialAnnual += row.amount;
  }

  return {
    fileName,
    fileProblems: validation.fileProblems,
    ready: toImport.length,
    regularMonthly: totals.regular,
    specialAnnual: totals.special,
    skipped: [...validation.skipped, ...plan.manualConflicts].sort((a, b) => a.line - b.line),
    groups,
    merge: {
      isFirstImport: !existing.some((e) => e.source === "import"),
      added: plan.add.length,
      updated: plan.update.length,
      unchanged: plan.unchanged.length,
      missing: plan.missing.map((e) => ({ category: e.category, subcategory: e.subcategory })),
    },
  };
}

export interface ImportResult {
  imported: number;
  added: number;
  updated: number;
  missing: number;
  skipped: number;
  regularMonthly: number;
  specialAnnual: number;
}

/**
 * Saves the import. The file is validated and merged again here, so nothing from the preview
 * is trusted. The budget year row is locked so two partners importing at once can't interleave.
 */
export async function confirmImport(actor: Actor, raw: unknown): Promise<ImportResult> {
  const userId = actor.userId;
  const ctx = await requireFamilyContext(userId);
  const crypto = familyCrypto(actor, ctx);
  const family = await db.family.findUniqueOrThrow({
    where: { id: ctx.familyId },
    select: { currency: true },
  });

  return db.$transaction(async (tx) => {
    const year = await openYear(ctx);
    await tx.$queryRaw`SELECT id FROM "BudgetYear" WHERE id = ${year.id} FOR UPDATE`;
    const locked = await tx.budgetYear.findUniqueOrThrow({ where: { id: year.id } });
    if (!IMPORT_OPEN.has(locked.status)) throw new ServiceError("import_closed");

    const existing = await existingExpenses(tx, crypto, ctx.familyId, year.id);
    const { fileName, validation, plan } = analyse(raw, family.currency, existing);
    if (validation.fileProblems.length > 0) throw new ServiceError("invalid_input");

    const toImport = rowsToImport(plan);
    const skipped = validation.skipped.length + plan.manualConflicts.length;
    const batchId = newId();
    const batch = await tx.importBatch.create({
      data: {
        id: batchId,
        familyId: ctx.familyId,
        budgetYearId: year.id,
        fileNameEnc: encryptFileName(crypto, batchId, fileName),
        uploadedBy: userId,
        importedRows: toImport.length,
        skippedRows: skipped,
      },
    });

    if (plan.add.length > 0) {
      await tx.expense.createMany({
        data: plan.add.map((row) => {
          const id = newId();
          return {
            id,
            familyId: ctx.familyId,
            budgetYearId: year.id,
            ...encryptNewExpense(crypto, id, row),
            bucket: row.bucket,
            source: "import" as const,
            createdBy: userId,
            importBatchId: batch.id,
          };
        }),
      });
    }

    // Updated expenses keep their id, so whoever took them keeps them.
    for (const { expense, row, restored } of plan.update) {
      await tx.expense.update({
        where: { id: expense.id, familyId: ctx.familyId },
        data: {
          ...encryptExpense(crypto, expense.id, {
            category: row.category,
            subcategory: row.subcategory,
            amount: row.amount,
            previousAmount: row.previousAmount,
          }),
          bucket: row.bucket,
          importBatchId: batch.id,
          ...(restored ? { state: "active" as const } : {}),
        },
      });
    }
    if (plan.unchanged.length > 0) {
      await tx.expense.updateMany({
        where: { familyId: ctx.familyId, id: { in: plan.unchanged.map((u) => u.expense.id) } },
        data: { importBatchId: batch.id },
      });
    }
    if (plan.missing.length > 0) {
      await tx.expense.updateMany({
        where: { familyId: ctx.familyId, id: { in: plan.missing.map((e) => e.id) } },
        data: { state: "missing_from_import" },
      });
    }

    // Planning can start once at least one expense exists.
    if (locked.status === "setup") {
      const active = await tx.expense.count({
        where: { familyId: ctx.familyId, budgetYearId: year.id, state: "active" },
      });
      if (active > 0) {
        await tx.budgetYear.update({ where: { id: year.id }, data: { status: "planning" } });
      }
    }

    const totals = totalsByBucket(toImport.map((r) => r.row));
    return {
      imported: toImport.length,
      added: plan.add.length,
      updated: plan.update.length,
      missing: plan.missing.length,
      skipped,
      regularMonthly: totals.regular,
      specialAnnual: totals.special,
    };
  });
}

/** What the import page needs to know before a file is chosen. */
export async function getImportPage(actor: Actor) {
  const userId = actor.userId;
  const ctx = await requireFamilyContext(userId);
  const crypto = familyCrypto(actor, ctx);
  const year = await currentBudgetYear(ctx);
  const family = await db.family.findUniqueOrThrow({
    where: { id: ctx.familyId },
    select: { currency: true, language: true },
  });
  const lastImport = year
    ? await db.importBatch.findFirst({
        where: { familyId: ctx.familyId, budgetYearId: year.id },
        orderBy: { createdAt: "desc" },
        select: { id: true, fileNameEnc: true, createdAt: true },
      })
    : null;
  return {
    year: year?.year ?? null,
    open: !!year && IMPORT_OPEN.has(year.status),
    currency: family.currency,
    language: family.language,
    lastImport: lastImport
      ? { fileName: decryptFileName(crypto, lastImport), createdAt: lastImport.createdAt }
      : null,
  };
}
