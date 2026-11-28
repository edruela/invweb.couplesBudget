import { expect, test } from "@playwright/test";
import { createPasskey, signInAs, uniqueEmail } from "./helpers";

test("an anonymous visitor is sent to the sign-in page", async ({ page }) => {
  for (const path of ["/", "/dashboard", "/settings", "/onboarding"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/signin(\?|$)/);
  }
  await expect(page.getByRole("heading", { name: "Sign in to Couples Budget" })).toBeVisible();
});

test("an invalid email address is rejected with a friendly message", async ({ page }) => {
  await page.goto("/signin");
  await page.getByLabel("Email address").fill("not-an-email");
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Enter a valid email address." }),
  ).toBeVisible();
});

test("a new user signs in with a magic link, creates a passkey, lands on onboarding and can sign out", async ({
  page,
}) => {
  await signInAs(page, uniqueEmail("m0"), { passkey: false });
  await expect(page.getByRole("heading", { name: "Create your passkey" })).toBeVisible();
  await createPasskey(page);
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByRole("heading", { name: "Create your family" })).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/signin\?signedOut=1$/);
  await page.goto("/onboarding");
  await expect(page).toHaveURL(/\/signin/);
});
