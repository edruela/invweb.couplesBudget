import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { testWorld } from "@/test/factories";
import { getCommitmentPage, saveCommitment } from "./commitments";
import { getDashboard } from "./dashboard";
import { ServiceError } from "./errors";
import { getFamilySettings } from "./families";
import { getImportPage } from "./imports";

const world = testWorld("commit");

afterAll(async () => {
  await world.cleanup();
  await db.$disconnect();
});

async function expectError(promise: Promise<unknown>, code: string, fields?: object) {
  await expect(promise).rejects.toSatisfy(
    (error) =>
      error instanceof ServiceError &&
      error.code === code &&
      (fields === undefined || JSON.stringify(error.fields) === JSON.stringify(fields)),
  );
}

describe("committing contributions", () => {
  it("saves a draft, updates it, and locks it on submit", async () => {
    const { owner } = await world.couple();
    expect((await getCommitmentPage(world.as(owner))).mine).toBeNull();

    await saveCommitment(world.as(owner), {
      regularMonthly: "4,000",
      specialAnnual: "",
      intent: "draft",
    });
    expect((await getCommitmentPage(world.as(owner))).mine).toEqual({
      regularMonthly: 400000,
      specialAnnual: 0,
      status: "draft",
    });

    await saveCommitment(world.as(owner), {
      regularMonthly: "$4,500",
      specialAnnual: "8000",
      intent: "submit",
    });
    const page = await getCommitmentPage(world.as(owner));
    expect(page.mine).toEqual({
      regularMonthly: 450000,
      specialAnnual: 800000,
      status: "submitted",
    });
    expect(page).toMatchObject({ editable: false, lockReason: "commitment_submitted" });

    await expectError(
      saveCommitment(world.as(owner), { regularMonthly: "1", specialAnnual: "1", intent: "draft" }),
      "commitment_submitted",
    );
    expect((await getCommitmentPage(world.as(owner))).mine?.regularMonthly).toBe(450000);
  });

  it("reports bad amounts per field and doesn't save them", async () => {
    const { owner } = await world.couple();
    await expectError(
      saveCommitment(world.as(owner), {
        regularMonthly: "lots",
        specialAnnual: "-1",
        intent: "draft",
      }),
      "invalid_input",
      { regularMonthly: "not_a_number", specialAnnual: "negative" },
    );
    await expectError(
      saveCommitment(world.as(owner), {
        regularMonthly: "",
        specialAnnual: "100",
        intent: "submit",
      }),
      "invalid_input",
      { regularMonthly: "required" },
    );
    await expectError(
      saveCommitment(world.as(owner), {
        regularMonthly: "0",
        specialAnnual: "0",
        intent: "submit",
      }),
      "invalid_input",
      { form: "both_zero" },
    );
    expect((await getCommitmentPage(world.as(owner))).mine).toBeNull();
  });

  it("is closed once the joint review starts", async () => {
    const { owner, budgetYearId } = await world.couple();
    await db.budgetYear.update({ where: { id: budgetYearId }, data: { status: "review" } });
    await expectError(
      saveCommitment(world.as(owner), { regularMonthly: "1", specialAnnual: "1", intent: "draft" }),
      "commitment_closed",
    );
    expect((await getCommitmentPage(world.as(owner))).lockReason).toBe("commitment_closed");
  });

  it("is refused for people outside the family", async () => {
    const outsider = await world.newUser("outsider");
    await expectError(getCommitmentPage(world.as(outsider)), "not_member");
    await expectError(
      saveCommitment(world.as(outsider), {
        regularMonthly: "1",
        specialAnnual: "1",
        intent: "draft",
      }),
      "not_member",
    );
  });
});

describe("privacy before the joint review", () => {
  it("never returns the other partner's amounts from any API, only their status", async () => {
    const { owner: daniel, partner: maria, budgetYearId } = await world.couple();
    // Distinctive cents so a leak is easy to spot anywhere in a response.
    await saveCommitment(world.as(daniel), {
      regularMonthly: "4,517.29",
      specialAnnual: "8,023.71",
      intent: "submit",
    });
    await saveCommitment(world.as(maria), {
      regularMonthly: "3200",
      specialAnnual: "",
      intent: "draft",
    });
    const danielValues = ["451729", "802371", "4517.29", "8023.71", "54207480", "4,517", "8,023"];

    for (const status of ["setup", "planning"] as const) {
      await db.budgetYear.update({ where: { id: budgetYearId }, data: { status } });
      const commitPage = await getCommitmentPage(world.as(maria));
      expect(commitPage.partner).toEqual({ name: "Daniel", status: "submitted" });
      expect(commitPage.mine?.regularMonthly).toBe(320000);

      const responses = JSON.stringify([
        commitPage,
        await getDashboard(world.as(maria)),
        await getFamilySettings(world.as(maria)),
        await getImportPage(world.as(maria)),
      ]);
      for (const value of danielValues) expect(responses).not.toContain(value);
    }

    // And the other way round.
    const forDaniel = JSON.stringify([
      await getCommitmentPage(world.as(daniel)),
      await getDashboard(world.as(daniel)),
    ]);
    expect(forDaniel).not.toContain("320000");
  });
});
