import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { newId } from "../src/lib/ids";
import { encryptCommitment } from "../src/server/records";
import { familyCryptoOf, membershipOf, putCoupleIntoReview, withDb } from "./db";
import { createCouple, createFamilyAs, signInAs, uniqueEmail } from "./helpers";

/**
 * Tenant isolation over HTTP: every /api route and every family page, requested anonymously, by a
 * signed-in user without a family, and by a member of another family passing this family's ids.
 *
 * Adding a route or page: add a row to API_ROUTES or FAMILY_PAGES.
 */

interface Victim {
  familyId: string;
  /** Expense ids of the review test case (src/test/review-case.ts). */
  expenseIds: Record<string, string>;
  /** Strings only the victim family's data contains. */
  markers: string[];
}

interface ApiRoute {
  method: "GET" | "POST";
  path: string;
  /** Request body, using the victim's ids where the route takes any. */
  body?: (y: Victim) => unknown;
  /**
   * What a member of another family gets. Routes that read "my family" answer with the caller's
   * own data (checked for leaks); routes that take ids reject the victim's ids.
   */
  member: { status: number } | "own-data";
}

export const API_ROUTES: ApiRoute[] = [
  { method: "GET", path: "/api/board", member: "own-data" },
  {
    method: "POST",
    path: "/api/board/take",
    body: (y) => ({ expenseId: y.expenseIds.dining, lane: "regular" }),
    member: { status: 404 },
  },
  {
    method: "POST",
    path: "/api/board/release",
    body: (y) => ({ expenseId: y.expenseIds.rent }),
    member: { status: 404 },
  },
  {
    method: "POST",
    path: "/api/board/expenses",
    body: (y) => ({
      category: "Pets",
      subcategory: `Food ${Date.now()}`,
      amount: "10",
      bucket: "regular",
      lane: "backlog",
      familyId: y.familyId,
    }),
    member: "own-data",
  },
  // The member's own year isn't approved, so the exports refuse for their own family (409).
  { method: "GET", path: "/api/final/export.csv", member: { status: 409 } },
  { method: "GET", path: "/api/final/export.pdf", member: { status: 409 } },
  // Last: locks the member's own board.
  { method: "POST", path: "/api/board/submit", member: "own-data" },
];

/** Pages that show family data. Outsiders go to onboarding; anonymous visitors to sign-in. */
export const FAMILY_PAGES = [
  "/dashboard",
  "/settings",
  "/import",
  "/commit",
  "/board",
  "/review",
  "/final",
];

function send(request: APIRequestContext, route: ApiRoute, y: Victim) {
  const options = route.body ? { data: route.body(y) } : {};
  return route.method === "GET"
    ? request.get(route.path, { maxRedirects: 0 })
    : request.post(route.path, { ...options, maxRedirects: 0 });
}

function expectNoLeak(text: string, y: Victim) {
  expect(y.markers.filter((m) => text.includes(m))).toEqual([]);
}

/** The victim family, in the joint review, with its ids and distinctive strings. */
async function victimFamily(browser: Parameters<typeof createCouple>[0]): Promise<Victim> {
  const familyName = `Yonder ${Date.now()}`;
  const couple = await createCouple(browser, familyName);
  const { expenseIds } = await putCoupleIntoReview(couple.ownerEmail, couple.partnerEmail);
  await couple.owner.context().close();
  await couple.partner.context().close();
  const familyId = await withDb(async (db) => (await membershipOf(db, couple.ownerEmail)).familyId);
  return {
    familyId,
    expenseIds,
    markers: [
      familyId,
      familyName,
      couple.ownerEmail,
      couple.partnerEmail,
      ...Object.values(expenseIds),
    ],
  };
}

/** The victim family's rows that a request could change. */
function snapshot(familyId: string) {
  return withDb(async (db) => {
    const scope = { where: { familyId }, orderBy: { id: "asc" as const } };
    return {
      family: await db.family.findUnique({ where: { id: familyId } }),
      years: await db.budgetYear.findMany(scope),
      commitments: await db.commitment.findMany(scope),
      expenses: await db.expense.findMany(scope),
      allocations: await db.allocation.findMany(scope),
      submissions: await db.boardSubmission.findMany(scope),
      approvals: await db.approval.findMany(scope),
      events: await db.reviewEvent.findMany(scope),
    };
  });
}

/** A member of another family whose board is open, so only the ids can stop a request. */
async function plannerOutsider(page: Page) {
  const email = uniqueEmail("planner");
  await createFamilyAs(page, email, "Pat", `Planner ${Date.now()}`);
  await withDb(async (db) => {
    const m = await membershipOf(db, email);
    const year = await db.budgetYear.findFirstOrThrow({ where: { familyId: m.familyId } });
    await db.budgetYear.update({ where: { id: year.id }, data: { status: "planning" } });
    const crypto = await familyCryptoOf(db, m.familyId);
    const id = newId();
    await db.commitment.create({
      data: {
        id,
        familyId: m.familyId,
        budgetYearId: year.id,
        userId: m.userId,
        ...encryptCommitment(crypto, id, { regularMonthly: 100000, specialAnnual: 100000 }),
        status: "submitted",
      },
    });
  });
}

test.describe("tenant isolation over HTTP", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(({ isMobile }) => isMobile, "HTTP checks: the desktop project is enough");

  let y: Victim;
  let before: unknown;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(120_000);
    y = await victimFamily(browser);
    before = await snapshot(y.familyId);
  });

  test.afterAll(async () => {
    // Nothing above changed the victim family.
    expect(await snapshot(y.familyId)).toEqual(before);
  });

  test("anonymous requests get 401 from every API route and sign-in for every page", async ({
    playwright,
    baseURL,
  }) => {
    const request = await playwright.request.newContext({ baseURL });
    for (const route of API_ROUTES) {
      const response = await send(request, route, y);
      expect(response.status(), `${route.method} ${route.path}`).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthorized" });
    }
    for (const path of FAMILY_PAGES) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect([303, 307, 308], path).toContain(response.status());
      expect(response.headers().location, path).toMatch(/\/signin\b/);
    }
    await request.dispose();
  });

  test("a signed-in user without a family gets 403 and is sent to onboarding", async ({ page }) => {
    await signInAs(page, uniqueEmail("stranger"));
    await expect(page).toHaveURL(/\/onboarding$/);
    for (const route of API_ROUTES) {
      const response = await send(page.request, route, y);
      expect(response.status(), `${route.method} ${route.path}`).toBe(403);
      expect(await response.json()).toMatchObject({ error: "not_member" });
    }
    for (const path of FAMILY_PAGES) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/onboarding$/);
      expectNoLeak(await page.content(), y);
    }
  });

  test("a member of another family can't use this family's ids or see its data", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await plannerOutsider(page);
    for (const route of API_ROUTES) {
      const response = await send(page.request, route, y);
      const text = await response.text();
      const label = `${route.method} ${route.path}`;
      if (route.member === "own-data") expect(response.status(), label).toBe(200);
      else expect(response.status(), label).toBe(route.member.status);
      expectNoLeak(text, y);
    }
    for (const path of FAMILY_PAGES) {
      await page.goto(path);
      await expect(page, path).toHaveURL(new RegExp(`${path}$`));
      expectNoLeak(await page.content(), y);
    }
  });
});
