import { expect, test, type Page } from "@playwright/test";
import { createCouple, expectNoHorizontalOverflow } from "./helpers";

/**
 * The whole year, through the UI only:
 * sign up → invite → import → commit → board → review → approve → export.
 *
 * Expected numbers (worked by hand):
 *   Daniel commits $2,500/mo and $3,000/yr; Maria $1,000/mo and $2,000/yr.
 *   Daniel takes Mortgage $2,000/mo and Holiday $3,000/yr; Maria takes Groceries $800/mo and
 *   Repairs $1,000/yr.
 *   Regular:  Daniel 2,500 − 2,000 = +500/mo; Maria 1,000 − 800 = +200/mo.
 *   Roll-over: Daniel 500 × 12 = 6,000/yr; Maria 200 × 12 = 2,400/yr.
 *   Special available: Daniel 3,000 + 6,000 = 9,000; Maria 2,000 + 2,400 = 4,400; family 13,400.
 *   Special covered: 3,000 + 1,000 = 4,000/yr; family balance +9,400/yr.
 */
const CSV = [
  "category,subcategory,bucket,amount,previous_amount",
  "Housing,Mortgage,regular,2000,1950",
  "Food,Groceries,regular,800,760",
  "Travel,Holiday,special,3000,",
  "Home,Repairs,special,1000,1200",
].join("\n");

const lane = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

async function commit(page: Page, monthly: string, annual: string) {
  await page.goto("/commit");
  await page.getByLabel("Monthly contribution").fill(monthly);
  await page.getByLabel("Annual contribution").fill(annual);
  await page.getByRole("button", { name: "Submit commitment" }).click();
  await expect(page.getByText("Submitted", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Next: plan expenses" }).click();
  await expect(page).toHaveURL(/\/board$/);
}

async function take(page: Page, laneName: string, card: string) {
  await page.getByRole("button", { name: `Add to ${laneName}: ${card}` }).click();
  await expect(lane(page, laneName).getByText(card)).toBeVisible();
}

async function submitBoard(page: Page) {
  await page.getByRole("button", { name: "Submit my board" }).click();
  await page.getByRole("button", { name: "Yes, submit my board" }).click();
}

test("a couple plans, reviews, approves and exports their year", async ({ browser }) => {
  test.setTimeout(180_000);

  // Sign up, create the family, invite the partner, partner joins.
  const { owner: daniel, partner: maria } = await createCouple(browser);

  // Import.
  await daniel.getByRole("link", { name: "Import expenses" }).click();
  await daniel.locator('input[type="file"]').setInputFiles({
    name: "finance-export.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(CSV, "utf8"),
  });
  await daniel.getByRole("button", { name: "Import 4 expenses" }).click();
  await expect(
    daniel.getByRole("heading", { name: "4 expenses are in the backlog" }),
  ).toBeVisible();

  // Commit, then take cards on the board.
  await commit(daniel, "2500", "3000");
  await commit(maria, "1000", "2000");
  await take(daniel, "Regular expenses", "Housing › Mortgage");
  await take(daniel, "Special projects", "Travel › Holiday");
  await take(maria, "Regular expenses", "Food › Groceries");
  await take(maria, "Special projects", "Home › Repairs");
  await expect(
    maria
      .getByTestId("board-card")
      .filter({ hasText: "Housing › Mortgage" })
      .getByText("Taken by Daniel"),
  ).toBeVisible({ timeout: 8_000 });

  // Both submit: the joint review opens.
  await submitBoard(daniel);
  await submitBoard(maria);
  await expect(maria.getByText("The joint review has started")).toBeVisible();

  // Review and approve.
  await maria.goto("/review");
  await expectNoHorizontalOverflow(maria);
  await maria.getByRole("button", { name: "Approve as Maria" }).click();
  await expect(maria.getByTestId("approval-B")).toHaveText(/^Maria approved\b/, {
    timeout: 20_000,
  });
  await daniel.goto("/review");
  await daniel.getByRole("button", { name: "Approve as Daniel" }).click();
  await daniel.getByRole("link", { name: "See the final budget" }).click({ timeout: 20_000 });
  await expect(daniel).toHaveURL(/\/final$/, { timeout: 30_000 });

  // The final budget shows the numbers worked out above.
  const cell = (id: string) => daniel.getByTestId(id);
  await expect(cell("totals-regular-available-A")).toHaveText("$2,500/mo");
  await expect(cell("totals-regular-covered-A")).toHaveText("$2,000/mo");
  await expect(cell("totals-regular-balance-A")).toHaveText("+$500/mo left");
  await expect(cell("totals-regular-covered-B")).toHaveText("$800/mo");
  await expect(cell("totals-regular-balance-B")).toHaveText("+$200/mo left");
  await expect(cell("totals-special-rollover-A")).toHaveText("$6,000/yr");
  await expect(cell("totals-special-rollover-B")).toHaveText("$2,400/yr");
  await expect(cell("totals-special-available-family")).toHaveText("$13,400/yr");
  await expect(cell("totals-special-covered-family")).toHaveText("$4,000/yr");
  await expect(cell("totals-special-balance-family")).toHaveText(/\+\$9,400\/yr/);

  // Export.
  const [csvDownload] = await Promise.all([
    daniel.waitForEvent("download"),
    daniel.getByRole("link", { name: "Export CSV" }).click(),
  ]);
  const csvText = await (await csvDownload.createReadStream()).toArray();
  const csv = Buffer.concat(csvText).toString("utf8");
  for (const item of ["Mortgage", "Groceries", "Holiday", "Repairs"]) expect(csv).toContain(item);
  const pdf = await daniel.request.get("/api/final/export.pdf");
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 5).toString("latin1")).toBe("%PDF-");
});
