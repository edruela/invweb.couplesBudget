import { expect, test } from "@playwright/test";
import { createFamilyAs, expectNoHorizontalOverflow, uniqueEmail } from "./helpers";

const FIXTURE = "fixtures/budget-import-template.csv";

test("the fixture imports 25 expenses ($6,911/mo regular, $19,900/yr special)", async ({
  page,
}) => {
  await createFamilyAs(page, uniqueEmail("import"), "Daniel", "Import family");
  await expect(page.getByText("No expenses yet")).toBeVisible();
  await page.getByRole("link", { name: "Import expenses" }).click();
  await expect(page.getByRole("heading", { name: /Import expenses for \d{4}/ })).toBeVisible();
  await expect(page.getByText("File format")).toBeVisible();

  await page.locator('input[type="file"]').setInputFiles(FIXTURE);
  await expect(page.getByText("budget-import-template.csv")).toBeVisible();
  const tiles = page.locator("dl").first();
  await expect(tiles.getByText("25", { exact: true })).toBeVisible();
  await expect(tiles.getByText("$6,911/mo")).toBeVisible();
  await expect(tiles.getByText("$19,900/yr")).toBeVisible();
  await expect(page.getByRole("rowheader", { name: "Housing › Mortgage" })).toBeVisible();
  await expect(page.getByText("Up 10% on last year").first()).toBeAttached();
  await expectNoHorizontalOverflow(page);

  await page.getByRole("button", { name: "Import 25 expenses" }).click();
  await expect(page.getByRole("heading", { name: "25 expenses are in the backlog" })).toBeVisible();
  await expect(
    page.getByText("$6,911/mo regular and $19,900/yr special projects", { exact: false }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Go to the dashboard" }).click();
  await expect(
    page.getByText(
      "25 expenses from budget-import-template.csv · $6,911/mo regular · $19,900/yr special projects",
    ),
  ).toBeVisible();
  await expect(page.getByText("In progress")).toBeVisible();
  await expect(page.getByRole("link", { name: "Import again" })).toBeVisible();
});

test("a file with a bad row imports the rest and lists the bad row", async ({ page }) => {
  await createFamilyAs(page, uniqueEmail("badrow"), "Maria", "Bad row family");
  await page.goto("/import");
  const csv = [
    "﻿Category,Subcategory,Bucket,Amount,Previous_Amount",
    'Food,Groceries,regular,"$1,920.50",860',
    "Leisure,Concerts,occasional,600,",
    "Pets,Pet care,regular,95,85",
  ].join("\r\n");
  await page.locator('input[type="file"]').setInputFiles({
    name: "export-with-errors.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv, "utf8"),
  });

  await expect(page.getByRole("heading", { name: "1 row will be skipped" })).toBeVisible();
  await expect(page.getByText("Line 3 · Leisure › Concerts")).toBeVisible();
  await expect(
    page.getByText('Bucket must be "regular" or "special" (found "occasional").'),
  ).toBeVisible();

  await page.getByRole("button", { name: "Import 2 expenses" }).click();
  await expect(page.getByRole("heading", { name: "2 expenses are in the backlog" })).toBeVisible();
  await expect(page.getByText("0 flagged as missing · 1 skipped", { exact: false })).toBeVisible();
});

test("a file without the required columns is rejected", async ({ page }) => {
  await createFamilyAs(page, uniqueEmail("badfile"), "Sam", "Bad file family");
  await page.goto("/import");
  await page.locator('input[type="file"]').setInputFiles({
    name: "wrong.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("name,value\nx,1\n"),
  });
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Missing columns: category, subcategory, bucket, and amount." }),
  ).toBeVisible();
});

test("the template can be downloaded", async ({ page }) => {
  await createFamilyAs(page, uniqueEmail("template"), "Kim", "Template family");
  await page.goto("/import");
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download the template" }).click();
  expect((await download).suggestedFilename()).toBe("budget-import-template.csv");
});

test("a file that isn't UTF-8 is reported as not supported", async ({ page }) => {
  await createFamilyAs(page, uniqueEmail("latin1"), "Lea", "Encoding family");
  await page.goto("/import");
  // "Café" saved as Windows-1252: é is the single byte 0xE9, which isn't valid UTF-8.
  const bytes = Buffer.concat([
    Buffer.from("category,subcategory,bucket,amount\nFood,Caf"),
    Buffer.from([0xe9]),
    Buffer.from(",regular,10\n"),
  ]);
  await page.locator('input[type="file"]').setInputFiles({
    name: "export-1252.csv",
    mimeType: "text/csv",
    buffer: bytes,
  });
  await expect(
    page.getByRole("alert").filter({ hasText: "This file format isn't supported." }),
  ).toBeVisible();
});
