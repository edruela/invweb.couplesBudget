import { describe, expect, it } from "vitest";
import {
  annualAmount,
  boardMeters,
  budgetMeter,
  canDropInLane,
  canEditBoard,
  canRelease,
  canTake,
  categoriesOf,
  laneCards,
  laneOf,
  parseNewExpense,
  type BoardCard,
  type PlannerFacts,
} from "./board";

const planning: PlannerFacts = {
  yearStatus: "planning",
  commitmentStatus: "submitted",
  boardSubmitted: false,
};

function card(overrides: Partial<BoardCard> & Pick<BoardCard, "id">): BoardCard {
  return {
    category: "Housing",
    subcategory: overrides.id,
    bucket: "regular",
    amount: 10000,
    previousAmount: null,
    trend: null,
    isNew: false,
    takenBy: null,
    ...overrides,
  };
}

describe("budgetMeter", () => {
  it("shows what is left under 85%", () => {
    expect(budgetMeter(450000, 300000)).toEqual({
      commitment: 450000,
      allocated: 300000,
      remaining: 150000,
      percent: 67,
      barPercent: 67,
      level: "ok",
    });
  });

  it("turns amber from exactly 85% up to 100%", () => {
    expect(budgetMeter(100000, 84999).level).toBe("ok");
    expect(budgetMeter(100000, 85000).level).toBe("near");
    expect(budgetMeter(100000, 100000)).toMatchObject({ level: "near", remaining: 0 });
  });

  it("turns red above 100%, still allowed, with the overspend as a negative remainder", () => {
    expect(budgetMeter(450000, 476100)).toEqual({
      commitment: 450000,
      allocated: 476100,
      remaining: -26100,
      percent: 106,
      barPercent: 100,
      level: "over",
    });
  });

  it("handles a zero commitment", () => {
    expect(budgetMeter(0, 0)).toMatchObject({ level: "ok", percent: 0, barPercent: 0 });
    expect(budgetMeter(0, 100)).toMatchObject({ level: "over", percent: 100, remaining: -100 });
  });

  it("sums only the partner's own cards per bucket (demo numbers)", () => {
    const cards = [
      card({ id: "mortgage", amount: 215000, takenBy: "me" }),
      card({ id: "electricity", amount: 14500, takenBy: "me" }),
      card({ id: "groceries", amount: 92000, takenBy: "partner" }),
      card({ id: "fuel", amount: 24000, takenBy: null }),
      card({ id: "tax", bucket: "special", amount: 460000, takenBy: "me" }),
    ];
    const meters = boardMeters(cards, { regularMonthly: 450000, specialAnnual: 800000 });
    expect(meters.regular).toMatchObject({ allocated: 229500, remaining: 220500, level: "ok" });
    expect(meters.special).toMatchObject({ allocated: 460000, remaining: 340000, percent: 58 });
  });
});

describe("lanes", () => {
  it("puts the partner's own cards in their bucket lane and everything else in the backlog", () => {
    expect(laneOf({ bucket: "special", takenBy: "me" })).toBe("special");
    expect(laneOf({ bucket: "special", takenBy: "partner" })).toBe("backlog");
    expect(laneOf({ bucket: "regular", takenBy: null })).toBe("backlog");
  });

  it("only accepts a card in the lane matching its bucket, or the backlog", () => {
    expect(canDropInLane("regular", "regular")).toBe(true);
    expect(canDropInLane("regular", "special")).toBe(false);
    expect(canDropInLane("special", "regular")).toBe(false);
    expect(canDropInLane("special", "backlog")).toBe(true);
  });
});

describe("board rules", () => {
  const take = { userId: "me", bucket: "regular" as const, lane: "regular" as const };

  it("lets a partner edit only in planning, with a submitted commitment, before submitting", () => {
    expect(canEditBoard(planning)).toEqual({ ok: true });
    expect(canEditBoard({ ...planning, yearStatus: "setup" })).toEqual({
      ok: false,
      error: "board_closed",
    });
    expect(canEditBoard({ ...planning, yearStatus: "review" })).toMatchObject({
      error: "board_closed",
    });
    expect(canEditBoard({ ...planning, commitmentStatus: "draft" })).toMatchObject({
      error: "commitment_required",
    });
    expect(canEditBoard({ ...planning, commitmentStatus: null })).toMatchObject({
      error: "commitment_required",
    });
    expect(canEditBoard({ ...planning, boardSubmitted: true })).toMatchObject({
      error: "board_locked",
    });
  });

  it("takes a free expense into its own bucket lane only", () => {
    expect(canTake({ ...planning, ...take, ownerUserId: null, allocated: false })).toEqual({
      ok: true,
    });
    expect(
      canTake({ ...planning, ...take, lane: "special", ownerUserId: null, allocated: false }),
    ).toMatchObject({ error: "wrong_lane" });
    expect(
      canTake({ ...planning, ...take, lane: "backlog", ownerUserId: null, allocated: false }),
    ).toMatchObject({ error: "wrong_lane" });
  });

  it("gives the expense to whoever took it first", () => {
    expect(
      canTake({ ...planning, ...take, ownerUserId: "partner", allocated: true }),
    ).toMatchObject({ error: "expense_taken" });
    // A split from the review has no single owner: also taken.
    expect(canTake({ ...planning, ...take, ownerUserId: null, allocated: true })).toMatchObject({
      error: "expense_taken",
    });
    // Taking your own card again is harmless.
    expect(canTake({ ...planning, ...take, ownerUserId: "me", allocated: true })).toEqual({
      ok: true,
    });
  });

  it("releases only the partner's own expenses", () => {
    const base = { ...planning, userId: "me" };
    expect(canRelease({ ...base, ownerUserId: "me", allocated: true })).toEqual({ ok: true });
    expect(canRelease({ ...base, ownerUserId: null, allocated: false })).toEqual({ ok: true });
    expect(canRelease({ ...base, ownerUserId: "partner", allocated: true })).toMatchObject({
      error: "not_your_expense",
    });
    expect(
      canRelease({ ...base, boardSubmitted: true, ownerUserId: "me", allocated: true }),
    ).toMatchObject({ error: "board_locked" });
  });
});

describe("filters", () => {
  const cards = [
    card({ id: "Mortgage", amount: 215000, takenBy: "me" }),
    card({ id: "Groceries", category: "Food", amount: 92000, takenBy: "partner" }),
    card({ id: "Dining out", category: "Food", amount: 31000 }),
    card({ id: "Holiday", category: "Travel", bucket: "special", amount: 650000 }),
    card({ id: "Fuel", category: "Transport", amount: 24000 }),
  ];
  const names = (list: BoardCard[]) => list.map((c) => c.subcategory);

  it("orders the backlog by name with the partner's cards last", () => {
    expect(names(laneCards(cards, "backlog"))).toEqual([
      "Dining out",
      "Fuel",
      "Holiday",
      "Groceries",
    ]);
    expect(names(laneCards(cards, "regular"))).toEqual(["Mortgage"]);
    expect(laneCards(cards, "special")).toEqual([]);
  });

  it("filters by category, case-insensitively", () => {
    expect(
      names(
        laneCards(cards, "backlog", { category: "food", availability: "all", sort: "default" }),
      ),
    ).toEqual(["Dining out", "Groceries"]);
  });

  it("filters the backlog by taken or available", () => {
    const f = (availability: "available" | "taken") =>
      names(laneCards(cards, "backlog", { category: "", availability, sort: "default" }));
    expect(f("available")).toEqual(["Dining out", "Fuel", "Holiday"]);
    expect(f("taken")).toEqual(["Groceries"]);
    // Bucket lanes are not affected.
    expect(
      laneCards(cards, "regular", { category: "", availability: "available", sort: "default" }),
    ).toHaveLength(1);
  });

  it("sorts by amount per year, so monthly and yearly amounts compare fairly", () => {
    expect(annualAmount({ bucket: "regular", amount: 24000 })).toBe(288000);
    const sorted = (sort: "high" | "low") =>
      names(laneCards(cards, "backlog", { category: "", availability: "available", sort }));
    expect(sorted("high")).toEqual(["Holiday", "Dining out", "Fuel"]);
    expect(sorted("low")).toEqual(["Fuel", "Dining out", "Holiday"]);
  });

  it("lists categories once, sorted", () => {
    expect(categoriesOf([...cards, card({ id: "x", category: "food" })])).toEqual([
      "Food",
      "Housing",
      "Transport",
      "Travel",
    ]);
  });
});

describe("parseNewExpense", () => {
  const usd = { currency: "USD" };

  it("takes the bucket from the lane, or from the choice in the backlog", () => {
    expect(
      parseNewExpense(
        {
          category: " Kids ",
          subcategory: "Piano  lessons",
          amount: "$120.50",
          bucket: "",
          lane: "regular",
        },
        usd,
      ),
    ).toEqual({
      ok: true,
      expense: { category: "Kids", subcategory: "Piano lessons", bucket: "regular", amount: 12050 },
    });
    expect(
      parseNewExpense(
        {
          category: "Home",
          subcategory: "Roof",
          amount: "7500",
          bucket: "special",
          lane: "backlog",
        },
        usd,
      ),
    ).toMatchObject({ ok: true, expense: { bucket: "special", amount: 750000 } });
    // A bucket sent for a bucket lane is ignored: the lane decides.
    expect(
      parseNewExpense(
        {
          category: "Home",
          subcategory: "Roof",
          amount: "7500",
          bucket: "regular",
          lane: "special",
        },
        usd,
      ),
    ).toMatchObject({ ok: true, expense: { bucket: "special" } });
  });

  it("requires every field and an amount above zero", () => {
    expect(
      parseNewExpense(
        { category: "", subcategory: " ", amount: "", bucket: "", lane: "backlog" },
        usd,
      ),
    ).toEqual({
      ok: false,
      fields: {
        category: "required",
        subcategory: "required",
        amount: "required",
        bucket: "required",
      },
    });
    for (const amount of ["0", "-5", "lots"]) {
      expect(
        parseNewExpense(
          { category: "a", subcategory: "b", amount, bucket: "", lane: "regular" },
          usd,
        ),
      ).toEqual({ ok: false, fields: { amount: "not_above_zero" } });
    }
    expect(
      parseNewExpense(
        {
          category: "x".repeat(81),
          subcategory: "b",
          amount: "100000001",
          bucket: "",
          lane: "regular",
        },
        usd,
      ),
    ).toEqual({ ok: false, fields: { category: "too_long", amount: "too_large" } });
  });
});
