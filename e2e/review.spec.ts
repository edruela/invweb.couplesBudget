import { expect, test, type Locator, type Page } from "@playwright/test";
import { putCoupleIntoReview } from "./db";
import { createCouple, expectNoHorizontalOverflow } from "./helpers";

/**
 * The joint review with the test case from src/test/review-case.ts. Every expected amount is
 * worked out by hand in src/domain/review.test.ts; the arithmetic is repeated here.
 *
 * Commitments: Daniel $3,000/mo regular + $5,000/yr special; Maria $800/mo + $4,000/yr.
 */

/** Checks the Available, Covered and Balance cells of a summary row. */
async function expectSummary(page: Page, row: string, cells: [string, string, string]) {
  await expect(page.getByTestId(row).locator("td")).toHaveText(cells, { useInnerText: true });
}

const expense = (page: Page | Locator, name: string) =>
  page.getByRole("listitem", { name, exact: true });
const group = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

test("the couple reviews together, changes update the totals, and both approve", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { owner: daniel, partner: maria, ownerEmail, partnerEmail } = await createCouple(browser);
  const { year } = await putCoupleIntoReview(ownerEmail, partnerEmail);

  // The dashboard's step 3 leads to the review.
  await daniel.goto("/dashboard");
  await daniel.getByRole("link", { name: /Joint review/ }).click();
  await expect(daniel).toHaveURL(/\/review$/, { timeout: 30_000 });
  await expect(daniel.getByRole("heading", { name: "Joint review", level: 1 })).toBeVisible();

  // Regular, per month.
  // Daniel: Rent 1,800 + half of Groceries 450 + 30% of Internet 99.99 = 30.00 → 2,280; 720 left.
  await expectSummary(daniel, "regular-A", ["$3,000/mo", "$2,280/mo", "+$720/mo rolls over"]);
  // Maria: Electricity 150 + Groceries 450 + Fuel 200 + Internet 69.99 = 869.99; 69.99 over.
  await expectSummary(daniel, "regular-B", ["$800/mo", "$869.99/mo", "−$69.99/mo short"]);
  await expectSummary(daniel, "regular-family", [
    "$3,800/mo",
    "$3,149.99/mo",
    "+$650.01/mo unused",
  ]);
  await expect(daniel.getByTestId("regular-uncovered")).toHaveText("Not covered yet$120/mo");

  // Roll-over: Daniel 720 × 12 = 8,640; Maria is over budget, so 0.
  await expect(daniel.getByTestId("rollover-A")).toHaveText(
    "Daniel $720/mo unused × 12 = $8,640/yr",
  );
  await expect(daniel.getByTestId("rollover-B")).toHaveText(
    "Maria is $69.99/mo over budget, so nothing rolls over",
  );

  // The at-a-glance panel answers "what rolls over" and "what's left" directly.
  await expect(daniel.getByTestId("glance-rollover")).toContainText("$8,640/yr");
  await expect(daniel.getByTestId("glance-left")).toContainText("$3,138.99/yr");
  await expect(daniel.getByTestId("glance-uncovered")).toContainText("$120/mo · $700/yr");
  await expect(daniel.getByTestId("glance-regular-A")).toHaveText(
    "Daniel: unused, rolls over$720/mo",
  );
  await expect(daniel.getByTestId("glance-regular-B")).toHaveText("Maria: over budget−$69.99/mo");
  await expect(daniel.getByTestId("rollover-total")).toHaveText(
    "Adds $8,640/yr to special projects",
  );

  // Special, per year.
  // Daniel: 5,000 + 8,640 = 13,640 available; Repairs 3,000 + Gifts 500.51 + Kitchen 6,000
  // = 9,500.51 covered; 4,139.49 left.
  await expectSummary(daniel, "special-A", [
    "$13,640/yr incl. $8,640 roll-over",
    "$9,500.51/yr",
    "+$4,139.49/yr left",
  ]);
  // Maria: 4,000 available; Holiday 4,500 + Gifts 500.50 = 5,000.50; 1,000.50 over.
  await expectSummary(daniel, "special-B", ["$4,000/yr", "$5,000.50/yr", "−$1,000.50/yr short"]);
  // Family: 9,000 + 8,640 = 17,640; 14,501.01 covered; 3,138.99 left.
  await expectSummary(daniel, "special-family", [
    "$17,640/yr incl. $8,640 roll-over",
    "$14,501.01/yr",
    "+$3,138.99/yr left",
  ]);
  await expect(daniel.getByTestId("special-uncovered")).toHaveText("Not covered yet$700/yr");

  // Groups: missing-from-import and removed expenses are listed apart and don't count.
  await expect(expense(group(daniel, "Missing from import"), "Kids › Swimming")).toBeVisible();
  await expect(expense(group(daniel, "Missing from import"), "Hobbies › Boat")).toBeVisible();
  await expect(
    expense(group(daniel, `Removed from ${year}`), "Subscriptions › Magazine"),
  ).toBeVisible();
  await expect(expense(group(daniel, "Split"), "Utilities › Internet")).toContainText(
    "Daniel 30%: $30/mo · Maria 70%: $69.99/mo",
  );
  await expectNoHorizontalOverflow(daniel);

  // Daniel approves; turning the roll-over off is a change, so it clears his approval.
  await daniel.getByRole("button", { name: "Approve as Daniel" }).click();
  await expect(daniel.getByTestId("approval-A")).toHaveText(/^Daniel approved\b/);
  await daniel.getByRole("button", { name: "Roll-over on" }).click();
  await expect(daniel.getByRole("button", { name: "Roll-over off" })).toBeVisible();
  await expect(daniel.getByTestId("glance-rollover")).toContainText("Unused regular budget");
  await expect(daniel.getByTestId("glance-rollover")).toContainText("$650.01/mo");
  await expect(daniel.getByTestId("rollover-total")).toHaveCount(0);
  // Daniel 5,000 − 9,500.51 = −4,500.51.
  await expectSummary(daniel, "special-A", ["$5,000/yr", "$9,500.51/yr", "−$4,500.51/yr short"]);
  await expect(daniel.getByTestId("approval-A")).toHaveText("Daniel hasn't approved yet");
  await daniel.getByRole("button", { name: "Roll-over off" }).click();
  await expect(daniel.getByRole("button", { name: "Roll-over on" })).toBeVisible();

  // 1. Dining out (120/mo) to Daniel: covered 2,400, 600 left, roll-over 600 × 12 = 7,200.
  const dining = expense(daniel, "Leisure › Dining out");
  await dining.getByRole("button", { name: "Daniel", exact: true }).click();
  await expect(expense(group(daniel, "Daniel covers"), "Leisure › Dining out")).toBeVisible();
  await expectSummary(daniel, "regular-A", ["$3,000/mo", "$2,400/mo", "+$600/mo rolls over"]);
  await expect(daniel.getByTestId("rollover-A")).toHaveText(
    "Daniel $600/mo unused × 12 = $7,200/yr",
  );
  // 5,000 + 7,200 = 12,200 − 9,500.51 = 2,699.49.
  await expectSummary(daniel, "special-A", [
    "$12,200/yr incl. $7,200 roll-over",
    "$9,500.51/yr",
    "+$2,699.49/yr left",
  ]);

  // 2. Car maintenance (700/yr) split 60/40: Daniel 420, Maria 280.
  const car = expense(daniel, "Car › Maintenance");
  await car.getByRole("button", { name: "Split", exact: true }).click();
  await car.getByLabel("Daniel's share (%)").fill("60");
  await expect(car.getByText("Maria covers 40%")).toBeVisible();
  await car.getByRole("button", { name: "Save split" }).click();
  await expect(expense(group(daniel, "Split"), "Car › Maintenance")).toContainText(
    "Daniel 60%: $420/yr · Maria 40%: $280/yr",
  );
  // Daniel 9,500.51 + 420 = 9,920.51 → 12,200 − 9,920.51 = 2,279.49.
  await expectSummary(daniel, "special-A", [
    "$12,200/yr incl. $7,200 roll-over",
    "$9,920.51/yr",
    "+$2,279.49/yr left",
  ]);
  // Maria 5,000.50 + 280 = 5,280.50 → 4,000 − 5,280.50 = −1,280.50.
  await expectSummary(daniel, "special-B", ["$4,000/yr", "$5,280.50/yr", "−$1,280.50/yr short"]);
  // Family 9,000 + 7,200 = 16,200 − 15,201.01 = 998.99.
  await expectSummary(daniel, "special-family", [
    "$16,200/yr incl. $7,200 roll-over",
    "$15,201.01/yr",
    "+$998.99/yr left",
  ]);
  await expect(daniel.getByTestId("special-uncovered")).toHaveCount(0);

  // Daniel approves again; Maria's change in her own session clears it.
  await daniel.getByRole("button", { name: "Approve as Daniel" }).click();
  await expect(daniel.getByTestId("approval-A")).toHaveText(/^Daniel approved\b/);

  // 3. Maria removes Electricity (150/mo, hers) with a reason: covered 719.99, 80.01 left,
  //    roll-over 80.01 × 12 = 960.12.
  await maria.goto("/review");
  await expect(maria.getByTestId("approval-A")).toHaveText(/^Daniel approved\b/);
  const electricity = expense(maria, "Utilities › Electricity");
  await electricity
    .getByRole("button", { name: `Remove Utilities › Electricity from ${year}` })
    .click();
  await electricity.getByLabel("Reason (optional)").fill("Solar panels");
  await electricity.getByRole("button", { name: `Remove from ${year}` }).click();
  const removed = expense(group(maria, `Removed from ${year}`), "Utilities › Electricity");
  await expect(removed).toContainText("Reason: Solar panels");
  await expectSummary(maria, "regular-B", ["$800/mo", "$719.99/mo", "+$80.01/mo rolls over"]);
  await expect(maria.getByTestId("rollover-B")).toHaveText(
    "Maria $80.01/mo unused × 12 = $960.12/yr",
  );
  // Maria 4,000 + 960.12 = 4,960.12 − 5,280.50 = −320.38.
  await expectSummary(maria, "special-B", [
    "$4,960.12/yr incl. $960.12 roll-over",
    "$5,280.50/yr",
    "−$320.38/yr short",
  ]);
  // Family regular 3,800 − 3,119.99 = 680.01; special 9,000 + 7,200 + 960.12 = 17,160.12,
  // − 15,201.01 = 1,959.11.
  await expectSummary(maria, "regular-family", ["$3,800/mo", "$3,119.99/mo", "+$680.01/mo unused"]);
  await expectSummary(maria, "special-family", [
    "$17,160.12/yr incl. $8,160.12 roll-over",
    "$15,201.01/yr",
    "+$1,959.11/yr left",
  ]);
  await expect(maria.getByTestId("approval-A")).toHaveText("Daniel hasn't approved yet");
  await expectNoHorizontalOverflow(maria);

  // Both approve: the year is approved and the review becomes read-only.
  await maria.getByRole("button", { name: "Approve as Maria" }).click();
  await expect(maria.getByTestId("approval-B")).toHaveText(/^Maria approved\b/);
  await daniel.reload();
  await expect(daniel.getByTestId("approval-A")).toHaveText("Daniel hasn't approved yet");
  await expectSummary(daniel, "special-family", [
    "$17,160.12/yr incl. $8,160.12 roll-over",
    "$15,201.01/yr",
    "+$1,959.11/yr left",
  ]);
  await daniel.getByRole("button", { name: "Approve as Daniel" }).click();
  await expect(
    daniel.getByRole("heading", { name: `The ${year} budget is approved` }),
  ).toBeVisible();
  await expect(daniel.getByRole("button", { name: "Approve as Daniel" })).toHaveCount(0);
  await expect(daniel.getByRole("button", { name: "Restore Utilities › Electricity" })).toHaveCount(
    0,
  );
  await expectNoHorizontalOverflow(daniel);

  await maria.goto("/dashboard");
  await expect(maria.getByText("Budget approved").first()).toBeVisible();
});

test("the review stays closed until both boards are submitted", async ({ browser }) => {
  const { owner } = await createCouple(browser);
  await owner.goto("/review");
  await expect(
    owner.getByRole("heading", { name: "The joint review isn't open yet" }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(owner);
});
