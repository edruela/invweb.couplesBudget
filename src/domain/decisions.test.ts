import { describe, expect, it } from "vitest";
import { NAMES, translator, usd } from "@/test/final-helpers";
import {
  describeEvent,
  describeEvents,
  formatDecisionDate,
  type DecisionFormat,
  type ReviewEventInput,
} from "./decisions";
import { finalFormatters } from "./final-report";

const format: DecisionFormat = finalFormatters(translator("final"), NAMES, usd).decisions;
const t = translator("final.decisions");

const rent = { category: "Housing", subcategory: "Rent", bucket: "regular" as const };
const kitchen = { category: "Home", subcategory: "Kitchen", bucket: "special" as const };

let n = 0;
const event = (
  action: string,
  before: unknown,
  after: unknown,
  extra: Partial<ReviewEventInput> = {},
): ReviewEventInput => ({
  id: `e${++n}`,
  action,
  before,
  after,
  createdAt: new Date(Date.UTC(2026, 10, 28, 9, n)),
  actor: "A",
  ...extra,
});

/** The decision as the page shows it: kind, title and detail in English. */
function read(e: ReviewEventInput) {
  const d = describeEvent(e, format);
  if (!d) return null;
  return {
    kind: d.kind,
    title: t(d.title.key, d.title.values),
    detail: t(d.detail.key, d.detail.values),
  };
}

describe("describeEvent", () => {
  it("describes a change of cover: before → after", () => {
    expect(
      read(
        event(
          "assign",
          { ...rent, cover: { kind: "none" } },
          { ...rent, cover: { kind: "single", slot: "A" } },
        ),
      ),
    ).toEqual({ kind: "assigned", title: "Housing › Rent", detail: "Not covered → Daniel" });
    expect(
      read(
        event(
          "assign",
          { ...rent, cover: { kind: "single", slot: "B" } },
          { ...rent, cover: { kind: "split", percentA: 30 } },
        ),
      ),
    ).toMatchObject({ detail: "Maria → Split 30/70" });
  });

  it("describes an edited amount with the unit of its bucket", () => {
    expect(
      read(event("edit_amount", { ...rent, amount: 31000 }, { ...rent, amount: 25000 })),
    ).toEqual({
      kind: "edited",
      title: "Housing › Rent",
      detail: "$310/mo → $250/mo",
    });
    expect(
      read(event("edit_amount", { ...kitchen, amount: 700000 }, { ...kitchen, amount: 750050 })),
    ).toMatchObject({ detail: "$7,000/yr → $7,500.50/yr" });
  });

  it("describes a removal, with or without a reason", () => {
    const before = { ...rent, state: "active", cover: { kind: "none" } };
    expect(read(event("remove", before, { ...rent, state: "removed", reason: null }))).toEqual({
      kind: "removed",
      title: "Housing › Rent",
      detail: "Taken out of the budget",
    });
    expect(
      read(event("remove", before, { ...rent, state: "removed", reason: "We moved" })),
    ).toMatchObject({ detail: "Taken out of the budget. Reason: We moved" });
    expect(read(event("remove", before, { ...rent, reason: "   " }))).toMatchObject({
      detail: "Taken out of the budget",
    });
  });

  it("describes a restored expense with who covers it now", () => {
    expect(
      read(
        event(
          "restore",
          { ...rent, state: "missing_from_import" },
          {
            ...rent,
            state: "active",
            cover: { kind: "single", slot: "B" },
          },
        ),
      ),
    ).toEqual({ kind: "restored", title: "Housing › Rent", detail: "Back in the budget (Maria)" });
    expect(
      read(event("restore", { ...rent, state: "removed" }, { ...rent, state: "active" })),
    ).toMatchObject({ detail: "Back in the budget (Not covered)" });
  });

  it("describes an expense added together", () => {
    expect(
      read(
        event("add", null, { ...kitchen, amount: 600000, cover: { kind: "split", percentA: 50 } }),
      ),
    ).toEqual({
      kind: "added",
      title: "Home › Kitchen",
      detail: "New expense of $6,000/yr (Split 50/50)",
    });
  });

  it("describes the roll-over switch", () => {
    expect(read(event("rollover", { rolloverEnabled: true }, { rolloverEnabled: false }))).toEqual({
      kind: "rollover",
      title: "Unused regular budget",
      detail: "Roll-over switched off",
    });
    expect(
      read(event("rollover", { rolloverEnabled: false }, { rolloverEnabled: true })),
    ).toMatchObject({
      detail: "Roll-over switched on",
    });
  });

  it("describes an adjusted commitment for the right partner", () => {
    expect(
      read(
        event(
          "adjust_commitment",
          { slot: "B", regularMonthly: 80000, specialAnnual: 400000 },
          { slot: "B", regularMonthly: 90000, specialAnnual: 400000 },
        ),
      ),
    ).toEqual({
      kind: "commitment",
      title: "Maria's commitment",
      detail: "$800/mo and $4,000/yr → $900/mo and $4,000/yr",
    });
  });

  it("describes a reopened budget", () => {
    expect(read(event("reopen", { status: "approved" }, { status: "review" }))).toEqual({
      kind: "reopened",
      title: "The approved budget",
      detail: "Reopened for changes",
    });
  });

  it("keeps who made the change and when", () => {
    const e = event(
      "rollover",
      { rolloverEnabled: true },
      { rolloverEnabled: false },
      { actor: "B" },
    );
    expect(describeEvent(e, format)).toMatchObject({ id: e.id, actor: "B", at: e.createdAt });
  });

  it("skips unknown actions and events whose data isn't the expected shape", () => {
    expect(describeEvent(event("approve", null, null), format)).toBeNull();
    expect(
      describeEvent(event("assign", null, { ...rent, cover: { kind: "none" } }), format),
    ).toBeNull();
    expect(
      describeEvent(
        event("edit_amount", { ...rent, amount: "12" }, { ...rent, amount: 5 }),
        format,
      ),
    ).toBeNull();
    expect(describeEvent(event("rollover", {}, { rolloverEnabled: "yes" }), format)).toBeNull();
    expect(
      describeEvent(event("adjust_commitment", { slot: "C" }, { slot: "C" }), format),
    ).toBeNull();
    expect(describeEvent(event("__proto__", null, null), format)).toBeNull();
  });
});

describe("describeEvents", () => {
  it("returns readable decisions oldest first and leaves out the unreadable ones", () => {
    const late = event(
      "rollover",
      { rolloverEnabled: true },
      { rolloverEnabled: false },
      {
        createdAt: new Date(Date.UTC(2026, 10, 28, 12)),
      },
    );
    const early = event("reopen", null, null, { createdAt: new Date(Date.UTC(2026, 10, 27, 12)) });
    const broken = event("assign", {}, {});
    expect(describeEvents([late, broken, early], format).map((d) => d.id)).toEqual([
      early.id,
      late.id,
    ]);
  });
});

describe("formatDecisionDate", () => {
  it("formats the date and time in the family language", () => {
    const date = new Date(Date.UTC(2026, 10, 28, 9, 5));
    expect(formatDecisionDate(date, "en", "UTC")).toBe("Nov 28, 2026, 9:05 AM");
  });
});
