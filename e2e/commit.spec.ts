import { expect, test } from "@playwright/test";
import { createCouple, expectNoHorizontalOverflow } from "./helpers";

test("a partner commits contributions privately, and submitting locks them", async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const { owner, partner } = await createCouple(browser);

  // Daniel drafts, then submits.
  await owner.getByRole("link", { name: "Commit contributions" }).first().click();
  await expect(owner).toHaveURL(/\/commit$/);
  await expect(
    owner.getByRole("heading", { name: /How much will you put in for \d{4}\?/ }),
  ).toBeVisible();
  await expect(
    owner.getByText("Maria won't see these amounts until the joint review."),
  ).toBeVisible();

  await owner.getByLabel("Monthly contribution").fill("4,517.29");
  await expect(owner.getByText("× 12 months = $54,207.48 / year")).toBeVisible();
  await owner.getByRole("button", { name: "Save draft" }).click();
  await expect(owner.getByText("Draft saved")).toBeVisible();
  await expect(owner.getByText("Draft", { exact: true })).toBeVisible();

  await owner.getByLabel("Annual contribution").fill("8023.71");
  await expect(owner.getByText("$62,231.19")).toBeVisible();
  await expect(owner.getByText("$54,207.48 regular + $8,023.71 special projects")).toBeVisible();
  await expectNoHorizontalOverflow(owner);
  await owner.getByRole("button", { name: "Submit commitment" }).click();
  await expect(owner.getByText("Submitted", { exact: true })).toBeVisible();
  await expect(owner.getByLabel("Monthly contribution")).toHaveCount(0);
  await expect(owner.getByRole("button", { name: "Save draft" })).toHaveCount(0);
  await expect(owner.getByText("$4,517.29")).toBeVisible();

  await owner.goto("/dashboard");
  const danielCard = owner.getByRole("region", { name: "Daniel (you)" });
  await expect(danielCard.getByText("Contributions submitted")).toBeVisible();
  await expect(danielCard.getByText("$4,517.29")).toBeVisible();
  await expect(owner.getByText("1 of 2 submitted")).toBeVisible();

  // Maria sees that Daniel submitted, but never his amounts, not even in the page data.
  await partner.goto("/dashboard");
  await expect(
    partner.getByRole("region", { name: "Daniel" }).getByText("Contributions submitted"),
  ).toBeVisible();
  await partner.goto("/commit");
  await expect(partner.getByText("Daniel has submitted their contribution.")).toBeVisible();
  for (const path of ["/dashboard", "/commit", "/settings"]) {
    await partner.goto(path);
    const html = await partner.content();
    // Distinctive amounts, so they can't match any copy on the page.
    for (const leak of ["4,517", "4517", "451729", "54,207", "8,023", "8023", "802371", "62,231"]) {
      expect(html, `${path} leaks ${leak}`).not.toContain(leak);
    }
  }

  // Maria's bad input is explained next to the field.
  await partner.goto("/commit");
  await partner.getByLabel("Monthly contribution").fill("lots");
  await partner.getByRole("button", { name: "Save draft" }).click();
  await expect(partner.getByText("Enter a number, for example 4,500.")).toBeVisible();
  await partner.getByLabel("Monthly contribution").fill("0");
  await partner.getByLabel("Annual contribution").fill("0");
  await partner.getByRole("button", { name: "Submit commitment" }).click();
  await expect(partner.getByText("Put in an amount for at least one bucket.")).toBeVisible();
});
