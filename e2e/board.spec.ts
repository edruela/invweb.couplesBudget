import { expect, test, type Page } from "@playwright/test";
import { createCouple, expectNoHorizontalOverflow } from "./helpers";

const FIXTURE = "fixtures/budget-import-template.csv";

const card = (page: Page, name: string) => page.getByTestId("board-card").filter({ hasText: name });
const lane = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

async function commit(page: Page, monthly: string, annual: string) {
  await page.goto("/commit");
  await page.getByLabel("Monthly contribution").fill(monthly);
  await page.getByLabel("Annual contribution").fill(annual);
  await page.getByRole("button", { name: "Submit commitment" }).click();
  await expect(page.getByText("Submitted", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Next: plan expenses" }).click();
  await expect(page).toHaveURL(/\/board$/);
  await expect(
    page.getByRole("heading", { name: "Choose the expenses you'll cover" }),
  ).toBeVisible();
}

test("two partners plan on the board: the first to take a card keeps it", async ({ browser }) => {
  test.setTimeout(120_000);
  const { owner: daniel, partner: maria } = await createCouple(browser);

  // Daniel imports the fixture and goes to the board, which first asks for his contributions.
  await daniel.goto("/import");
  await daniel.locator('input[type="file"]').setInputFiles(FIXTURE);
  await daniel.getByRole("button", { name: "Import 25 expenses" }).click();
  await daniel.getByRole("link", { name: "Plan expenses on the board" }).click();
  await expect(daniel).toHaveURL(/\/board$/);
  await expect(daniel.getByText("Submit your contributions first")).toBeVisible();

  // Distinctive amounts, so a leak can't match any copy on the page.
  await commit(daniel, "4,517.29", "8,023.71");
  await commit(maria, "3,200", "9,000");
  await expect(
    maria.getByText("Daniel can't see your amounts until the joint review"),
  ).toBeVisible();

  // Daniel takes the mortgage with its Add button. His meter updates.
  const regularMeter = daniel.getByTestId("meter-regular");
  await expect(regularMeter).toContainText("$0 of $4,517.29/mo");
  await card(daniel, "Housing › Mortgage")
    .getByRole("button", { name: "Add to Regular expenses: Housing › Mortgage" })
    .click();
  await expect(lane(daniel, "Regular expenses").getByText("Housing › Mortgage")).toBeVisible();
  await expect(regularMeter).toContainText("$2,150 of $4,517.29/mo");
  await expect(regularMeter).toContainText("$2,367.29 left");

  // Within a few seconds Maria sees it greyed out, labelled and without buttons.
  const mariasMortgage = card(maria, "Housing › Mortgage");
  await expect(mariasMortgage.getByText("Taken by Daniel")).toBeVisible({ timeout: 8_000 });
  await expect(mariasMortgage.getByRole("button")).toHaveCount(0);
  await expect(lane(maria, "Backlog").getByText("Housing › Mortgage")).toBeVisible();

  // A race: Maria's board hasn't caught up yet when Daniel takes the groceries.
  await maria.route("**/api/board", (route) => route.abort());
  await card(daniel, "Food › Groceries")
    .getByRole("button", { name: /^Add to Regular expenses: / })
    .click();
  await expect(lane(daniel, "Regular expenses").getByText("Food › Groceries")).toBeVisible();
  await expect(card(maria, "Food › Groceries").getByText("Taken by Daniel")).toHaveCount(0);

  const conflict = maria.waitForResponse((r) => r.url().endsWith("/api/board/take"));
  await card(maria, "Food › Groceries")
    .getByRole("button", { name: /^Add to Regular expenses: / })
    .click();
  expect((await conflict).status()).toBe(409);
  await expect(card(maria, "Food › Groceries").getByText("Taken by Daniel")).toBeVisible();
  await expect(
    maria.getByText("Daniel took Food › Groceries first. It stays with them."),
  ).toBeVisible();
  await expect(lane(maria, "Regular expenses").getByText("Food › Groceries")).toHaveCount(0);
  await maria.unroute("**/api/board");

  // Maria moves a card by keyboard: pick it up, move one lane right, drop it.
  await card(maria, "Utilities › Internet")
    .getByRole("button", { name: "Move Utilities › Internet" })
    .focus();
  await maria.keyboard.press("Space");
  await maria.keyboard.press("ArrowRight");
  await maria.keyboard.press("Space");
  await expect(lane(maria, "Regular expenses").getByText("Utilities › Internet")).toBeVisible();
  await expect(maria.getByTestId("meter-regular")).toContainText("$80 of $3,200/mo");

  // And returns it with the keyboard too.
  await maria.getByRole("button", { name: "Return Utilities › Internet to the backlog" }).focus();
  await maria.keyboard.press("Enter");
  await expect(lane(maria, "Backlog").getByText("Utilities › Internet")).toBeVisible();

  // Maria adds a special project in its lane: it's hers at once, and tagged New.
  const special = lane(maria, "Special projects");
  await special.getByRole("button", { name: "Add expense to Special projects" }).click();
  await special.getByLabel("Category", { exact: true }).fill("Housing");
  await special.getByLabel("Subcategory").fill("Kitchen renovation");
  await special.getByLabel("Value per year").fill("7,700");
  await special.getByRole("button", { name: "Add card" }).click();
  const kitchen = card(maria, "Housing › Kitchen renovation");
  await expect(special.getByText("Housing › Kitchen renovation")).toBeVisible();
  await expect(kitchen.getByText("New")).toBeVisible();
  await expect(maria.getByTestId("meter-special")).toContainText("$7,700 of $9,000/yr");
  await expect(maria.getByTestId("meter-special")).toContainText("Nearly full · $1,300 left");

  // A duplicate is refused with a friendly message.
  await special.getByRole("button", { name: "Add expense to Special projects" }).click();
  await special.getByLabel("Category", { exact: true }).fill("housing");
  await special.getByLabel("Subcategory").fill("MORTGAGE");
  await special.getByLabel("Value per year").fill("10");
  await special.getByRole("button", { name: "Add card" }).click();
  await expect(
    special.getByText("There's already an expense with this category and subcategory."),
  ).toBeVisible();
  await special.getByRole("button", { name: "Cancel" }).click();

  await expect(
    card(daniel, "Housing › Kitchen renovation").getByText("Taken by Maria"),
  ).toBeVisible({ timeout: 8_000 });

  // Filters.
  await daniel.getByLabel("Category", { exact: true }).selectOption({ label: "Food" });
  await expect(lane(daniel, "Backlog").getByTestId("board-card")).toHaveCount(1);
  await expect(lane(daniel, "Backlog").getByText("Food › Dining out")).toBeVisible();
  await daniel.getByRole("button", { name: "Clear filters" }).click();
  await daniel.getByLabel("Show in backlog").selectOption({ label: "Taken only" });
  await expect(lane(daniel, "Backlog").getByTestId("board-card")).toHaveCount(1);
  await daniel.getByRole("button", { name: "Clear filters" }).click();
  await expectNoHorizontalOverflow(daniel);
  await expectNoHorizontalOverflow(maria);

  // Maria never receives Daniel's amounts or totals, neither in the page nor from the API.
  await maria.reload();
  const html = await maria.content();
  const api = await (await maria.request.get("/api/board")).text();
  for (const leak of [
    "4,517",
    "4517",
    "451729",
    "8,023",
    "8023",
    "802371",
    "2,367",
    "236729",
    "1,447",
    "144729",
  ]) {
    expect(html, `page leaks ${leak}`).not.toContain(leak);
    expect(api, `API leaks ${leak}`).not.toContain(leak);
  }

  // Submitting locks the board; when both have submitted, the joint review starts.
  await daniel.getByRole("button", { name: "Submit my board" }).click();
  await daniel.getByRole("button", { name: "Yes, submit my board" }).click();
  await expect(
    daniel.getByText("Board submitted. When Maria submits too, the joint review opens."),
  ).toBeVisible();
  await expect(daniel.getByRole("button", { name: /^Return / })).toHaveCount(0);
  await expect(daniel.getByRole("button", { name: /^Add (expense )?to / })).toHaveCount(0);

  await expect(maria.getByText("Daniel has submitted their board.")).toBeVisible({
    timeout: 8_000,
  });
  await maria.getByRole("button", { name: "Submit my board" }).click();
  await maria.getByRole("button", { name: "Yes, submit my board" }).click();
  await expect(maria.getByText("The joint review has started")).toBeVisible();
  await expect(daniel.getByText("The joint review has started")).toBeVisible({ timeout: 8_000 });
});
