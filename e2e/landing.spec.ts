import { expect, test } from "@playwright/test";
import { SPONSOR_URL } from "../src/config/project";
import { createFamilyAs, newDevice, uniqueEmail } from "./helpers";

/** The public landing page at `/` (docs/superpowers/specs/2026-11-30-landing-page-design.md). */

test("an anonymous visitor sees the landing page", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const start = page.getByRole("link", { name: "Start planning, free" }).first();
  await expect(start).toHaveAttribute("href", "/signin");
  await expect(page.getByRole("link", { name: "Sponsor on GitHub" }).first()).toHaveAttribute(
    "href",
    SPONSOR_URL,
  );
});

test("the walkthrough starts paused and can be played and paused", async ({ page }) => {
  await page.goto("/");
  const gif = page.locator('img[src*="walkthrough"]');
  await expect(page.getByRole("button", { name: "Play the walkthrough" })).toBeVisible();
  await expect(gif).toHaveCount(0);

  await page.getByRole("button", { name: "Play the walkthrough" }).click();
  await expect(gif).toBeVisible();
  await page.getByRole("button", { name: "Pause the walkthrough" }).click();
  await expect(gif).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Play the walkthrough" })).toBeVisible();
});

test("an expired session still sees the landing page", async ({ page, baseURL }) => {
  await page
    .context()
    .addCookies([{ name: "authjs.session-token", value: "bogus", url: baseURL! }]);
  await page.goto("/");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("a signed-in member goes to the dashboard", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await newDevice(browser);
  await createFamilyAs(page, uniqueEmail("landing"), "Lee", "Landing family");
  await page.goto("/");
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("no sideways scrolling on a 320 px phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(fits).toBe(true);
});
