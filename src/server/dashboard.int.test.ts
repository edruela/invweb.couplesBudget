/** The dashboard against the real database. Needs Postgres running and migrated. */
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { testWorld } from "@/test/factories";
import { seedReviewCase } from "@/test/review-case";
import { getDashboard } from "./dashboard";

const world = testWorld("dashboard");

afterAll(async () => {
  await world.cleanup();
  await db.$disconnect();
});

describe("expenses taken", () => {
  it("counts only active expenses each partner covers alone", async () => {
    const couple = await world.couple();
    const ids = await seedReviewCase(db, couple);
    // A removed expense that still has an allocation (as after an import that dropped it).
    await db.allocation.create({
      data: {
        familyId: couple.familyId,
        budgetYearId: couple.budgetYearId,
        expenseId: ids.magazine,
        mode: "single",
        ownerUserId: couple.partner,
      },
    });

    const dashboard = await getDashboard(world.as(couple.owner));
    // Daniel: Rent, Repairs, Kitchen renovation. Swimming is missing from the import.
    expect(dashboard.partners[0]?.takenCount).toBe(3);
    // Maria: Electricity, Fuel, Summer holiday. Magazine was removed.
    expect(dashboard.partners[1]?.takenCount).toBe(3);
  });
});
