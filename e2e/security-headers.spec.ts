import { expect, test, type Page, type Response } from "@playwright/test";
import { createFamilyAs, uniqueEmail } from "./helpers";

const FIXTURE = "fixtures/budget-import-template.csv";

/**
 * Every HTML page sends a strict Content-Security-Policy (ZAP rule 10038): a per-request
 * script nonce with 'strict-dynamic' instead of 'unsafe-inline', styles only from stylesheets
 * and nonced <style> elements (ZAP rule 10055), and nothing on the page trips it. CI runs these
 * against the production build; the dev server allows inline styles for hot reload.
 */

/** Collects console messages about CSP violations on this page. */
function watchCspViolations(page: Page): string[] {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text())) violations.push(message.text());
  });
  return violations;
}

function directive(csp: string, name: string): string {
  return (
    csp
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${name} `)) ?? ""
  );
}

function expectStrictPolicy(response: Response | null): string {
  expect(response, "navigation response").not.toBeNull();
  const csp = response!.headers()["content-security-policy"] ?? "";
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("object-src 'none'");
  const scripts = directive(csp, "script-src");
  expect(scripts).toMatch(/'nonce-[A-Za-z0-9+/=_-]+'/);
  expect(scripts).toContain("'strict-dynamic'");
  expect(scripts).not.toContain("'unsafe-inline'");
  if (process.env.CI) expect(directive(csp, "style-src")).not.toContain("'unsafe-inline'");
  return csp;
}

test("the landing page sends a strict CSP and runs without violations", async ({ page }) => {
  const violations = watchCspViolations(page);
  const response = await page.goto("/");
  expectStrictPolicy(response);
  // The walkthrough player is a client component: it only works if the page's scripts ran.
  await page.getByRole("button", { name: "Play the walkthrough" }).click();
  await expect(page.getByRole("button", { name: "Pause the walkthrough" })).toBeVisible();
  expect(violations).toEqual([]);
});

test("pages and static files are isolated from other sites", async ({ page, request }) => {
  const response = await page.goto("/");
  const headers = response!.headers();
  expect(headers["cross-origin-resource-policy"]).toBe("same-origin");
  expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
  const stylesheet = await page.locator('link[rel="stylesheet"]').first().getAttribute("href");
  const asset = await request.get(stylesheet!);
  expect(asset.headers()["cross-origin-resource-policy"]).toBe("same-origin");
});

test("each request gets a fresh nonce", async ({ request }) => {
  const nonceOf = async () => {
    const response = await request.get("/signin");
    return /'nonce-([^']+)'/.exec(response.headers()["content-security-policy"] ?? "")?.[1];
  };
  const first = await nonceOf();
  const second = await nonceOf();
  expect(first).toBeTruthy();
  expect(second).toBeTruthy();
  expect(first).not.toBe(second);
});

test("the sign-in page sends a strict CSP and runs without violations", async ({ page }) => {
  const violations = watchCspViolations(page);
  const response = await page.goto("/signin");
  expectStrictPolicy(response);
  await expect(page.getByRole("button", { name: "Email me a sign-in link" })).toBeVisible();
  expect(violations).toEqual([]);
});

test("signed-in family pages send a strict CSP and run without violations", async ({ page }) => {
  const violations = watchCspViolations(page);
  await createFamilyAs(page, uniqueEmail("csp"), "Daniel", `CSP family ${Date.now()}`);
  const response = await page.goto("/dashboard");
  expect(page.url()).toMatch(/\/dashboard$/);
  expectStrictPolicy(response);
  expect(violations).toEqual([]);
});

test("the planning board runs without violations, its meter included", async ({ page }) => {
  test.setTimeout(90_000);
  const violations = watchCspViolations(page);
  await createFamilyAs(page, uniqueEmail("csp-board"), "Daniel", `CSP board ${Date.now()}`);
  await page.goto("/import");
  await page.locator('input[type="file"]').setInputFiles(FIXTURE);
  await page.getByRole("button", { name: "Import 25 expenses" }).click();
  await page.goto("/commit");
  await page.getByLabel("Monthly contribution").fill("4,300");
  await page.getByLabel("Annual contribution").fill("9,000");
  await page.getByRole("button", { name: "Submit commitment" }).click();
  await expect(page.getByText("Submitted", { exact: true })).toBeVisible();

  const response = await page.goto("/board");
  expectStrictPolicy(response);
  await page.getByRole("button", { name: "Add to Regular expenses: Housing › Mortgage" }).click();
  const meter = page.getByTestId("meter-regular");
  await expect(meter).toContainText("$2,150 of $4,300/mo");
  // The bar is drawn without a style attribute, which the CSP would block.
  await expect(meter.locator("rect")).toHaveAttribute("width", "50%");
  expect(violations).toEqual([]);
});
