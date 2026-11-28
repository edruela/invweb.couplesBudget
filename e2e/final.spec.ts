import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { parseCsv } from "../src/domain/csv";
import { putCoupleIntoReview } from "./db";
import { createCouple, expectNoHorizontalOverflow, signInAs, uniqueEmail } from "./helpers";

/**
 * Step 4 with the review test case from src/test/review-case.ts (totals worked out by hand in
 * src/domain/review.test.ts): both approve, the final budget shows the totals, the CSV and PDF
 * exports match the screen, and reopening goes back to the joint review.
 */

/** "$3,149.99/mo" or "−$69.99/mo short" → cents. */
function cents(text: string) {
  const negative = /[−-]/.test(text);
  const digits = text.replace(/[^\d.]/g, "");
  const value = Math.round(Number(digits) * 100);
  return negative ? -value : value;
}

async function cell(page: Page, testId: string) {
  return (await page.getByTestId(testId).innerText()).trim();
}

test("both approve, the final budget and its exports agree, and it can be reopened", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { owner: daniel, partner: maria, ownerEmail, partnerEmail } = await createCouple(browser);
  const { year } = await putCoupleIntoReview(ownerEmail, partnerEmail);

  // Before approval, Step 4 isn't open yet and points back to the review.
  await daniel.goto("/final");
  await expect(
    daniel.getByRole("heading", { name: "The final budget isn't ready yet" }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(daniel.getByRole("link", { name: "Go to the joint review" })).toBeVisible();

  // Both approve through the joint review.
  await maria.goto("/review");
  await maria.getByRole("button", { name: "Approve as Maria" }).click();
  await expect(maria.getByTestId("approval-B")).toHaveText(/^Maria approved\b/, {
    timeout: 20_000,
  });
  await daniel.goto("/review");
  await daniel.getByRole("button", { name: "Approve as Daniel" }).click();
  await expect(daniel.getByRole("heading", { name: `The ${year} budget is approved` })).toBeVisible(
    { timeout: 20_000 },
  );

  // The approved review links to the final budget.
  await daniel.getByRole("link", { name: "See the final budget" }).click();
  await expect(daniel).toHaveURL(/\/final$/, { timeout: 30_000 });
  await expect(
    daniel.getByRole("heading", { name: `${year} family budget`, level: 1 }),
  ).toBeVisible();
  await expect(daniel.getByTestId("approved-A")).toHaveText(/Approved by Daniel/);
  await expect(daniel.getByTestId("approved-B")).toHaveText(/Approved by Maria/);

  // Totals: regular per month. Daniel 2,280.00 of 3,000; Maria 869.99 of 800 (69.99 short).
  await expect(daniel.getByTestId("totals-regular-available-A")).toHaveText("$3,000/mo");
  await expect(daniel.getByTestId("totals-regular-covered-A")).toHaveText("$2,280/mo");
  await expect(daniel.getByTestId("totals-regular-balance-A")).toHaveText("+$720/mo left");
  await expect(daniel.getByTestId("totals-regular-covered-B")).toHaveText("$869.99/mo");
  await expect(daniel.getByTestId("totals-regular-balance-B")).toHaveText("−$69.99/mo short");
  await expect(daniel.getByTestId("totals-regular-covered-family")).toHaveText("$3,149.99/mo");
  await expect(daniel.getByTestId("totals-regular-uncovered")).toHaveText("Not covered$120/mo");
  // Special per year, with Daniel's roll-over (720 × 12 = 8,640) as its own line.
  await expect(daniel.getByTestId("totals-special-rollover-A")).toHaveText("$8,640/yr");
  await expect(daniel.getByTestId("totals-special-rollover-B")).toHaveText("$0/yr");
  await expect(daniel.getByTestId("totals-special-available-family")).toHaveText("$17,640/yr");
  await expect(daniel.getByTestId("totals-special-covered-family")).toHaveText("$14,501.01/yr");
  await expect(daniel.getByTestId("totals-special-balance-family")).toHaveText(
    "+$3,138.99/yr left",
  );

  // Monthly view: own items plus shares of splits, with the split percentage.
  await expect(daniel.getByTestId("pays-A")).toHaveText("Pays $2,280/mo every month");
  await expect(daniel.getByTestId("pays-B")).toHaveText("Pays $869.99/mo every month");
  await expect(daniel.getByTestId("regular-B")).toContainText("70% of $99.99/mo");
  await expect(daniel.getByTestId("rollover-A")).toContainText("$720/mo × 12 = $8,640/yr");
  await expect(daniel.getByTestId("list-removed")).toContainText("Subscriptions › Magazine");
  await expect(daniel.getByTestId("list-uncovered")).toContainText("Car › Maintenance");
  await expectNoHorizontalOverflow(daniel);

  // CSV export: its totals equal the screen.
  const [csvDownload] = await Promise.all([
    daniel.waitForEvent("download"),
    daniel.getByRole("link", { name: "Export CSV" }).click(),
  ]);
  expect(csvDownload.suggestedFilename()).toBe(`budget-${year}.csv`);
  const csv = await readFile(await csvDownload.path());
  expect([...csv.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const rows = parseCsv(csv.toString("utf8")).map((r) => r.fields);
  const totalsRow = (name: string, bucket: string) =>
    rows.find((r) => r[0] === "Totals" && r[1] === name && r[2] === bucket)!;
  const csvCents = (s: string | undefined) => Math.round(Number(s) * 100);
  for (const [name, who] of [
    ["Daniel", "A"],
    ["Maria", "B"],
    ["Family", "family"],
  ] as const) {
    for (const [bucket, key] of [
      ["Regular", "regular"],
      ["Special project", "special"],
    ] as const) {
      const row = totalsRow(name, bucket);
      expect(csvCents(row[3])).toBe(cents(await cell(daniel, `totals-${key}-available-${who}`)));
      expect(csvCents(row[4])).toBe(cents(await cell(daniel, `totals-${key}-covered-${who}`)));
      expect(csvCents(row[5])).toBe(cents(await cell(daniel, `totals-${key}-balance-${who}`)));
    }
  }
  const rollover = rows.find((r) => r[0] === "Roll-over" && r[1] === "Daniel")!;
  expect(csvCents(rollover[4])).toBe(cents(await cell(daniel, "totals-special-rollover-A")));

  // PDF export.
  const [pdfDownload] = await Promise.all([
    daniel.waitForEvent("download"),
    daniel.getByRole("link", { name: "Export PDF" }).click(),
  ]);
  expect(pdfDownload.suggestedFilename()).toBe(`budget-${year}.pdf`);
  const pdf = await readFile(await pdfDownload.path());
  expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  const pdfResponse = await daniel.request.get("/api/final/export.pdf");
  expect(pdfResponse.status()).toBe(200);
  expect(pdfResponse.headers()["content-type"]).toBe("application/pdf");

  // The dashboard's Step 4 leads here too.
  await maria.goto("/dashboard");
  await maria.getByRole("link", { name: /Final budget/ }).click();
  await expect(maria).toHaveURL(/\/final$/, { timeout: 30_000 });
  await expectNoHorizontalOverflow(maria);

  // Reopen: confirmed in the page, then back to the review with both approvals cleared.
  await maria.getByRole("button", { name: "Reopen for changes" }).click();
  const confirm = maria.getByRole("group", { name: `Reopen the ${year} budget?` });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Keep it approved" }).click();
  await expect(confirm).toHaveCount(0);
  await maria.getByRole("button", { name: "Reopen for changes" }).click();
  await maria.getByRole("button", { name: "Yes, reopen it" }).click();
  await expect(maria).toHaveURL(/\/review$/, { timeout: 30_000 });
  await expect(maria.getByTestId("approval-A")).toHaveText("Daniel hasn't approved yet");
  await expect(maria.getByTestId("approval-B")).toHaveText("Maria hasn't approved yet");
  await expect(maria.getByRole("button", { name: "Approve as Maria" })).toBeVisible();

  // The final budget is closed again, and the exports are refused until it's re-approved.
  await daniel.goto("/final");
  await expect(
    daniel.getByRole("heading", { name: "The final budget isn't ready yet" }),
  ).toBeVisible();
  expect((await daniel.request.get("/api/final/export.csv")).status()).toBe(409);
});

test("the exports need a family member's session", async ({ browser, request }) => {
  expect((await request.get("/api/final/export.csv")).status()).toBe(401);
  expect((await request.get("/api/final/export.pdf")).status()).toBe(401);

  const outsider = await (await browser.newContext()).newPage();
  await signInAs(outsider, uniqueEmail("outsider"));
  expect((await outsider.request.get("/api/final/export.csv")).status()).toBe(403);
  expect((await outsider.request.get("/api/final/export.pdf")).status()).toBe(403);
});
