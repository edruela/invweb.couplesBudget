import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { expect, type Browser, type Page } from "@playwright/test";
import { DEV_LINK_DIR } from "../playwright.config";

type MailKind = "signin" | "invite";

function linkFile(kind: MailKind, email: string) {
  return path.join(DEV_LINK_DIR, `${kind}-${encodeURIComponent(email)}.txt`);
}

export async function clearLink(kind: MailKind, email: string) {
  await rm(linkFile(kind, email), { force: true });
}

/** Waits for the link the dev mailer wrote to disk for this email. */
export async function readLink(kind: MailKind, email: string): Promise<string> {
  let link = "";
  await expect
    .poll(async () => (link = await readFile(linkFile(kind, email), "utf8").catch(() => "")), {
      timeout: 10_000,
    })
    .not.toBe("");
  return link;
}

/** Fills in the sign-in form on the current page and follows the magic link. */
export async function completeSignIn(page: Page, email: string) {
  await clearLink("signin", email);
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  // A cold dev server compiles the sign-in action on first use: allow it time.
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible({
    timeout: 20_000,
  });
  await page.goto(await readLink("signin", email));
}

export async function signInAs(page: Page, email: string) {
  await page.goto("/signin");
  await completeSignIn(page, email);
}

/** Signs a new user in and creates a family; ends on the dashboard. */
export async function createFamilyAs(page: Page, email: string, name: string, familyName: string) {
  await signInAs(page, email);
  await expect(page.getByRole("heading", { name: "Create your family" })).toBeVisible();
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Family name").fill(familyName);
  await page.getByRole("button", { name: "Create family" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

export function uniqueEmail(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
}

/** The page must never scroll sideways: wide content scrolls inside its own container. */
export async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, "page is wider than the viewport").toBeLessThanOrEqual(0);
}

/**
 * Two partners in one family, each in their own browser session, both ending on the dashboard.
 * Names are "Daniel" (owner, partner A) and "Maria" (partner B).
 */
export async function createCouple(browser: Browser, familyName = `Family ${Date.now()}`) {
  const ownerEmail = uniqueEmail("owner");
  const partnerEmail = uniqueEmail("partner");

  const owner = await (await browser.newContext()).newPage();
  await createFamilyAs(owner, ownerEmail, "Daniel", familyName);
  await owner.goto("/settings");
  await clearLink("invite", partnerEmail);
  await owner.getByLabel("Partner's email address").fill(partnerEmail);
  await owner.getByRole("button", { name: "Send invite" }).click();
  const inviteLink = await readLink("invite", partnerEmail);

  const partner = await (await browser.newContext()).newPage();
  await partner.goto("/signin?callbackUrl=" + encodeURIComponent(new URL(inviteLink).pathname));
  await completeSignIn(partner, partnerEmail);
  await partner.getByLabel("Your name").fill("Maria");
  await partner.getByRole("button", { name: "Join the family" }).click();
  await expect(partner).toHaveURL(/\/dashboard$/);
  await owner.goto("/dashboard");
  return { owner, partner, ownerEmail, partnerEmail, familyName };
}
