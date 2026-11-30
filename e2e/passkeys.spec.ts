import { expect, test, type Page } from "@playwright/test";
import {
  completeSignIn,
  createFamilyAs,
  createPasskey,
  FAMILY_PASSPHRASE,
  newDevice,
  signInWithPasskey,
  signOut,
  uniqueEmail,
} from "./helpers";

/**
 * Passkeys with PRF unlock the family budget (docs/encryption.md). Chrome's virtual
 * authenticators stand in for Touch ID / Windows Hello: one per browser context ("device").
 */

const unlockCookie = async (page: Page) =>
  (await page.context().cookies()).find((c) => c.name === "cb_unlock");

/** A new device for an existing user: magic link, then a passkey created on this device. */
async function signInOnNewDevice(page: Page, email: string) {
  await page.goto("/signin");
  await completeSignIn(page, email, { passkey: false });
  await expect(page.getByRole("heading", { name: "Add a passkey on this device" })).toBeVisible();
  await createPasskey(page);
  await expect(page).toHaveURL(/\/unlock\?next=/);
  await expect(page.getByRole("heading", { name: "Enter your family passphrase" })).toBeVisible();
}

test("signing in with a passkey unlocks the budget without typing anything", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const page = await newDevice(browser);
  await createFamilyAs(page, uniqueEmail("pk"), "Daniel", "Passkey family");
  expect(await unlockCookie(page)).toMatchObject({ httpOnly: true, sameSite: "Lax" });

  await signOut(page);
  await signInWithPasskey(page);
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { name: /Your \d{4} family budget/ })).toBeVisible();
  expect(await unlockCookie(page)).toBeTruthy();
});

test("a new device unlocks once with the passphrase, then with its passkey", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const email = uniqueEmail("device");
  const first = await newDevice(browser);
  await createFamilyAs(first, email, "Daniel", "Two devices family");

  const second = await newDevice(browser);
  await signInOnNewDevice(second, email);
  await second.getByLabel("Family passphrase").fill(FAMILY_PASSPHRASE);
  await second.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect(second).toHaveURL(/\/dashboard$/);
  expect(await unlockCookie(second)).toBeTruthy();

  // From now on this device's passkey alone is enough.
  await signOut(second);
  await signInWithPasskey(second);
  await expect(second).toHaveURL(/\/dashboard$/);

  // Settings lists both passkeys; either can be removed now.
  await second.goto("/settings");
  const passkeys = second.getByRole("region", { name: "Your passkeys" });
  await expect(passkeys.getByRole("listitem")).toHaveCount(2);
});

test("wrong passphrases explain the tries left, then pause unlocking", async ({ browser }) => {
  test.setTimeout(150_000);
  const email = uniqueEmail("lockout");
  const first = await newDevice(browser);
  await createFamilyAs(first, email, "Maria", "Lockout family");

  const second = await newDevice(browser);
  await signInOnNewDevice(second, email);
  const passphrase = second.getByLabel("Family passphrase");
  // Next's route announcer is also role=alert; read the unlock form's message only.
  const message = second
    .getByRole("alert")
    .filter({ hasNotText: /^$/ })
    .filter({
      hasText: /passphrase|tries? left|Too many/,
    });
  const unlock = second.getByRole("button", { name: "Unlock", exact: true });

  await passphrase.fill("not the family passphrase");
  await unlock.click();
  await expect(message).toContainText("That passphrase isn't right.");
  await expect(message).toContainText("4 tries left");

  for (const left of [3, 2, 1]) {
    await passphrase.fill(`still wrong ${left} times`);
    await unlock.click();
    await expect(message).toContainText(left === 1 ? "1 try left" : `${left} tries left`);
  }
  await passphrase.fill("wrong for the fifth time");
  await unlock.click();
  await expect(message).toContainText("Too many wrong passphrases.");

  // Even the right passphrase waits now.
  await passphrase.fill(FAMILY_PASSPHRASE);
  await unlock.click();
  await expect(message).toContainText("Too many wrong passphrases.");
  await expect(second).toHaveURL(/\/unlock/);
});

test("an authenticator without PRF is refused and lands on the guidance page", async ({
  browser,
}) => {
  const page = await newDevice(browser, { prf: false });
  await page.goto("/signin");
  await completeSignIn(page, uniqueEmail("noprf"), { passkey: false });
  await page.getByRole("button", { name: "Create passkey" }).click();
  await expect(page).toHaveURL(/\/passkeys\/unsupported$/);
  await expect(
    page.getByRole("heading", { name: "This passkey can't unlock your budget" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Built in and free" })).toBeVisible();
  await expect(page.getByText(/We last checked this list on/)).toBeVisible();

  // Nothing was stored: the user still has to create a passkey.
  await page.goto("/onboarding");
  await expect(page.getByRole("heading", { name: "Create your passkey" })).toBeVisible();
});

test("signing out clears the unlock cookie and locks family pages", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await newDevice(browser);
  await createFamilyAs(page, uniqueEmail("out"), "Sam", "Sign-out family");
  expect(await unlockCookie(page)).toBeTruthy();

  await signOut(page);
  expect(await unlockCookie(page)).toBeUndefined();
  await expect(page.getByText("You've signed out.", { exact: false })).toBeVisible();
  // The sign-in page must not sign the person straight back in with passkey autofill (the
  // virtual authenticator approves without asking, like some real authenticators).
  await page.waitForTimeout(2_000);
  expect(await unlockCookie(page)).toBeUndefined();
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/signin/);
});

test("a session without the unlock cookie is sent to /unlock and back", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await newDevice(browser);
  await createFamilyAs(page, uniqueEmail("relock"), "Kim", "Relock family");
  await page.context().clearCookies({ name: "cb_unlock" });

  await page.goto("/settings");
  await expect(page).toHaveURL(/\/unlock\?next=%2Fsettings$/);
  await page.getByRole("button", { name: "Unlock with passkey" }).click();
  await expect(page).toHaveURL(/\/settings$/);
});

test("a stale unlock cookie also comes back to the page that was asked for", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const page = await newDevice(browser);
  await createFamilyAs(page, uniqueEmail("stale"), "Ana", "Stale cookie family");
  // A cookie is present (so the proxy lets the request through) but no longer opens the key,
  // as after signing in on this browser in another tab.
  const cookie = (await unlockCookie(page))!;
  await page.context().addCookies([{ ...cookie, value: "stale" }]);

  await page.goto("/settings?tab=family");
  await expect(page).toHaveURL(/\/unlock\?next=%2Fsettings%3Ftab%3Dfamily$/);
  await page.getByRole("button", { name: "Unlock with passkey" }).click();
  await expect(page).toHaveURL(/\/settings\?tab=family$/);
});
