/**
 * Captures the README screenshots from the running app: `npm run docs:screenshots`.
 *
 * It walks the same journey as e2e/journey.spec.ts with the sample import file, as Daniel
 * (partner A, desktop) and Maria (partner B), and saves one PNG per screen in docs/images/.
 * scripts/make-walkthrough-gif.mjs then turns the desktop frames into walkthrough.gif.
 *
 * If you add or remove a screen here, update README.md and FRAMES in that script too.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { createCouple, newDevice } from "../../e2e/helpers";

const OUT = "docs/images";
async function shot(page: Page, name: string, { fromTop = true } = {}) {
  // Clicks scroll the page; screenshots show the top of their screen unless told otherwise.
  if (fromTop) await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(OUT, `${name}.png`), animations: "disabled" });
}

const lane = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

async function take(page: Page, laneName: string, card: string) {
  await page.getByRole("button", { name: `Add to ${laneName}: ${card}` }).click();
  await expect(lane(page, laneName).getByText(card)).toBeVisible();
}

async function commit(page: Page, monthly: string, annual: string, capture?: string) {
  await page.goto("/commit");
  await page.getByLabel("Monthly contribution").fill(monthly);
  await page.getByLabel("Annual contribution").fill(annual);
  if (capture) await shot(page, capture);
  await page.getByRole("button", { name: "Submit commitment" }).click();
  await expect(page.getByText("Submitted", { exact: true })).toBeVisible();
}

test("capture the README screenshots", async ({ browser }) => {
  test.setTimeout(240_000);

  // Sign-in page, signed out.
  const visitor = await newDevice(browser);
  await visitor.goto("/signin");
  await shot(visitor, "01-sign-in");
  await visitor.context().close();

  const { owner: daniel, partner: maria } = await createCouple(browser, "Rivera family");

  // Import: preview first, then confirm.
  const csv = await readFile("fixtures/budget-import-template.csv");
  await daniel.getByRole("link", { name: "Import expenses" }).click();
  await daniel.locator('input[type="file"]').setInputFiles({
    name: "finance-export.csv",
    mimeType: "text/csv",
    buffer: csv,
  });
  await expect(daniel.getByRole("button", { name: "Import 25 expenses" })).toBeVisible();
  await shot(daniel, "02-import-preview");
  await daniel.getByRole("button", { name: "Import 25 expenses" }).click();
  await expect(
    daniel.getByRole("heading", { name: "25 expenses are in the backlog" }),
  ).toBeVisible();

  await daniel.goto("/dashboard");
  await shot(daniel, "03-dashboard");

  // Step 1: each partner's commitment.
  await commit(daniel, "3400", "7000", "04-commitment");
  await commit(maria, "2000", "5000");

  // Step 2: take expenses on the board.
  await daniel.goto("/board");
  await maria.goto("/board");
  await take(daniel, "Regular expenses", "Housing › Mortgage");
  await take(daniel, "Regular expenses", "Transport › Car loan");
  await take(daniel, "Regular expenses", "Insurance › Health insurance");
  await take(daniel, "Special projects", "Travel › Summer holiday");
  await take(maria, "Regular expenses", "Food › Groceries");
  await take(maria, "Regular expenses", "Kids › School tuition");
  await take(maria, "Special projects", "Housing › Property tax");
  await expect(
    daniel
      .getByTestId("board-card")
      .filter({ hasText: "Food › Groceries" })
      .getByText("Taken by Maria"),
  ).toBeVisible({ timeout: 8_000 });
  await shot(daniel, "05-board");

  // The board on a phone: the lanes stack.
  await maria.setViewportSize({ width: 390, height: 844 });
  await maria.reload();
  await lane(maria, "Regular expenses").scrollIntoViewIfNeeded();
  await maria.evaluate(() => window.scrollBy(0, -16));
  await shot(maria, "06-board-mobile", { fromTop: false });
  await maria.setViewportSize({ width: 1280, height: 800 });

  // Both submit: the joint review opens.
  for (const page of [daniel, maria]) {
    await page.goto("/board");
    await page.getByRole("button", { name: "Submit my board" }).click();
    await page.getByRole("button", { name: "Yes, submit my board" }).click();
  }
  await expect(maria.getByText("The joint review has started")).toBeVisible();

  await daniel.goto("/review");
  await expect(daniel.getByRole("button", { name: "Approve as Daniel" })).toBeVisible();
  await shot(daniel, "07-review");

  // Both approve: the final budget.
  await maria.goto("/review");
  await maria.getByRole("button", { name: "Approve as Maria" }).click();
  await expect(maria.getByTestId("approval-B")).toHaveText(/^Maria approved\b/, {
    timeout: 20_000,
  });
  await daniel.reload();
  await daniel.getByRole("button", { name: "Approve as Daniel" }).click();
  await daniel.getByRole("link", { name: "See the final budget" }).click({ timeout: 20_000 });
  await expect(daniel).toHaveURL(/\/final$/, { timeout: 30_000 });
  await shot(daniel, "08-final");
});
