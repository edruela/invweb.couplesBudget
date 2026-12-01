import { expect, test, type Page, type Response } from "@playwright/test";
import { createFamilyAs, uniqueEmail } from "./helpers";

/**
 * Every HTML page sends a strict Content-Security-Policy (ZAP rule 10038): a per-request
 * script nonce with 'strict-dynamic' instead of 'unsafe-inline', and nothing on the page
 * trips it.
 */

/** Collects console messages about CSP violations on this page. */
function watchCspViolations(page: Page): string[] {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text())) violations.push(message.text());
  });
  return violations;
}

function scriptSrc(csp: string): string {
  return (
    csp
      .split(";")
      .map((directive) => directive.trim())
      .find((directive) => directive.startsWith("script-src ")) ?? ""
  );
}

function expectStrictPolicy(response: Response | null): string {
  expect(response, "navigation response").not.toBeNull();
  const csp = response!.headers()["content-security-policy"] ?? "";
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("object-src 'none'");
  const scripts = scriptSrc(csp);
  expect(scripts).toMatch(/'nonce-[A-Za-z0-9+/=_-]+'/);
  expect(scripts).toContain("'strict-dynamic'");
  expect(scripts).not.toContain("'unsafe-inline'");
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
