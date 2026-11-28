import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { testWorld } from "@/test/factories";
import { ServiceError } from "./errors";
import { confirmImport, previewImport } from "./imports";

const fixture = readFileSync(
  new URL("../../fixtures/budget-import-template.csv", import.meta.url),
  "utf8",
);
const header = "category,subcategory,bucket,amount,previous_amount";
const world = testWorld("imports");

afterAll(async () => {
  await world.cleanup();
  await db.$disconnect();
});

async function expectError(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toSatisfy(
    (error) => error instanceof ServiceError && error.code === code,
  );
}

const file = (text: string, fileName = "export.csv") => ({ fileName, text });

describe("importing the fixture", () => {
  it("previews 25 expenses with the bucket totals, grouped by category", async () => {
    const { owner } = await world.couple();
    const preview = await previewImport(owner, file(fixture, "budget-import-template.csv"));
    expect(preview).toMatchObject({
      fileProblems: [],
      ready: 25,
      regularMonthly: 691100,
      specialAnnual: 1990000,
      skipped: [],
      merge: { isFirstImport: true, added: 25, updated: 0, unchanged: 0, missing: [] },
    });
    expect(preview.groups.map((g) => g.category)).toEqual([
      "Housing",
      "Utilities",
      "Food",
      "Transport",
      "Insurance",
      "Health",
      "Kids",
      "Leisure",
      "Pets",
      "Travel",
      "Family",
    ]);
    expect(preview.groups[0]).toMatchObject({ regularMonthly: 215000, specialAnnual: 780000 });
    expect(await db.expense.count({ where: { createdBy: owner } })).toBe(0);
  });

  it("saves 25 expenses and an import batch, and moves the year to planning", async () => {
    const { partner, familyId, budgetYearId } = await world.couple();
    const result = await confirmImport(partner, file(fixture, "C:\\exports\\finance-2027.csv"));
    expect(result).toEqual({
      imported: 25,
      added: 25,
      updated: 0,
      missing: 0,
      skipped: 0,
      regularMonthly: 691100,
      specialAnnual: 1990000,
    });

    const expenses = await db.expense.findMany({ where: { budgetYearId } });
    expect(expenses).toHaveLength(25);
    expect(expenses.every((e) => e.familyId === familyId && e.source === "import")).toBe(true);
    const sum = (bucket: string) =>
      expenses.filter((e) => e.bucket === bucket).reduce((a, e) => a + e.amount, 0);
    expect(sum("regular")).toBe(691100);
    expect(sum("special")).toBe(1990000);

    const batch = await db.importBatch.findFirstOrThrow({ where: { budgetYearId } });
    expect(batch).toMatchObject({
      fileName: "finance-2027.csv",
      uploadedBy: partner,
      importedRows: 25,
      skippedRows: 0,
    });
    expect((await db.budgetYear.findUniqueOrThrow({ where: { id: budgetYearId } })).status).toBe(
      "planning",
    );
  });
});

describe("a file with a bad row", () => {
  it("imports the other rows and lists the bad one with its line number", async () => {
    const { owner, budgetYearId } = await world.couple();
    const text = `${header}\nFood,Groceries,regular,920,860\nLeisure,Concerts,occasional,600,\nPets,Pet care,regular,95,85\n`;
    const preview = await previewImport(owner, file(text));
    expect(preview.ready).toBe(2);
    expect(preview.skipped).toEqual([
      expect.objectContaining({
        line: 3,
        problems: [{ code: "unknown_bucket", value: "occasional" }],
      }),
    ]);
    const result = await confirmImport(owner, file(text));
    expect(result).toMatchObject({ imported: 2, skipped: 1 });
    expect(await db.expense.count({ where: { budgetYearId } })).toBe(2);
  });

  it("rejects a file without the required columns", async () => {
    const { owner } = await world.couple();
    const preview = await previewImport(owner, file("name,value\nx,1\n"));
    expect(preview.fileProblems).toEqual([
      { code: "missing_columns", columns: ["category", "subcategory", "bucket", "amount"] },
    ]);
    await expectError(confirmImport(owner, file("name,value\nx,1\n")), "invalid_input");
  });
});

describe("uploading a corrected file", () => {
  it("updates matches and keeps their allocation, adds new rows, flags missing ones, and never touches manual expenses", async () => {
    const { owner, partner, familyId, budgetYearId } = await world.couple();
    await confirmImport(
      owner,
      file(
        `${header}\nFood,Groceries,regular,920,\nFood,Dining out,regular,310,\nHome,Kitchen,special,500,\n`,
      ),
    );
    const groceries = await db.expense.findFirstOrThrow({
      where: { budgetYearId, subcategory: "Groceries" },
    });
    await db.allocation.create({
      data: { familyId, budgetYearId, expenseId: groceries.id, ownerUserId: partner },
    });
    // A manual expense that a later file happens to repeat.
    const manual = await db.expense.create({
      data: {
        familyId,
        budgetYearId,
        category: "Home",
        subcategory: "Garden",
        lineKey: "home\u001fgarden",
        bucket: "special",
        amount: 120000,
        source: "manual",
        createdBy: partner,
      },
    });

    const corrected = `${header}\nfood,groceries,regular,"$1,000",920\nHome,Kitchen,special,500,\nTravel,Summer holiday,special,6500,\nHome,Garden,special,1,\n`;
    const preview = await previewImport(partner, file(corrected));
    expect(preview.merge).toMatchObject({
      isFirstImport: false,
      added: 1,
      updated: 1,
      unchanged: 1,
      missing: [{ category: "Food", subcategory: "Dining out" }],
    });
    expect(preview.skipped).toEqual([
      expect.objectContaining({ line: 5, problems: [{ code: "matches_manual_expense" }] }),
    ]);

    const result = await confirmImport(partner, file(corrected));
    expect(result).toMatchObject({ imported: 3, added: 1, updated: 1, missing: 1, skipped: 1 });

    const after = await db.expense.findUniqueOrThrow({
      where: { id: groceries.id },
      include: { allocation: true },
    });
    expect(after).toMatchObject({ amount: 100000, previousAmount: 92000, state: "active" });
    expect(after.allocation?.ownerUserId).toBe(partner);

    const dining = await db.expense.findFirstOrThrow({
      where: { budgetYearId, subcategory: "Dining out" },
    });
    expect(dining.state).toBe("missing_from_import");
    expect(await db.expense.findUniqueOrThrow({ where: { id: manual.id } })).toEqual(manual);
    expect(await db.expense.count({ where: { budgetYearId } })).toBe(5);

    // Dining out comes back when a later file has it again.
    await confirmImport(owner, file(`${corrected}Food,Dining out,regular,310,\n`));
    expect((await db.expense.findUniqueOrThrow({ where: { id: dining.id } })).state).toBe("active");
  });
});

describe("who can import, and when", () => {
  it("refuses people outside the family", async () => {
    await world.couple();
    const outsider = await world.newUser("outsider");
    await expectError(previewImport(outsider, file(fixture)), "not_member");
    await expectError(confirmImport(outsider, file(fixture)), "not_member");
  });

  it("only writes to the importer's own family", async () => {
    const first = await world.couple("First");
    const second = await world.couple("Second");
    await confirmImport(second.owner, file(fixture));
    expect(await db.expense.count({ where: { familyId: first.familyId } })).toBe(0);
    expect(await db.expense.count({ where: { familyId: second.familyId } })).toBe(25);
  });

  it("is closed once the joint review starts", async () => {
    const { owner, budgetYearId } = await world.couple();
    for (const status of ["review", "approved"] as const) {
      await db.budgetYear.update({ where: { id: budgetYearId }, data: { status } });
      await expectError(previewImport(owner, file(fixture)), "import_closed");
      await expectError(confirmImport(owner, file(fixture)), "import_closed");
    }
  });

  it("rejects oversized files", async () => {
    const { owner } = await world.couple();
    await expectError(
      previewImport(owner, file(`${header}\n${"x".repeat(600 * 1024)}`)),
      "invalid_input",
    );
  });
});
