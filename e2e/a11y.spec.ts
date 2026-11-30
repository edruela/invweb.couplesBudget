import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { putCoupleIntoReview } from "./db";
import { completeSignIn, createCouple, createPasskey, uniqueEmail } from "./helpers";

/**
 * Accessibility: axe (WCAG 2 A and AA) on every screen, and a keyboard-only run through the board
 * and the joint review. Serious and critical violations fail the test.
 */

const FIXTURE = "fixtures/budget-import-template.csv";
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectAccessible(page: Page, screen: string) {
  // Let client components settle (fonts, hydration) before scanning.
  await page.waitForLoadState("networkidle");
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const blocking = results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => ({
      rule: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
    }));
  // Soft: one run reports every screen's violations.
  expect.soft(blocking, `axe violations on ${screen}`).toEqual([]);
  expect.soft(await smallTargets(page), `targets under 44px on ${screen}`).toEqual([]);
}

/**
 * Buttons and form controls must be at least 44 × 44 px (CLAUDE.md), stricter than WCAG's 24 px.
 * Links inside running text are exempt, as WCAG allows.
 */
async function smallTargets(page: Page) {
  return page.evaluate(() => {
    const selector =
      "button, [role=button], select, textarea, input:not([type=hidden]):not([type=file]), a[class*='min-h-'], nav a";
    return [...document.querySelectorAll<HTMLElement>(selector)]
      .filter((el) => el.offsetParent !== null && !el.closest("[aria-hidden=true]"))
      .map((el) => {
        const box = el.getBoundingClientRect();
        // A small checkbox or radio counts its label as part of the target.
        const label = (el as HTMLInputElement).labels?.[0]?.getBoundingClientRect();
        const width = Math.max(box.width, label?.width ?? 0);
        const height = Math.max(box.height, label?.height ?? 0);
        return { el, width, height };
      })
      .filter(({ width, height }) => width < 43.5 || height < 43.5)
      .map(({ el, width, height }) => {
        const name = el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 40) ?? "";
        return `${el.tagName.toLowerCase()} "${name}" ${Math.round(width)}×${Math.round(height)}`;
      });
  });
}

async function commit(page: Page, monthly: string, annual: string) {
  await page.goto("/commit");
  await page.getByLabel("Monthly contribution").fill(monthly);
  await page.getByLabel("Annual contribution").fill(annual);
  await page.getByRole("button", { name: "Submit commitment" }).click();
  await expect(page.getByText("Submitted", { exact: true })).toBeVisible();
}

/** Presses Tab until `target` has focus. Keyboard only: no clicks, no programmatic focus. */
async function tabTo(page: Page, target: Locator, max = 250) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
  }
  throw new Error(`could not reach ${target} with Tab`);
}

/** The element with focus must show a visible focus indicator (outline or box-shadow ring). */
async function expectVisibleFocus(page: Page) {
  const indicator = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return "none";
    const style = getComputedStyle(el);
    const outline = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
    return outline || style.boxShadow !== "none" ? "visible" : "none";
  });
  expect(indicator, "focused element has no visible focus indicator").toBe("visible");
}

const card = (page: Page, name: string) => page.getByTestId("board-card").filter({ hasText: name });
const lane = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const expense = (page: Page, name: string) => page.getByRole("listitem", { name, exact: true });

test("every screen passes axe", async ({ browser, page }) => {
  test.setTimeout(180_000);

  // Signed out.
  await page.goto("/");
  await expectAccessible(page, "landing");
  await page.getByRole("button", { name: "Play the walkthrough" }).click();
  await expectAccessible(page, "landing (walkthrough playing)");
  await page.goto("/passkeys/unsupported");
  await expectAccessible(page, "passkeys unsupported");
  await page.goto("/signin");
  await expectAccessible(page, "sign-in");

  // Signed in, creating a passkey, no family yet.
  await completeSignIn(page, uniqueEmail("a11y"), { passkey: false });
  await expectAccessible(page, "passkey setup");
  await createPasskey(page);
  await expect(page).toHaveURL(/\/onboarding$/);
  await expectAccessible(page, "onboarding");

  // A couple, through setup and planning.
  const { owner: daniel, partner: maria } = await createCouple(browser);
  await expectAccessible(daniel, "dashboard (setup)");
  await daniel.goto("/settings");
  await expectAccessible(daniel, "settings");
  // Locked session: the unlock screen.
  const unlockCookie = (await daniel.context().cookies()).find((c) => c.name === "cb_unlock")!;
  await daniel.context().clearCookies({ name: "cb_unlock" });
  await daniel.goto("/dashboard");
  await expect(daniel).toHaveURL(/\/unlock/);
  await expectAccessible(daniel, "unlock");
  await daniel.context().addCookies([unlockCookie]);
  await daniel.goto("/import");
  await expectAccessible(daniel, "import (no file yet)");
  await daniel.locator('input[type="file"]').setInputFiles(FIXTURE);
  await expect(daniel.getByRole("button", { name: "Import 25 expenses" })).toBeVisible();
  await expectAccessible(daniel, "import (preview)");
  await daniel.getByRole("button", { name: "Import 25 expenses" }).click();
  await expect(
    daniel.getByRole("heading", { name: "25 expenses are in the backlog" }),
  ).toBeVisible();
  await expectAccessible(daniel, "import (done)");

  await daniel.goto("/commit");
  await expectAccessible(daniel, "commit");
  await commit(daniel, "4,500", "8,000");
  await expectAccessible(daniel, "commit (submitted)");
  await daniel.goto("/board");
  await expect(lane(daniel, "Backlog")).toBeVisible();
  await expectAccessible(daniel, "board");
  await card(daniel, "Housing › Mortgage")
    .getByRole("button", { name: "Add to Regular expenses: Housing › Mortgage" })
    .click();
  await expect(lane(daniel, "Regular expenses").getByText("Housing › Mortgage")).toBeVisible();
  const special = lane(daniel, "Special projects");
  await special.getByRole("button", { name: "Add expense to Special projects" }).click();
  await expect(special.getByLabel("Subcategory")).toBeVisible();
  await expectAccessible(daniel, "board (card taken, add form open)");
  await commit(maria, "3,200", "9,000");
  await maria.goto("/board");
  await expect(card(maria, "Housing › Mortgage").getByText("Taken by Daniel")).toBeVisible();
  await expectAccessible(maria, "board (partner's taken card)");
  await daniel.goto("/dashboard");
  await expectAccessible(daniel, "dashboard (planning)");

  // The joint review, with the review test case (a separate family: its expenses differ).
  await maria.context().close();
  await daniel.context().close();
  const reviewCouple = await createCouple(browser);
  await putCoupleIntoReview(reviewCouple.ownerEmail, reviewCouple.partnerEmail);
  await reviewCouple.owner.goto("/review");
  await expect(
    reviewCouple.owner.getByRole("heading", { name: "Joint review", level: 1 }),
  ).toBeVisible();
  await expectAccessible(reviewCouple.owner, "review");
  const car = expense(reviewCouple.owner, "Car › Maintenance");
  await car.getByRole("button", { name: "Split", exact: true }).click();
  await expect(car.getByLabel("Daniel's share (%)")).toBeVisible();
  await expectAccessible(reviewCouple.owner, "review (split editor open)");
  await reviewCouple.owner.goto("/dashboard");
  await expectAccessible(reviewCouple.owner, "dashboard (review)");
});

test("the board works with the keyboard only", async ({ browser }) => {
  test.setTimeout(120_000);
  const { owner: daniel } = await createCouple(browser);
  await daniel.goto("/import");
  await daniel.locator('input[type="file"]').setInputFiles(FIXTURE);
  await daniel.getByRole("button", { name: "Import 25 expenses" }).click();
  await expect(
    daniel.getByRole("heading", { name: "25 expenses are in the backlog" }),
  ).toBeVisible();
  await commit(daniel, "3,200", "9,000");
  await daniel.goto("/board");
  await expect(lane(daniel, "Backlog")).toBeVisible();

  // Pick the card up by its drag handle, move it one lane right and drop it.
  const handle = card(daniel, "Utilities › Internet").getByRole("button", {
    name: "Move Utilities › Internet",
  });
  await tabTo(daniel, handle);
  await expectVisibleFocus(daniel);
  await daniel.keyboard.press("Space");
  await daniel.keyboard.press("ArrowRight");
  await daniel.keyboard.press("Space");
  await expect(lane(daniel, "Regular expenses").getByText("Utilities › Internet")).toBeVisible();
  await expect(daniel.getByTestId("meter-regular")).toContainText("$80 of $3,200/mo");

  // The Add button is the alternative to dragging: reach it and press Enter.
  const add = card(daniel, "Food › Groceries").getByRole("button", {
    name: "Add to Regular expenses: Food › Groceries",
  });
  await tabTo(daniel, add);
  await expectVisibleFocus(daniel);
  await daniel.keyboard.press("Enter");
  await expect(lane(daniel, "Regular expenses").getByText("Food › Groceries")).toBeVisible();

  // And Return sends a card back.
  const back = daniel.getByRole("button", { name: "Return Utilities › Internet to the backlog" });
  await tabTo(daniel, back);
  await daniel.keyboard.press("Enter");
  await expect(lane(daniel, "Backlog").getByText("Utilities › Internet")).toBeVisible();
});

test("the joint review works with the keyboard only", async ({ browser }) => {
  test.setTimeout(120_000);
  const { owner: daniel, ownerEmail, partnerEmail } = await createCouple(browser);
  await putCoupleIntoReview(ownerEmail, partnerEmail);
  await daniel.goto("/review");
  await expect(daniel.getByRole("heading", { name: "Joint review", level: 1 })).toBeVisible();

  // Assign Dining out to Daniel.
  const dining = expense(daniel, "Leisure › Dining out");
  const toDaniel = dining.getByRole("button", { name: "Daniel", exact: true });
  await tabTo(daniel, toDaniel);
  await expectVisibleFocus(daniel);
  await daniel.keyboard.press("Enter");
  await expect(
    daniel.getByRole("region", { name: "Daniel covers" }).getByRole("listitem", {
      name: "Leisure › Dining out",
    }),
  ).toBeVisible();

  // Split Car maintenance 60/40: Space opens the split editor, focus goes to the percentage.
  const car = expense(daniel, "Car › Maintenance");
  await tabTo(daniel, car.getByRole("button", { name: "Split", exact: true }));
  await daniel.keyboard.press("Space");
  const percent = car.getByLabel("Daniel's share (%)");
  await expect(percent).toBeFocused();
  await daniel.keyboard.press("ControlOrMeta+a");
  await daniel.keyboard.type("60");
  await expect(car.getByText("Maria covers 40%")).toBeVisible();
  await daniel.keyboard.press("Enter");
  await expect(
    daniel.getByRole("region", { name: "Split" }).getByRole("listitem", {
      name: "Car › Maintenance",
    }),
  ).toContainText("Daniel 60%: $420/yr · Maria 40%: $280/yr");
});
