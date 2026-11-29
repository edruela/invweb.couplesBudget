/**
 * Joint review against the real database. Needs Postgres running and migrated.
 * The test case and its hand-worked totals are in src/test/review-case.ts and
 * src/domain/review.test.ts.
 */
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { readExpenses, readReviewEvents, testWorld } from "@/test/factories";
import { seedReviewCase } from "@/test/review-case";
import { getDashboard } from "./dashboard";
import { ServiceError } from "./errors";
import { decryptExpense, decryptSplit } from "./records";
import {
  addReviewExpense,
  adjustCommitment,
  approveBudget,
  assignExpense,
  editExpenseAmount,
  getReviewPage,
  removeExpense,
  restoreExpense,
  setRollover,
  withdrawApproval,
} from "./review";

const world = testWorld("review");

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

type Couple = Awaited<ReturnType<typeof world.couple>>;
/** Couples by family id and budget year id, to decrypt their rows. */
const couples = new Map<string, Couple>();

async function reviewCouple() {
  const couple = await world.couple();
  couples.set(couple.familyId, couple);
  couples.set(couple.budgetYearId, couple);
  const ids = await seedReviewCase(db, couple);
  return { ...couple, ids };
}

/** An expense row with its values (and its allocation's split) decrypted. */
async function expenseRow(id: string) {
  const row = await db.expense.findUniqueOrThrow({ where: { id }, include: { allocation: true } });
  const { crypto } = couples.get(row.familyId)!;
  return {
    ...row,
    ...decryptExpense(crypto, row),
    allocation: row.allocation && {
      ...row.allocation,
      splitPercentA: decryptSplit(crypto, row.allocation),
    },
  };
}

async function openPage(userId: string) {
  const page = await getReviewPage(world.as(userId));
  if (!page.open) throw new Error("review is not open");
  return page;
}

const events = (budgetYearId: string) => readReviewEvents(couples.get(budgetYearId)!);

describe("reading the joint review", () => {
  it("shows the test case totals and groups to both partners", async () => {
    const { owner, partner } = await reviewCouple();
    const page = await openPage(owner);
    expect(page.editable).toBe(true);
    expect(page.partners.A).toMatchObject({ name: "Daniel", isMe: true, approved: false });
    expect(page.partners.B).toMatchObject({ name: "Maria", isMe: false });

    // Hand-worked in src/domain/review.test.ts.
    expect(page.totals.regular.family).toEqual({
      available: 380000,
      covered: 314999,
      balance: 65001,
    });
    expect(page.totals.regular.B.balance).toBe(-6999);
    expect(page.totals.rollover.A.applied).toBe(864000);
    expect(page.totals.rollover.B.applied).toBe(0);
    expect(page.totals.special.family).toEqual({
      available: 1764000,
      rollover: 864000,
      covered: 1450101,
      balance: 313899,
    });

    const names = (key: string) =>
      page.groups.find((g) => g.key === key)!.rows.map((r) => r.subcategory);
    expect(names("uncovered")).toEqual(["Dining out", "Maintenance"]);
    expect(names("A")).toEqual(["Rent", "Kitchen renovation", "Repairs"]);
    expect(names("B")).toEqual(["Fuel", "Electricity", "Summer holiday"]);
    expect(names("split")).toEqual(["Groceries", "Internet", "Holidays"]);
    expect(names("removed")).toEqual(["Magazine"]);
    expect(names("missing")).toEqual(["Swimming", "Boat"]);
    const internet = page.groups.flatMap((g) => g.rows).find((r) => r.subcategory === "Internet");
    expect(internet?.shares).toEqual({ A: 3000, B: 6999 });

    expect((await openPage(partner)).totals).toEqual(page.totals);
  });

  it("stays closed, without amounts, before both partners submit", async () => {
    const { owner, partner } = await world.couple();
    for (const status of ["setup", "planning"] as const) {
      await db.budgetYear.updateMany({
        where: {
          familyId: (await db.membership.findUniqueOrThrow({ where: { userId: owner } })).familyId,
        },
        data: { status },
      });
      expect(await getReviewPage(world.as(partner))).toEqual({ open: false, year: 2027, status });
    }
  });

  it("is read-only once approved", async () => {
    const { owner, budgetYearId } = await reviewCouple();
    await db.budgetYear.update({ where: { id: budgetYearId }, data: { status: "approved" } });
    const page = await openPage(owner);
    expect(page.editable).toBe(false);
    expect(page.totals.special.family.balance).toBe(313899);
  });
});

describe("changes in the joint review", () => {
  it("assigns, splits and un-assigns, logging before and after", async () => {
    const { owner, partner, budgetYearId, ids } = await reviewCouple();

    await assignExpense(world.as(owner), {
      expenseId: ids.dining,
      cover: { kind: "single", slot: "A" },
    });
    await assignExpense(world.as(partner), {
      expenseId: ids.carMaintenance,
      cover: { kind: "split", percentA: 60 },
    });
    await assignExpense(world.as(partner), { expenseId: ids.rent, cover: { kind: "none" } });

    const page = await openPage(owner);
    // Dining out to Daniel: 2,280.00 + 120.00 = 2,400.00 covered, roll-over 600.00 × 12
    // Rent un-assigned: 2,400.00 − 1,800.00 = 600.00 covered, roll-over 2,400.00 × 12
    expect(page.totals.regular.A.covered).toBe(60000);
    expect(page.totals.rollover.A.applied).toBe(2880000);
    expect(page.totals.regular.uncovered).toBe(180000);
    // Car maintenance 60/40 of 700.00: Daniel 420.00, Maria 280.00
    expect(page.totals.special.B.covered).toBe(528050);

    const { allocation } = await expenseRow(ids.carMaintenance);
    expect(allocation).toMatchObject({ mode: "split", ownerUserId: null, splitPercentA: 60 });
    expect(await db.allocation.findUnique({ where: { expenseId: ids.rent } })).toBeNull();

    const log = await events(budgetYearId);
    expect(log.map((e) => [e.action, e.userId, e.expenseId])).toEqual([
      ["assign", owner, ids.dining],
      ["assign", partner, ids.carMaintenance],
      ["assign", partner, ids.rent],
    ]);
    expect(log[0]!.before).toMatchObject({ subcategory: "Dining out", cover: { kind: "none" } });
    expect(log[0]!.after).toMatchObject({ cover: { kind: "single", slot: "A" } });
    expect(log[1]!.after).toMatchObject({ cover: { kind: "split", percentA: 60 } });
    expect(log[2]!.before).toMatchObject({ cover: { kind: "single", slot: "A" } });
  });

  it("edits amounts, removes with a reason and restores", async () => {
    const { owner, partner, budgetYearId, ids } = await reviewCouple();

    await editExpenseAmount(world.as(owner), { expenseId: ids.fuel, amount: "$250.50" });
    await removeExpense(world.as(partner), {
      expenseId: ids.electricity,
      reason: "  Solar panels  ",
    });
    await restoreExpense(world.as(owner), { expenseId: ids.magazine });
    await restoreExpense(world.as(owner), { expenseId: ids.swimming });
    await removeExpense(world.as(owner), { expenseId: ids.boat });

    const byId = expenseRow;
    expect((await byId(ids.fuel)).amount).toBe(25050);
    expect(await byId(ids.electricity)).toMatchObject({
      state: "removed",
      removedReason: "Solar panels",
    });
    expect(await db.allocation.findUnique({ where: { expenseId: ids.electricity } })).toBeNull();
    expect(await byId(ids.magazine)).toMatchObject({ state: "active", removedReason: null });
    expect(await byId(ids.boat)).toMatchObject({ state: "removed", removedReason: null });

    const page = await openPage(owner);
    // Swimming comes back still covered by Daniel: 2,280.00 + 45.00 = 2,325.00
    expect(page.totals.regular.A.covered).toBe(232500);
    // Maria: 869.99 − 150.00 (electricity) + 50.50 (fuel 200.00 → 250.50) = 770.49
    expect(page.totals.regular.B.covered).toBe(77049);
    // Magazine comes back not covered: 120.00 + 15.00
    expect(page.totals.regular.uncovered).toBe(13500);

    const log = await events(budgetYearId);
    expect(log.map((e) => e.action)).toEqual([
      "edit_amount",
      "remove",
      "restore",
      "restore",
      "remove",
    ]);
    expect(log[0]).toMatchObject({ before: { amount: 20000 }, after: { amount: 25050 } });
    expect(log[1]).toMatchObject({
      before: { state: "active", cover: { kind: "single", slot: "B" } },
      after: { state: "removed", reason: "Solar panels" },
    });
    expect(log[3]).toMatchObject({
      before: { state: "missing_from_import" },
      after: { state: "active" },
    });
  });

  it("refuses bad amounts and changes to inactive expenses", async () => {
    const { owner, ids } = await reviewCouple();
    await expectError(
      editExpenseAmount(world.as(owner), { expenseId: ids.fuel, amount: "0" }),
      "invalid_input",
      { amount: "not_above_zero" },
    );
    await expectError(
      editExpenseAmount(world.as(owner), { expenseId: ids.fuel, amount: "lots" }),
      "invalid_input",
      { amount: "not_a_number" },
    );
    await expectError(
      assignExpense(world.as(owner), {
        expenseId: ids.magazine,
        cover: { kind: "single", slot: "A" },
      }),
      "expense_not_active",
    );
    await expectError(
      editExpenseAmount(world.as(owner), { expenseId: ids.boat, amount: "10" }),
      "expense_not_active",
    );
    await expectError(
      assignExpense(world.as(owner), {
        expenseId: ids.fuel,
        cover: { kind: "split", percentA: 100 },
      }),
      "invalid_input",
    );
  });

  it("adds an expense together, with the same uniqueness as imported ones", async () => {
    const { owner, partner, budgetYearId } = await reviewCouple();
    await addReviewExpense(world.as(partner), {
      category: " Family ",
      subcategory: "Wedding  gift",
      bucket: "special",
      amount: "1,234.56",
      cover: { kind: "split", percentA: 25 },
    });
    const addedId = (await readExpenses(couples.get(budgetYearId)!)).find(
      (e) => e.subcategory === "Wedding gift",
    )!.id;
    const added = await expenseRow(addedId);
    expect(added).toMatchObject({
      category: "Family",
      bucket: "special",
      amount: 123456,
      source: "manual",
      createdBy: partner,
      state: "active",
    });
    expect(added.allocation).toMatchObject({ mode: "split", splitPercentA: 25 });

    const page = await openPage(owner);
    // 1,234.56 × 25% = 308.64 for Daniel, 925.92 for Maria
    // Daniel special covered 9,500.51 + 308.64 = 9,809.15
    expect(page.totals.special.A.covered).toBe(980915);
    expect(page.totals.special.B.covered).toBe(500050 + 92592);

    await expectError(
      addReviewExpense(world.as(owner), {
        category: "housing",
        subcategory: "RENT",
        bucket: "regular",
        amount: "10",
        cover: { kind: "none" },
      }),
      "expense_exists",
    );
    await expectError(
      addReviewExpense(world.as(owner), {
        category: "",
        subcategory: "x".repeat(81),
        bucket: "regular",
        amount: "-5",
        cover: { kind: "none" },
      }),
      "invalid_input",
      { category: "required", subcategory: "too_long", amount: "not_above_zero" },
    );

    const log = await events(budgetYearId);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      action: "add",
      userId: partner,
      expenseId: added.id,
      after: { subcategory: "Wedding gift", amount: 123456, cover: { kind: "split" } },
    });
  });

  it("switches the roll-over and adjusts either partner's commitment", async () => {
    const { owner, partner, budgetYearId } = await reviewCouple();
    await setRollover(world.as(partner), { enabled: false });
    let page = await openPage(owner);
    expect(page.rolloverEnabled).toBe(false);
    // Hand-worked: 9,000.00 − 14,501.01 = −5,501.01
    expect(page.totals.special.family.balance).toBe(-550101);

    // Daniel raises Maria's regular commitment to 1,000.00 together with her.
    await adjustCommitment(world.as(owner), {
      slot: "B",
      regularMonthly: "1,000",
      specialAnnual: "4000",
    });
    page = await openPage(partner);
    expect(page.partners.B.commitment).toEqual({ regularMonthly: 100000, specialAnnual: 400000 });
    // 1,000.00 − 869.99 = 130.01 left (roll-over is off, so special doesn't change)
    expect(page.totals.regular.B.balance).toBe(13001);
    expect(page.totals.rollover.B).toEqual({ unusedMonthly: 13001, annual: 156012, applied: 0 });

    await expectError(
      adjustCommitment(world.as(owner), { slot: "A", regularMonthly: "", specialAnnual: "1" }),
      "invalid_input",
      { regularMonthly: "required" },
    );

    const log = await events(budgetYearId);
    expect(log.map((e) => [e.action, e.expenseId])).toEqual([
      ["rollover", null],
      ["adjust_commitment", null],
    ]);
    expect(log[0]).toMatchObject({
      before: { rolloverEnabled: true },
      after: { rolloverEnabled: false },
    });
    expect(log[1]).toMatchObject({
      before: { slot: "B", regularMonthly: 80000, specialAnnual: 400000 },
      after: { slot: "B", regularMonthly: 100000, specialAnnual: 400000 },
    });
  });
});

describe("approvals", () => {
  it("are cleared by every kind of change, but not by a change that changes nothing", async () => {
    const { owner, partner, budgetYearId, ids } = await reviewCouple();
    const approvals = () => db.approval.count({ where: { budgetYearId } });

    const changes: [string, () => Promise<unknown>][] = [
      [
        "assign",
        () =>
          assignExpense(world.as(owner), {
            expenseId: ids.dining,
            cover: { kind: "single", slot: "B" },
          }),
      ],
      [
        "split",
        () =>
          assignExpense(world.as(owner), {
            expenseId: ids.dining,
            cover: { kind: "split", percentA: 50 },
          }),
      ],
      [
        "amount",
        () => editExpenseAmount(world.as(owner), { expenseId: ids.dining, amount: "130" }),
      ],
      ["remove", () => removeExpense(world.as(owner), { expenseId: ids.dining })],
      ["restore", () => restoreExpense(world.as(owner), { expenseId: ids.dining })],
      [
        "add",
        () =>
          addReviewExpense(world.as(owner), {
            category: "Pets",
            subcategory: "Vet",
            bucket: "special",
            amount: "300",
            cover: { kind: "none" },
          }),
      ],
      ["rollover", () => setRollover(world.as(owner), { enabled: false })],
      [
        "commitment",
        () =>
          adjustCommitment(world.as(owner), {
            slot: "A",
            regularMonthly: "3100",
            specialAnnual: "5000",
          }),
      ],
    ];
    for (const [name, run] of changes) {
      await approveBudget(world.as(owner));
      await approveBudget(world.as(partner)).catch(() => undefined);
      // Partner approval may have finished the year; keep it in review for this test.
      await db.budgetYear.update({ where: { id: budgetYearId }, data: { status: "review" } });
      expect(await approvals(), name).toBe(2);
      await run();
      expect(await approvals(), name).toBe(0);
    }

    // No-op changes keep the approval and log nothing.
    await db.approval.create({
      data: {
        familyId: (await db.budgetYear.findUniqueOrThrow({ where: { id: budgetYearId } })).familyId,
        budgetYearId,
        userId: owner,
      },
    });
    const logged = (await events(budgetYearId)).length;
    await assignExpense(world.as(owner), {
      expenseId: ids.fuel,
      cover: { kind: "single", slot: "B" },
    });
    await editExpenseAmount(world.as(owner), { expenseId: ids.fuel, amount: "200.00" });
    await setRollover(world.as(owner), { enabled: false });
    await removeExpense(world.as(owner), { expenseId: ids.magazine });
    await restoreExpense(world.as(owner), { expenseId: ids.fuel });
    expect(await approvals()).toBe(1);
    expect(await events(budgetYearId)).toHaveLength(logged);
  });

  it("moves the year to approved when both approve, and then refuses changes", async () => {
    const { owner, partner, ids } = await reviewCouple();
    expect(await approveBudget(world.as(owner))).toEqual({ approved: false });
    expect((await openPage(partner)).partners.A.approved).toBe(true);
    await withdrawApproval(world.as(owner));
    expect((await openPage(partner)).partners.A.approved).toBe(false);

    await approveBudget(world.as(partner));
    expect(await approveBudget(world.as(owner))).toEqual({ approved: true });
    const page = await openPage(owner);
    expect(page.status).toBe("approved");
    expect(page.editable).toBe(false);
    expect((await getDashboard(world.as(partner))).status).toBe("approved");

    await expectError(
      assignExpense(world.as(owner), {
        expenseId: ids.dining,
        cover: { kind: "single", slot: "A" },
      }),
      "review_closed",
    );
    await expectError(setRollover(world.as(owner), { enabled: false }), "review_closed");
    await expectError(approveBudget(world.as(owner)), "review_closed");
    await expectError(withdrawApproval(world.as(owner)), "review_closed");
  });

  it("refuses every action outside the review", async () => {
    const { owner, budgetYearId, ids } = await reviewCouple();
    await db.budgetYear.update({ where: { id: budgetYearId }, data: { status: "planning" } });
    const actions = [
      () =>
        assignExpense(world.as(owner), {
          expenseId: ids.dining,
          cover: { kind: "single", slot: "A" },
        }),
      () => editExpenseAmount(world.as(owner), { expenseId: ids.dining, amount: "1" }),
      () => removeExpense(world.as(owner), { expenseId: ids.dining }),
      () => restoreExpense(world.as(owner), { expenseId: ids.magazine }),
      () =>
        addReviewExpense(world.as(owner), {
          category: "A",
          subcategory: "B",
          bucket: "regular",
          amount: "1",
          cover: { kind: "none" },
        }),
      () => setRollover(world.as(owner), { enabled: false }),
      () =>
        adjustCommitment(world.as(owner), { slot: "A", regularMonthly: "1", specialAnnual: "1" }),
      () => approveBudget(world.as(owner)),
      () => withdrawApproval(world.as(owner)),
    ];
    for (const action of actions) await expectError(action(), "review_closed");
    expect(await events(budgetYearId)).toHaveLength(0);
  });
});

describe("tenant isolation", () => {
  it("refuses people outside any family", async () => {
    const { ids } = await reviewCouple();
    const outsider = await world.newUser("outsider");
    await expectError(getReviewPage(world.as(outsider)), "not_member");
    await expectError(
      assignExpense(world.as(outsider), {
        expenseId: ids.dining,
        cover: { kind: "single", slot: "A" },
      }),
      "not_member",
    );
    await expectError(removeExpense(world.as(outsider), { expenseId: ids.dining }), "not_member");
    await expectError(setRollover(world.as(outsider), { enabled: false }), "not_member");
    await expectError(approveBudget(world.as(outsider)), "not_member");
  });

  it("never touches another family's expenses, even when their ids are sent", async () => {
    const victim = await reviewCouple();
    const attacker = await reviewCouple();
    const target = victim.ids.dining;

    await expectError(
      assignExpense(world.as(attacker.owner), {
        expenseId: target,
        cover: { kind: "single", slot: "A" },
      }),
      "expense_not_found",
    );
    await expectError(
      editExpenseAmount(world.as(attacker.owner), { expenseId: target, amount: "1" }),
      "expense_not_found",
    );
    await expectError(
      removeExpense(world.as(attacker.owner), { expenseId: target }),
      "expense_not_found",
    );
    await expectError(
      restoreExpense(world.as(attacker.partner), { expenseId: victim.ids.magazine }),
      "expense_not_found",
    );

    expect(await expenseRow(target)).toMatchObject({
      amount: 12000,
      state: "active",
    });
    expect(await db.allocation.findUnique({ where: { expenseId: target } })).toBeNull();
    expect(await events(victim.budgetYearId)).toHaveLength(0);

    // Adjusting a commitment by slot only ever reaches the attacker's own family.
    await adjustCommitment(world.as(attacker.owner), {
      slot: "B",
      regularMonthly: "1",
      specialAnnual: "1",
    });
    expect((await openPage(victim.owner)).partners.B.commitment.regularMonthly).toBe(80000);
  });
});
