/**
 * The final budget against the real database: the same totals as the joint review, exports that
 * match the page, reopening, and refusals for outsiders and budgets that aren't approved.
 * The test case and its hand-worked totals are in src/test/review-case.ts.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildFinalCsv } from "@/domain/final-csv";
import { buildFinalReport } from "@/domain/final-report";
import { reviewTotals } from "@/domain/review";
import { parseCsv } from "@/domain/csv";
import { db } from "@/lib/db";
import { readReviewEvents, testWorld } from "@/test/factories";
import { NAMES, translator, usd } from "@/test/final-helpers";
import { pdfText } from "@/test/pdf-text";
import { CASE_COMMITMENTS, CASE_EXPENSES, seedReviewCase } from "@/test/review-case";
import type { Actor } from "./crypto";
import { ServiceError } from "./errors";
import { getFinalPage, reopenBudget, requireFinalData } from "./final";
import { renderReportPdf } from "./final-pdf";
import {
  approveBudget,
  editExpenseAmount,
  getReviewPage,
  removeExpense,
  restoreExpense,
} from "./review";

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
// The routes translate with next-intl's request config, which needs Next.js: use the real
// English messages directly instead.
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const messages = (await import("../../messages/en.json")).default;
  return {
    getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) =>
      createTranslator({ locale, messages, namespace: namespace as never }),
  };
});
// Imported after the mocks so the routes see the fake session.
const { GET: csvRoute } = await import("@/app/api/final/export.csv/route");
const { GET: pdfRoute } = await import("@/app/api/final/export.pdf/route");

const world = testWorld("final");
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

/** A couple in the joint review with the test case, a few logged changes, both approved. */
async function approvedCouple() {
  const couple = await world.couple();
  const ids = await seedReviewCase(db, couple);
  await editExpenseAmount(world.as(couple.partner), { expenseId: ids.dining, amount: "150" });
  await editExpenseAmount(world.as(couple.owner), { expenseId: ids.dining, amount: "120" });
  // The magazine starts removed without a reason: bring it back, then remove it with one.
  await restoreExpense(world.as(couple.owner), { expenseId: ids.magazine });
  await removeExpense(world.as(couple.owner), {
    expenseId: ids.magazine,
    reason: "We read it online",
  });
  await approveBudget(world.as(couple.owner));
  await approveBudget(world.as(couple.partner));
  return { ...couple, ids };
}

async function openFinal(userId: string) {
  const page = await getFinalPage(world.as(userId));
  if (!page.open) throw new Error("final budget is not open");
  return page;
}

const cents = (s: string | undefined) => Math.round(Number(s) * 100);

describe("the final budget", () => {
  it("shows the joint review's totals and lists to both partners", async () => {
    const { owner, partner } = await approvedCouple();
    const page = await openFinal(owner);

    const expected = reviewTotals({
      commitments: CASE_COMMITMENTS,
      expenses: CASE_EXPENSES.map((x) => ({ ...x, id: x.key })),
      rolloverEnabled: true,
    });
    expect(page.budget.totals).toEqual(expected);
    const review = await getReviewPage(world.as(owner));
    expect(review.open && review.totals).toEqual(page.budget.totals);

    expect(page.year).toBe(2027);
    expect(page.partners.A).toMatchObject({ name: "Daniel", approved: true });
    expect(page.partners.B).toMatchObject({ name: "Maria", approved: true });
    expect(page.budget.partners.A.regularTotal).toBe(228000);
    expect(page.budget.partners.B.regularTotal).toBe(86999);
    expect(page.budget.removed.map((e) => [e.subcategory, e.removedReason])).toEqual([
      ["Magazine", "We read it online"],
    ]);
    expect(page.events.map((e) => [e.action, e.actor])).toEqual([
      ["edit_amount", "B"],
      ["edit_amount", "A"],
      ["restore", "A"],
      ["remove", "A"],
    ]);

    const other = await openFinal(partner);
    expect(other.budget).toEqual(page.budget);
  });

  it("stays closed until the budget is approved", async () => {
    const couple = await world.couple();
    await seedReviewCase(db, couple);
    await approveBudget(world.as(couple.owner));
    expect(await getFinalPage(world.as(couple.owner))).toEqual({
      open: false,
      year: 2027,
      status: "review",
    });
    await expectError(requireFinalData(world.as(couple.partner)), "budget_not_approved");
    await expectError(reopenBudget(world.as(couple.owner)), "budget_not_approved");
  });

  it("is refused to someone outside any family", async () => {
    await approvedCouple();
    const outsider = await world.newUser("outsider-a");
    await expectError(getFinalPage(world.as(outsider)), "not_member");
    await expectError(requireFinalData(world.as(outsider)), "not_member");
    await expectError(reopenBudget(world.as(outsider)), "not_member");
  });

  it("never shows another family's budget", async () => {
    const first = await approvedCouple();
    const second = await world.couple("Other family");
    const ids = await seedReviewCase(db, second);
    await editExpenseAmount(world.as(second.owner), { expenseId: ids.rent, amount: "2000" });
    await approveBudget(world.as(second.owner));
    await approveBudget(world.as(second.partner));

    const mine = await openFinal(first.owner);
    const theirs = await openFinal(second.owner);
    const firstIds = new Set(Object.values(first.ids));
    expect(mine.budget.expenses.every((e) => firstIds.has(e.id))).toBe(true);
    expect(theirs.budget.expenses.some((e) => firstIds.has(e.id))).toBe(false);
    expect(mine.budget.totals.regular.A.covered).toBe(228000);
    expect(theirs.budget.totals.regular.A.covered).toBe(248000);
    expect(mine.events).toHaveLength(4);
    expect(theirs.events).toHaveLength(1);
  });
});

describe("exports", () => {
  it("the CSV and the PDF carry the same totals as the page", async () => {
    const { owner } = await approvedCouple();
    const data = await requireFinalData(world.as(owner));
    const { totals } = data.budget;

    const rows = parseCsv(
      buildFinalCsv(data.budget, { t: translator("final.export"), names: NAMES, currency: "USD" }),
    ).map((r) => r.fields);
    for (const bucket of ["regular", "special"] as const) {
      const label = bucket === "regular" ? "Regular" : "Special project";
      for (const [who, name] of [
        ["A", "Daniel"],
        ["B", "Maria"],
        ["family", "Family"],
      ] as const) {
        const row = rows.find((r) => r[0] === "Totals" && r[1] === name && r[2] === label)!;
        expect([cents(row[3]), cents(row[4]), cents(row[5])]).toEqual([
          totals[bucket][who].available,
          totals[bucket][who].covered,
          totals[bucket][who].balance,
        ]);
      }
    }

    const blocks = buildFinalReport({
      year: data.year,
      familyName: data.familyName,
      names: NAMES,
      budget: data.budget,
      events: data.events,
      t: translator("final"),
      money: usd,
      dateTime: () => "today",
    });
    const drawn = pdfText(
      await renderReportPdf(blocks, {
        title: "t",
        language: "en",
        footer: () => "",
      }),
    ).join("\n");
    for (const value of [
      totals.regular.family.covered,
      totals.special.family.available,
      totals.special.family.covered,
      totals.special.A.rollover,
    ]) {
      expect(drawn).toContain(usd(value));
    }
    expect(drawn).toContain("$150/mo -> $120/mo");
  });

  it("the routes return the files to a partner of an approved budget", async () => {
    const { partner } = await approvedCouple();
    const data = await requireFinalData(world.as(partner));
    session.userId = partner;

    const csv = await csvRoute();
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(csv.headers.get("content-disposition")).toBe('attachment; filename="budget-2027.csv"');
    const bytes = new Uint8Array(await csv.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes);
    const family = parseCsv(text)
      .map((r) => r.fields)
      .find((r) => r[0] === "Totals" && r[1] === "Family" && r[2] === "Regular")!;
    expect(cents(family[4])).toBe(data.budget.totals.regular.family.covered);

    const pdf = await pdfRoute();
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    const pdfBytes = new Uint8Array(await pdf.arrayBuffer());
    expect(Buffer.from(pdfBytes.slice(0, 5)).toString("latin1")).toBe("%PDF-");
    expect(pdfText(pdfBytes).join("\n")).toContain(usd(data.budget.totals.special.family.covered));
  });

  it("the routes refuse: 401 signed out, 403 outsider, 409 not approved", async () => {
    const couple = await world.couple();
    await seedReviewCase(db, couple);
    const outsider = await world.newUser("outsider-b");

    for (const route of [csvRoute, pdfRoute]) {
      session.userId = null;
      expect((await route()).status).toBe(401);
      session.userId = outsider;
      const forbidden = await route();
      expect(forbidden.status).toBe(403);
      expect(await forbidden.json()).toEqual({ error: "not_member" });
      session.userId = couple.owner;
      const conflict = await route();
      expect(conflict.status).toBe(409);
      expect(await conflict.json()).toEqual({ error: "budget_not_approved" });
    }
  });
});

describe("reopening", () => {
  it("moves the year back to review, clears both approvals and logs it", async () => {
    const couple = await approvedCouple();
    const { owner, partner, budgetYearId } = couple;
    await reopenBudget(world.as(partner));

    const year = await db.budgetYear.findUniqueOrThrow({ where: { id: budgetYearId } });
    expect(year.status).toBe("review");
    expect(await db.approval.count({ where: { budgetYearId } })).toBe(0);
    const last = (await readReviewEvents(couple)).at(-1);
    expect(last).toMatchObject({
      action: "reopen",
      userId: partner,
      expenseId: null,
      before: { status: "approved" },
      after: { status: "review" },
    });

    const review = await getReviewPage(world.as(owner));
    expect(review.open && review.editable).toBe(true);
    expect(await getFinalPage(world.as(owner))).toEqual({
      open: false,
      year: 2027,
      status: "review",
    });
    // Reopening twice is refused: it's no longer approved.
    await expectError(reopenBudget(world.as(owner)), "budget_not_approved");
  });

  it("lets only one of two simultaneous reopens through", async () => {
    const { owner, partner, budgetYearId } = await approvedCouple();
    const results = await Promise.allSettled([
      reopenBudget(world.as(owner)),
      reopenBudget(world.as(partner)),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.reviewEvent.count({ where: { budgetYearId, action: "reopen" } })).toBe(1);
  });

  it("can be approved again afterwards, and the reopen shows in the decisions", async () => {
    const { owner, partner } = await approvedCouple();
    await reopenBudget(world.as(owner));
    await approveBudget(world.as(owner));
    await approveBudget(world.as(partner));
    const page = await openFinal(partner);
    expect(page.events.at(-1)).toMatchObject({ action: "reopen", actor: "A" });
  });

  it("doesn't touch another family", async () => {
    const first = await approvedCouple();
    const second = await approvedCouple();
    await reopenBudget(world.as(first.owner));
    const other = await db.budgetYear.findUniqueOrThrow({ where: { id: second.budgetYearId } });
    expect(other.status).toBe("approved");
    expect(await db.approval.count({ where: { budgetYearId: second.budgetYearId } })).toBe(2);
  });
});
