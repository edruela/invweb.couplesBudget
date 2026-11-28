/**
 * The planning board against the real database: locking, lanes, permissions, submitting,
 * tenant isolation and privacy before the joint review.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { expenseBySubcategory, insertExpenses, testWorld } from "@/test/factories";
import { addExpense, getBoard, releaseExpense, submitBoard, takeExpense } from "./board";
import { saveCommitment } from "./commitments";
import { getDashboard } from "./dashboard";
import type { Actor } from "./crypto";
import { ServiceError } from "./errors";

const session = vi.hoisted(() => ({
  userId: null as string | null,
  /** Set to the test world's `as` once it exists: the signed-in user as an unlocked Actor. */
  actorOf: (userId: string): Actor => ({ userId, familyKey: null }),
}));
vi.mock("./session", () => ({
  getActor: async () => (session.userId ? session.actorOf(session.userId) : null),
  getSessionUser: async () =>
    session.userId ? { id: session.userId, email: "x@example.test", name: null } : null,
}));
// Imported after the mock so the routes see the fake session.
const { GET: getBoardRoute } = await import("@/app/api/board/route");
const { POST: takeRoute } = await import("@/app/api/board/take/route");

const world = testWorld("board");
session.actorOf = world.as;

afterAll(async () => {
  await world.cleanup();
  await db.$disconnect();
});

beforeEach(() => {
  session.userId = null;
});

async function expectError(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toSatisfy(
    (error) => error instanceof ServiceError && error.code === code,
  );
}

const ROWS = [
  { category: "Housing", subcategory: "Mortgage", bucket: "regular", amount: 215000 },
  { category: "Food", subcategory: "Groceries", bucket: "regular", amount: 92000 },
  { category: "Utilities", subcategory: "Internet", bucket: "regular", amount: 8000 },
  { category: "Travel", subcategory: "Summer holiday", bucket: "special", amount: 650000 },
  { category: "Housing", subcategory: "Property tax", bucket: "special", amount: 460000 },
] as const;

/** A couple in planning with the rows above imported. Commitments are submitted unless told not to. */
async function planningCouple(options: { commit?: boolean } = {}) {
  const couple = await world.couple();
  await db.budgetYear.update({
    where: { id: couple.budgetYearId },
    data: { status: "planning" },
  });
  const ids = await insertExpenses(
    couple,
    ROWS.map((row) => ({ ...row, previousAmount: row.amount - 1000, createdBy: couple.owner })),
  );
  const id = (subcategory: string) => ids[ROWS.findIndex((r) => r.subcategory === subcategory)]!;
  if (options.commit !== false) {
    await saveCommitment(world.as(couple.owner), {
      regularMonthly: "4,517.29",
      specialAnnual: "8,023.71",
      intent: "submit",
    });
    await saveCommitment(world.as(couple.partner), {
      regularMonthly: "3,200",
      specialAnnual: "9,000",
      intent: "submit",
    });
  }
  return { ...couple, id };
}

const takenBy = async (userId: string, expenseId: string) =>
  (await getBoard(world.as(userId))).cards.find((c) => c.id === expenseId)?.takenBy;

describe("taking and releasing", () => {
  it("gives an expense to the first partner, and refuses the second", async () => {
    const { owner, partner, id } = await planningCouple();
    await takeExpense(world.as(owner), { expenseId: id("Mortgage"), lane: "regular" });

    expect(await takenBy(owner, id("Mortgage"))).toBe("me");
    expect(await takenBy(partner, id("Mortgage"))).toBe("partner");
    await expectError(
      takeExpense(world.as(partner), { expenseId: id("Mortgage"), lane: "regular" }),
      "expense_taken",
    );
    // Taking your own card again changes nothing.
    await takeExpense(world.as(owner), { expenseId: id("Mortgage"), lane: "regular" });
    expect(await db.allocation.count({ where: { expenseId: id("Mortgage") } })).toBe(1);
  });

  it("lets only one of two simultaneous takes win", async () => {
    const { owner, partner, id } = await planningCouple();
    const results = await Promise.allSettled([
      takeExpense(world.as(owner), { expenseId: id("Groceries"), lane: "regular" }),
      takeExpense(world.as(partner), { expenseId: id("Groceries"), lane: "regular" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(ServiceError);
    expect(rejected.reason.code).toBe("expense_taken");
  });

  it("answers a conflicting take with HTTP 409 and the up-to-date board", async () => {
    const { owner, partner, id } = await planningCouple();
    await takeExpense(world.as(owner), { expenseId: id("Internet"), lane: "regular" });

    session.userId = partner;
    const response = await takeRoute(
      new Request("http://test/api/board/take", {
        method: "POST",
        body: JSON.stringify({ expenseId: id("Internet"), lane: "regular" }),
      }),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "expense_taken" });

    const ok = await takeRoute(
      new Request("http://test/api/board/take", {
        method: "POST",
        body: JSON.stringify({ expenseId: id("Groceries"), lane: "regular" }),
      }),
    );
    expect(ok.status).toBe(200);
    const board = await ok.json();
    expect(board.cards.find((c: { id: string }) => c.id === id("Groceries")).takenBy).toBe("me");

    session.userId = null;
    expect((await getBoardRoute()).status).toBe(401);
  });

  it("only accepts a card in the lane matching its bucket", async () => {
    const { owner, id } = await planningCouple();
    await expectError(
      takeExpense(world.as(owner), { expenseId: id("Mortgage"), lane: "special" }),
      "wrong_lane",
    );
    await expectError(
      takeExpense(world.as(owner), { expenseId: id("Summer holiday"), lane: "regular" }),
      "wrong_lane",
    );
    await expectError(
      takeExpense(world.as(owner), { expenseId: id("Mortgage"), lane: "backlog" }),
      "wrong_lane",
    );
    await takeExpense(world.as(owner), { expenseId: id("Summer holiday"), lane: "special" });
    expect(await takenBy(owner, id("Summer holiday"))).toBe("me");
  });

  it("lets a partner release only their own expenses during planning", async () => {
    const { owner, partner, id } = await planningCouple();
    await takeExpense(world.as(owner), { expenseId: id("Mortgage"), lane: "regular" });
    await expectError(
      releaseExpense(world.as(partner), { expenseId: id("Mortgage") }),
      "not_your_expense",
    );
    expect(await takenBy(owner, id("Mortgage"))).toBe("me");

    await releaseExpense(world.as(owner), { expenseId: id("Mortgage") });
    expect(await takenBy(owner, id("Mortgage"))).toBeNull();
    await takeExpense(world.as(partner), { expenseId: id("Mortgage"), lane: "regular" });
    expect(await takenBy(partner, id("Mortgage"))).toBe("me");
  });

  it("needs a submitted commitment before taking cards", async () => {
    const { owner, id } = await planningCouple({ commit: false });
    await expectError(
      takeExpense(world.as(owner), { expenseId: id("Mortgage"), lane: "regular" }),
      "commitment_required",
    );
    await saveCommitment(world.as(owner), {
      regularMonthly: "100",
      specialAnnual: "",
      intent: "draft",
    });
    await expectError(
      takeExpense(world.as(owner), { expenseId: id("Mortgage"), lane: "regular" }),
      "commitment_required",
    );
    const board = await getBoard(world.as(owner));
    expect(board).toMatchObject({ editable: false, lockReason: "commitment_required" });
  });

  it("only moves cards while the year is in planning", async () => {
    const { owner, budgetYearId, id } = await planningCouple();
    for (const status of ["setup", "review", "approved"] as const) {
      await db.budgetYear.update({ where: { id: budgetYearId }, data: { status } });
      await expectError(
        takeExpense(world.as(owner), { expenseId: id("Mortgage"), lane: "regular" }),
        "board_closed",
      );
    }
  });

  it("hides expenses that were removed or are missing from the import", async () => {
    const { owner, id } = await planningCouple();
    await db.expense.update({ where: { id: id("Internet") }, data: { state: "removed" } });
    await db.expense.update({
      where: { id: id("Groceries") },
      data: { state: "missing_from_import" },
    });
    const board = await getBoard(world.as(owner));
    expect(board.cards.map((c) => c.subcategory).sort()).toEqual([
      "Mortgage",
      "Property tax",
      "Summer holiday",
    ]);
    await expectError(
      takeExpense(world.as(owner), { expenseId: id("Internet"), lane: "regular" }),
      "expense_not_found",
    );
  });
});

describe("meters", () => {
  it("shows the partner's own commitment against what they took, with trends", async () => {
    const { owner, id } = await planningCouple();
    await takeExpense(world.as(owner), { expenseId: id("Mortgage"), lane: "regular" });
    await takeExpense(world.as(owner), { expenseId: id("Groceries"), lane: "regular" });
    await takeExpense(world.as(owner), { expenseId: id("Internet"), lane: "regular" });
    await takeExpense(world.as(owner), { expenseId: id("Summer holiday"), lane: "special" });
    await takeExpense(world.as(owner), { expenseId: id("Property tax"), lane: "special" });

    const board = await getBoard(world.as(owner));
    expect(board.meters?.regular).toMatchObject({
      commitment: 451729,
      allocated: 315000,
      remaining: 136729,
      level: "ok",
    });
    // 11,100 of 8,023.71: allowed but flagged.
    expect(board.meters?.special).toMatchObject({
      allocated: 1110000,
      remaining: -307629,
      level: "over",
    });
    expect(board.cards.find((c) => c.id === id("Mortgage"))).toMatchObject({
      previousAmount: 214000,
      trend: 0,
      isNew: false,
    });
  });
});

describe("adding expenses", () => {
  it("creates a card in the backlog, or creates and takes it in a bucket lane", async () => {
    const couple = await planningCouple();
    const { owner, partner } = couple;
    await addExpense(world.as(owner), {
      category: "Kids",
      subcategory: "Piano lessons",
      amount: "120",
      lane: "regular",
    });
    await addExpense(world.as(partner), {
      category: "Home",
      subcategory: "New roof",
      amount: "$7,500",
      bucket: "special",
      lane: "backlog",
    });

    const forDaniel = await getBoard(world.as(owner));
    expect(forDaniel.cards.find((c) => c.subcategory === "Piano lessons")).toMatchObject({
      bucket: "regular",
      amount: 12000,
      isNew: true,
      takenBy: "me",
    });
    expect(forDaniel.cards.find((c) => c.subcategory === "New roof")).toMatchObject({
      bucket: "special",
      amount: 750000,
      isNew: true,
      takenBy: null,
    });
    const forMaria = await getBoard(world.as(partner));
    expect(forMaria.cards.find((c) => c.subcategory === "Piano lessons")?.takenBy).toBe("partner");
    const piano = await expenseBySubcategory(couple, "Piano lessons");
    expect(piano).toMatchObject({ source: "manual", createdBy: owner });
  });

  it("refuses a category and subcategory that already exist, whatever the case", async () => {
    const { owner } = await planningCouple();
    await expectError(
      addExpense(world.as(owner), {
        category: "housing",
        subcategory: " MORTGAGE ",
        amount: "10",
        lane: "regular",
      }),
      "duplicate_expense",
    );
    await expect(
      addExpense(world.as(owner), { category: "", subcategory: "x", amount: "0", lane: "regular" }),
    ).rejects.toMatchObject({
      code: "invalid_input",
      fields: { category: "required", amount: "not_above_zero" },
    });
  });
});

describe("submitting the board", () => {
  it("locks the board, and starts the review when both partners have submitted", async () => {
    const { owner, partner, budgetYearId, id } = await planningCouple();
    await takeExpense(world.as(owner), { expenseId: id("Mortgage"), lane: "regular" });

    expect(await submitBoard(world.as(owner))).toEqual({ status: "planning" });
    const locked = await getBoard(world.as(owner));
    expect(locked).toMatchObject({
      boardSubmitted: true,
      editable: false,
      lockReason: "board_locked",
    });
    expect((await getBoard(world.as(partner))).partnerBoardSubmitted).toBe(true);
    await expectError(
      takeExpense(world.as(owner), { expenseId: id("Groceries"), lane: "regular" }),
      "board_locked",
    );
    await expectError(
      releaseExpense(world.as(owner), { expenseId: id("Mortgage") }),
      "board_locked",
    );
    await expectError(
      addExpense(world.as(owner), {
        category: "a",
        subcategory: "b",
        amount: "1",
        lane: "regular",
      }),
      "board_locked",
    );
    await expectError(submitBoard(world.as(owner)), "board_locked");

    // Maria can still plan until she submits.
    await takeExpense(world.as(partner), { expenseId: id("Groceries"), lane: "regular" });
    expect(await submitBoard(world.as(partner))).toEqual({ status: "review" });
    const year = await db.budgetYear.findUniqueOrThrow({ where: { id: budgetYearId } });
    expect(year.status).toBe("review");
    expect(await db.boardSubmission.count({ where: { budgetYearId } })).toBe(2);
  });

  it("needs a submitted commitment", async () => {
    const { owner } = await planningCouple({ commit: false });
    await expectError(submitBoard(world.as(owner)), "commitment_required");
  });
});

describe("tenant isolation", () => {
  it("refuses people outside the family", async () => {
    const { id } = await planningCouple();
    const outsider = await world.newUser("outsider");
    await expectError(getBoard(world.as(outsider)), "not_member");
    await expectError(
      takeExpense(world.as(outsider), { expenseId: id("Mortgage"), lane: "regular" }),
      "not_member",
    );
    await expectError(
      releaseExpense(world.as(outsider), { expenseId: id("Mortgage") }),
      "not_member",
    );
    await expectError(
      addExpense(world.as(outsider), {
        category: "a",
        subcategory: "b",
        amount: "1",
        lane: "backlog",
      }),
      "not_member",
    );
    await expectError(submitBoard(world.as(outsider)), "not_member");

    session.userId = outsider;
    const response = await getBoardRoute();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "not_member" });
  });

  it("never lets one family see or take another family's expenses", async () => {
    const riveras = await planningCouple();
    const others = await planningCouple();
    await expectError(
      takeExpense(world.as(others.owner), { expenseId: riveras.id("Mortgage"), lane: "regular" }),
      "expense_not_found",
    );
    await takeExpense(world.as(riveras.owner), {
      expenseId: riveras.id("Mortgage"),
      lane: "regular",
    });
    await expectError(
      releaseExpense(world.as(others.owner), { expenseId: riveras.id("Mortgage") }),
      "expense_not_found",
    );
    const theirIds = (await getBoard(world.as(others.owner))).cards.map((c) => c.id);
    expect(theirIds).not.toContain(riveras.id("Mortgage"));
    expect(theirIds).toHaveLength(ROWS.length);
    expect(await takenBy(riveras.owner, riveras.id("Mortgage"))).toBe("me");
  });
});

describe("privacy before the joint review", () => {
  it("never returns the other partner's commitment, meters or totals", async () => {
    const { owner: daniel, partner: maria, budgetYearId } = await planningCouple();
    // Two cards with distinctive amounts, so Daniel's totals are distinctive too.
    await addExpense(world.as(daniel), {
      category: "Kids",
      subcategory: "Violin",
      amount: "1,234.56",
      lane: "regular",
    });
    await addExpense(world.as(daniel), {
      category: "Kids",
      subcategory: "Chess club",
      amount: "2,345.67",
      lane: "regular",
    });
    // Daniel: commitment 4,517.29/mo and 8,023.71/yr; regular taken 3,580.23, left 937.06.
    const danielValues = [
      "451729",
      "802371",
      "4517.29",
      "8023.71",
      "358023",
      "3580.23",
      "93706",
      "937.06",
    ];

    for (const status of ["planning", "setup"] as const) {
      await db.budgetYear.update({ where: { id: budgetYearId }, data: { status } });
      const board = await getBoard(world.as(maria));
      expect(board.commitment).toMatchObject({ regularMonthly: 320000, specialAnnual: 900000 });
      expect(board.meters?.regular.allocated).toBe(0);
      // Daniel's cards show only as the expense plus the flag.
      const violin = board.cards.find((c) => c.subcategory === "Violin");
      expect(violin).toEqual({
        id: violin?.id,
        category: "Kids",
        subcategory: "Violin",
        bucket: "regular",
        amount: 123456,
        previousAmount: null,
        trend: null,
        isNew: true,
        takenBy: "partner",
      });

      session.userId = maria;
      const route = await (await getBoardRoute()).text();
      const responses = JSON.stringify([board, await getDashboard(world.as(maria))]) + route;
      for (const value of danielValues) expect(responses).not.toContain(value);
    }
  });
});
