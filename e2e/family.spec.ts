import { expect, test } from "@playwright/test";
import {
  clearLink,
  expectNoHorizontalOverflow,
  completeSignIn,
  createFamilyAs,
  joinWithPassphrase,
  newDevice,
  readLink,
  signInAs,
  uniqueEmail,
} from "./helpers";

test("two partners form a family, and a third user can't join or read it", async ({ browser }) => {
  // Three sign-ins on a dev server take about 35 s, just over the default 30 s.
  test.setTimeout(90_000);
  const ownerEmail = uniqueEmail("owner");
  const partnerEmail = uniqueEmail("partner");
  const intruderEmail = uniqueEmail("intruder");
  const familyName = `Family ${Date.now()}`;

  // The owner creates the family and invites the partner.
  const owner = await newDevice(browser);
  await createFamilyAs(owner, ownerEmail, "Daniel", familyName);
  await expect(owner.getByRole("heading", { name: /Your \d{4} family budget/ })).toBeVisible();
  await expect(owner.getByText("Waiting for your partner")).toBeVisible();

  await owner.getByRole("link", { name: "Invite your partner" }).click();
  await expect(owner).toHaveURL(/\/settings#partners$/);
  await clearLink("invite", partnerEmail);
  await owner.getByLabel("Partner's email address").fill(partnerEmail);
  await owner.getByRole("button", { name: "Send invite" }).click();
  await expect(owner.getByText(`Invite sent to ${partnerEmail}`).first()).toBeVisible();
  const inviteLink = await readLink("invite", partnerEmail);

  // The partner opens the invite, signs in, creates a passkey and joins as partner B with the
  // family passphrase.
  const partner = await newDevice(browser);
  await partner.goto(inviteLink);
  await expect(partner.getByRole("heading", { name: "Join Daniel's family" })).toBeVisible();
  await expect(partner.getByText("Daniel invited you")).toBeVisible();
  await partner.getByRole("link", { name: "Sign in to accept" }).click();
  await completeSignIn(partner, partnerEmail);
  await expect(partner.getByRole("heading", { name: "Join Daniel's family" })).toBeVisible();
  await expect(partner.getByText("Ask Daniel for the family passphrase.")).toBeVisible();
  await joinWithPassphrase(partner, "Maria");
  await expect(partner).toHaveURL(/\/dashboard$/);
  await expect(partner.getByText(new RegExp(`${familyName} · \\d{4}`))).toBeVisible();
  await expect(partner.getByRole("heading", { name: "Maria (you)" })).toBeVisible();
  await expectNoHorizontalOverflow(partner);
  await expect(
    partner.getByText("Daniel's amounts stay private until the joint review.", { exact: false }),
  ).toBeVisible();

  // The owner sees the partner, and settings are shared.
  await owner.goto("/dashboard");
  await expect(owner.getByRole("heading", { name: "Maria", exact: true })).toBeVisible();
  await owner.goto("/settings");
  await expect(owner.getByText("Family owner")).toBeVisible();
  await expect(owner.getByText(partnerEmail)).toBeVisible();
  await owner.getByLabel("Currency").selectOption("EUR");
  await expect(owner.getByText("Example: €1,234.50")).toBeVisible();
  await owner.getByRole("button", { name: "Save settings" }).click();
  await expect(owner.getByText("Saved for both partners")).toBeVisible();
  await partner.goto("/settings");
  await expect(partner.getByLabel("Currency")).toHaveValue("EUR");
  await expect(partner.getByText("Only the family owner can invite a partner.")).toHaveCount(0);

  // A third user can't use the invite, and every family route sends them to onboarding.
  const intruder = await (await browser.newContext()).newPage();
  await signInAs(intruder, intruderEmail);
  await intruder.goto(inviteLink);
  await expect(intruder.getByRole("alert").filter({ hasText: "already been used" })).toBeVisible();
  await expect(intruder.getByRole("button", { name: "Join the family" })).toHaveCount(0);
  for (const path of ["/dashboard", "/settings"]) {
    await intruder.goto(path);
    await expect(intruder).toHaveURL(/\/onboarding$/);
  }
  await expect(intruder.getByText(familyName)).toHaveCount(0);
});

test("an invite can only be accepted by the invited email address", async ({ browser }) => {
  const ownerEmail = uniqueEmail("owner");
  const partnerEmail = uniqueEmail("partner");

  const owner = await (await browser.newContext()).newPage();
  await createFamilyAs(owner, ownerEmail, "Alex", `Family ${Date.now()}`);
  await owner.goto("/settings");
  await clearLink("invite", partnerEmail);
  await owner.getByLabel("Partner's email address").fill(partnerEmail);
  await owner.getByRole("button", { name: "Send invite" }).click();
  const inviteLink = await readLink("invite", partnerEmail);

  const stranger = await (await browser.newContext()).newPage();
  await signInAs(stranger, uniqueEmail("stranger"));
  await stranger.goto(inviteLink);
  await expect(
    stranger.getByRole("alert").filter({ hasText: "for a different email address" }),
  ).toBeVisible();
  await expect(stranger.getByRole("button", { name: "Join the family" })).toHaveCount(0);
});
