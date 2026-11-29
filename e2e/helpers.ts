import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { DEV_LINK_DIR } from "../playwright.config";
import { E2E_FAMILY_PASSPHRASE } from "./db";

type MailKind = "signin" | "invite";

/**
 * The family passphrase the helpers use unless a test picks its own. The same value as
 * e2e/db.ts, which recovers family keys from the database with it.
 */
export const FAMILY_PASSPHRASE = E2E_FAMILY_PASSPHRASE;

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

// ---------- Passkeys: Chrome DevTools Protocol virtual authenticators ----------

const authenticators = new WeakMap<Page, string>();

/**
 * Gives the page a virtual platform authenticator (Touch ID-like: resident keys, user
 * verification, PRF unless `prf: false`). One per page, i.e. one per browser context here:
 * a new context is a new device.
 */
export async function addAuthenticator(page: Page, { prf = true } = {}): Promise<string> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable", { enableUI: false });
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      ctap2Version: "ctap2_1",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      hasPrf: prf,
      automaticPresenceSimulation: true,
    },
  });
  authenticators.set(page, authenticatorId);
  return authenticatorId;
}

async function ensureAuthenticator(page: Page) {
  if (!authenticators.has(page)) await addAuthenticator(page);
}

/** A new browser context ("device") with its own page and virtual authenticator. */
export async function newDevice(browser: Browser, { prf = true } = {}) {
  const context: BrowserContext = await browser.newContext();
  const page = await context.newPage();
  await addAuthenticator(page, { prf });
  return page;
}

/** On /passkeys/setup: creates the passkey and waits to move on. */
export async function createPasskey(page: Page) {
  await expect(
    page.getByRole("heading", { name: /^(Create your passkey|Add a passkey on this device)$/ }),
  ).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Create passkey" }).click();
  await expect(page).not.toHaveURL(/\/passkeys\/setup/, { timeout: 20_000 });
}

/**
 * Fills in the email form on the sign-in page and follows the magic link. A magic link always
 * leads to "create a passkey on this device"; with `passkey` (the default) that's done too.
 */
export async function completeSignIn(page: Page, email: string, { passkey = true } = {}) {
  await ensureAuthenticator(page);
  await clearLink("signin", email);
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  // A cold dev server compiles the sign-in action on first use: allow it time.
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible({
    timeout: 20_000,
  });
  await page.goto(await readLink("signin", email));
  if (passkey) await createPasskey(page);
}

export async function signInAs(page: Page, email: string, options?: { passkey?: boolean }) {
  await page.goto("/signin");
  await completeSignIn(page, email, options);
}

/** "Sign in with passkey" on the sign-in page: no typing. */
export async function signInWithPasskey(page: Page) {
  await page.goto("/signin");
  await page.getByRole("button", { name: "Sign in with passkey" }).click();
}

export async function signOut(page: Page) {
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await expect(page).toHaveURL(/\/signin\?signedOut=1$/);
}

/** Fills the "choose a family passphrase" fields on onboarding. */
export async function choosePassphrase(page: Page, passphrase = FAMILY_PASSPHRASE) {
  await page.getByLabel("Family passphrase", { exact: true }).fill(passphrase);
  await page.getByLabel("Type the passphrase again").fill(passphrase);
  await page.getByLabel("I understand a lost passphrase can't be recovered.").check();
}

/**
 * Signs a new user in (magic link → passkey) and creates a family with the family passphrase;
 * ends on the dashboard, unlocked.
 */
export async function createFamilyAs(
  page: Page,
  email: string,
  name: string,
  familyName: string,
  passphrase = FAMILY_PASSPHRASE,
) {
  await signInAs(page, email);
  await expect(page.getByRole("heading", { name: "Create your family" })).toBeVisible();
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Family name").fill(familyName);
  await choosePassphrase(page, passphrase);
  await page.getByRole("button", { name: "Create family" }).click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 20_000 });
}

/** On the invite page (signed in, passkey created): joins with the family passphrase. */
export async function joinWithPassphrase(page: Page, name: string, passphrase = FAMILY_PASSPHRASE) {
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Family passphrase").fill(passphrase);
  await page.getByRole("button", { name: "Join the family" }).click();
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
 * Two partners in one family, each in their own browser session (and device), both ending on
 * the dashboard, unlocked. Names are "Daniel" (owner, partner A) and "Maria" (partner B).
 */
export async function createCouple(browser: Browser, familyName = `Family ${Date.now()}`) {
  const ownerEmail = uniqueEmail("owner");
  const partnerEmail = uniqueEmail("partner");

  const owner = await newDevice(browser);
  await createFamilyAs(owner, ownerEmail, "Daniel", familyName);
  await owner.goto("/settings");
  await clearLink("invite", partnerEmail);
  await owner.getByLabel("Partner's email address").fill(partnerEmail);
  await owner.getByRole("button", { name: "Send invite" }).click();
  const inviteLink = await readLink("invite", partnerEmail);

  const partner = await newDevice(browser);
  await partner.goto("/signin?callbackUrl=" + encodeURIComponent(new URL(inviteLink).pathname));
  await completeSignIn(partner, partnerEmail);
  await joinWithPassphrase(partner, "Maria");
  await expect(partner).toHaveURL(/\/dashboard$/, { timeout: 20_000 });
  await owner.goto("/dashboard");
  return { owner, partner, ownerEmail, partnerEmail, familyName };
}
