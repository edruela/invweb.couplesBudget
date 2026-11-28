/**
 * "Decided at the joint review": turns the review log (ReviewEvent rows) into readable entries.
 * Pure: the caller passes formatters for money, covers and names, and translates the returned
 * message keys (under `final.decisions`) with their values. No sentence is built by joining text.
 */
import { z } from "zod";
import type { Slot } from "./family";
import type { Bucket } from "./import";
import type { MinorUnits } from "./money";
import type { Cover } from "./review";

export type DecisionKind =
  "assigned" | "edited" | "removed" | "restored" | "added" | "rollover" | "commitment" | "reopened";

export interface Message {
  /** Key under `final.decisions`. */
  key: string;
  values: Record<string, string | number>;
}

export interface Decision {
  id: string;
  kind: DecisionKind;
  /** Partner who made the change; null when they're no longer in the family. */
  actor: Slot | null;
  at: Date;
  /** What changed: an expense, the roll-over, a commitment or the budget itself. */
  title: Message;
  /** Before → after, in words. */
  detail: Message;
}

export interface ReviewEventInput {
  id: string;
  action: string;
  before: unknown;
  after: unknown;
  createdAt: Date;
  actor: Slot | null;
}

export interface DecisionFormat {
  /** An amount with the unit of its bucket: "$120/mo", "$700/yr". */
  money: (minor: MinorUnits, bucket: Bucket) => string;
  /** Who covers: a partner's name, "Split 30/70" or "Not covered". */
  cover: (cover: Cover) => string;
  name: (slot: Slot) => string;
}

const slot = z.enum(["A", "B"]);
const amount = z.number().int();
const cover = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({ kind: z.literal("single"), slot }),
  z.object({ kind: z.literal("split"), percentA: z.number().int().min(0).max(100) }),
]);
const expense = z.object({
  category: z.string(),
  subcategory: z.string(),
  bucket: z.enum(["regular", "special"]),
});
const schemas = {
  assign: { before: expense.extend({ cover }), after: expense.extend({ cover }) },
  edit_amount: { before: expense.extend({ amount }), after: expense.extend({ amount }) },
  remove: {
    before: expense,
    after: expense.extend({ reason: z.string().nullable().optional() }),
  },
  restore: { before: expense, after: expense.extend({ cover: cover.optional() }) },
  add: { before: z.null().optional(), after: expense.extend({ amount, cover }) },
  rollover: {
    before: z.object({ rolloverEnabled: z.boolean() }),
    after: z.object({ rolloverEnabled: z.boolean() }),
  },
  adjust_commitment: {
    before: z.object({ slot, regularMonthly: amount, specialAnnual: amount }),
    after: z.object({ slot, regularMonthly: amount, specialAnnual: amount }),
  },
  reopen: { before: z.unknown(), after: z.unknown() },
} as const;

type Action = keyof typeof schemas;
type Parsed<A extends Action> = {
  before: z.infer<(typeof schemas)[A]["before"]>;
  after: z.infer<(typeof schemas)[A]["after"]>;
};

function parse<A extends Action>(action: A, event: ReviewEventInput): Parsed<A> | null {
  const schema = schemas[action];
  const before = schema.before.safeParse(event.before ?? null);
  const after = schema.after.safeParse(event.after ?? null);
  if (!before.success || !after.success) return null;
  return { before: before.data, after: after.data } as Parsed<A>;
}

const expenseTitle = (e: { category: string; subcategory: string }): Message => ({
  key: "expenseName",
  values: { category: e.category, subcategory: e.subcategory },
});

const message = (key: string, values: Record<string, string | number> = {}): Message => ({
  key,
  values,
});

/**
 * One review event as a readable decision, or null when the event is unknown or its data
 * doesn't have the expected shape (old or damaged rows are skipped, never shown half-built).
 */
export function describeEvent(event: ReviewEventInput, format: DecisionFormat): Decision | null {
  const base = { id: event.id, actor: event.actor, at: event.createdAt };
  const action = event.action;
  if (!Object.hasOwn(schemas, action)) return null;

  switch (action as Action) {
    case "assign": {
      const p = parse("assign", event);
      if (!p) return null;
      return {
        ...base,
        kind: "assigned",
        title: expenseTitle(p.after),
        detail: message("detail.assign", {
          before: format.cover(p.before.cover),
          after: format.cover(p.after.cover),
        }),
      };
    }
    case "edit_amount": {
      const p = parse("edit_amount", event);
      if (!p) return null;
      return {
        ...base,
        kind: "edited",
        title: expenseTitle(p.after),
        detail: message("detail.editAmount", {
          before: format.money(p.before.amount, p.before.bucket),
          after: format.money(p.after.amount, p.after.bucket),
        }),
      };
    }
    case "remove": {
      const p = parse("remove", event);
      if (!p) return null;
      const reason = p.after.reason?.trim();
      return {
        ...base,
        kind: "removed",
        title: expenseTitle(p.after),
        detail: reason ? message("detail.removeWithReason", { reason }) : message("detail.remove"),
      };
    }
    case "restore": {
      const p = parse("restore", event);
      if (!p) return null;
      return {
        ...base,
        kind: "restored",
        title: expenseTitle(p.after),
        detail: message("detail.restore", {
          cover: format.cover(p.after.cover ?? { kind: "none" }),
        }),
      };
    }
    case "add": {
      const p = parse("add", event);
      if (!p) return null;
      return {
        ...base,
        kind: "added",
        title: expenseTitle(p.after),
        detail: message("detail.add", {
          amount: format.money(p.after.amount, p.after.bucket),
          cover: format.cover(p.after.cover),
        }),
      };
    }
    case "rollover": {
      const p = parse("rollover", event);
      if (!p) return null;
      return {
        ...base,
        kind: "rollover",
        title: message("rolloverTitle"),
        detail: message(p.after.rolloverEnabled ? "detail.rolloverOn" : "detail.rolloverOff"),
      };
    }
    case "adjust_commitment": {
      const p = parse("adjust_commitment", event);
      if (!p) return null;
      return {
        ...base,
        kind: "commitment",
        title: message("commitmentTitle", { name: format.name(p.after.slot) }),
        detail: message("detail.commitment", {
          beforeRegular: format.money(p.before.regularMonthly, "regular"),
          beforeSpecial: format.money(p.before.specialAnnual, "special"),
          afterRegular: format.money(p.after.regularMonthly, "regular"),
          afterSpecial: format.money(p.after.specialAnnual, "special"),
        }),
      };
    }
    case "reopen":
      return {
        ...base,
        kind: "reopened",
        title: message("reopenTitle"),
        detail: message("detail.reopen"),
      };
  }
}

/** When a change was made, in the family language: "Nov 28, 2026, 9:15 AM". */
export function formatDecisionDate(date: Date, language: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(language, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(date);
}

/** All readable decisions, oldest first. Unknown or malformed events are left out. */
export function describeEvents(
  events: readonly ReviewEventInput[],
  format: DecisionFormat,
): Decision[] {
  return [...events]
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map((event) => describeEvent(event, format))
    .filter((d): d is Decision => d !== null);
}
