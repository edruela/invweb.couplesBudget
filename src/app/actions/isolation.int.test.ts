/**
 * Tenant isolation for every server action, against the real database.
 *
 * Actions run with the real session helper (src/server/session.ts) on top of a mocked Auth.js
 * `auth()`, so each one is called (a) anonymously, (b) by a signed-in user without a family and
 * (c) by a member of another family passing the victim family's ids. The victim family's rows must
 * never change and its data must never come back.
 *
 * Adding an action: add a row to ACTION_CASES. The "covers every export" test fails until you do.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { identity, storeSessionUnlock, UNLOCK_COOKIE } from "@/server/crypto";
import { TEST_PASSPHRASE } from "@/test/factories";
import {
  expectNoLeak,
  isolationWorld,
  PLANNER_CSV,
  snapshotFamily,
  type ActorRole,
  type Victim,
} from "@/test/isolation-world";

// ---------- Next.js and Auth.js stand-ins ----------

let signedIn: { id: string; email: string } | null = null;

vi.mock("@/auth", () => ({
  auth: async () => (signedIn ? { user: { ...signedIn, name: null } } : null),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Redirect(url);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
// The request cookies: the Auth.js session token and the cb_unlock cookie.
const cookieJar = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) =>
      cookieJar.has(name) ? { name, value: cookieJar.get(name)! } : undefined,
    set: (name: string, value: string) => cookieJar.set(name, value),
    delete: (name: string) => cookieJar.delete(name),
  }),
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/server/mailer", () => ({ sendMail: async () => {} }));

class Redirect extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`);
  }
}

// Imported after the mocks are declared (vi.mock is hoisted anyway).
const commitmentActions = await import("./commitments");
const familyActions = await import("./family");
const finalActions = await import("./final");
const importActions = await import("./imports");
const reviewActions = await import("./review");

const MODULES = {
  commitments: commitmentActions,
  family: familyActions,
  final: finalActions,
  imports: importActions,
  review: reviewActions,
};

// ---------- Cases ----------

type Expect =
  /** The action reports this service error (ActionState or { ok: false } result). */
  | { error: string }
  /** The action succeeds on the caller's own family. */
  | { ok: string }
  /** The action redirects here. */
  | { redirect: string };

interface ActionCase {
  name: string;
  call: (y: Victim) => Promise<unknown>;
  outsider?: Expect;
  member: { as: ActorRole; expect: Expect };
  /** As that member with a session that isn't unlocked. Defaults to `{ error: "family_locked" }`. */
  locked?: Expect;
}

const idle = { status: "idle" } as const;
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
const fid = (y: Victim) => ({ familyId: y.familyId, budgetYearId: y.budgetYearId });
const own = "acts on the caller's own family only";

const ACTION_CASES: ActionCase[] = [
  {
    name: "family.createFamilyAction",
    call: (y) =>
      familyActions.createFamilyAction(
        idle,
        form({
          familyName: "Mine",
          yourName: "Me",
          currency: "USD",
          year: "2027",
          passphrase: TEST_PASSPHRASE,
          passphraseConfirm: TEST_PASSPHRASE,
          ...fid(y),
        }),
      ),
    outsider: { redirect: "/dashboard" },
    member: { as: "planner", expect: { error: "already_in_family" } },
    locked: { error: "already_in_family" },
  },
  {
    name: "family.updateSettingsAction",
    call: (y) =>
      familyActions.updateSettingsAction(
        idle,
        form({ name: "Renamed", currency: "EUR", language: "en", ...fid(y) }),
      ),
    member: { as: "solo", expect: { ok: own } },
  },
  {
    name: "family.inviteAction",
    call: (y) =>
      familyActions.inviteAction(idle, form({ email: `friend-${Date.now()}@iso.test`, ...fid(y) })),
    member: { as: "solo", expect: { ok: own } },
  },
  {
    name: "family.revokeInviteAction",
    call: () => familyActions.revokeInviteAction(),
    member: { as: "solo", expect: { ok: own } },
  },
  {
    name: "family.acceptInviteAction",
    call: (y) =>
      familyActions.acceptInviteAction(
        idle,
        form({ token: y.inviteToken, yourName: "Eve", passphrase: TEST_PASSPHRASE }),
      ),
    outsider: { error: "invite_wrong_email" },
    member: { as: "planner", expect: { error: "invite_wrong_email" } },
    locked: { error: "invite_wrong_email" },
  },
  {
    name: "imports.previewImportAction",
    call: (y) =>
      importActions.previewImportAction({ fileName: "x.csv", text: PLANNER_CSV, ...fid(y) }),
    member: { as: "planner", expect: { ok: own } },
  },
  {
    name: "imports.confirmImportAction",
    call: (y) =>
      importActions.confirmImportAction({ fileName: "x.csv", text: PLANNER_CSV, ...fid(y) }),
    member: { as: "planner", expect: { ok: own } },
  },
  {
    name: "commitments.saveCommitmentAction",
    call: (y) =>
      commitmentActions.saveCommitmentAction(
        idle,
        form({ regularMonthly: "10", specialAnnual: "10", intent: "draft", userId: y.owner }),
      ),
    member: { as: "solo", expect: { ok: own } },
  },
  {
    name: "review.assignExpenseAction",
    call: (y) =>
      reviewActions.assignExpenseAction({
        expenseId: y.expenseIds.dining,
        cover: { kind: "single", slot: "A" },
      }),
    member: { as: "reviewer", expect: { error: "expense_not_found" } },
  },
  {
    name: "review.editExpenseAmountAction",
    call: (y) =>
      reviewActions.editExpenseAmountAction({ expenseId: y.expenseIds.rent, amount: "1" }),
    member: { as: "reviewer", expect: { error: "expense_not_found" } },
  },
  {
    name: "review.removeExpenseAction",
    call: (y) => reviewActions.removeExpenseAction({ expenseId: y.expenseIds.secret }),
    member: { as: "reviewer", expect: { error: "expense_not_found" } },
  },
  {
    name: "review.restoreExpenseAction",
    call: (y) => reviewActions.restoreExpenseAction({ expenseId: y.expenseIds.magazine }),
    member: { as: "reviewer", expect: { error: "expense_not_found" } },
  },
  {
    name: "review.addReviewExpenseAction",
    call: (y) =>
      reviewActions.addReviewExpenseAction({
        category: "Pets",
        subcategory: "Vet",
        bucket: "regular",
        amount: "10",
        cover: { kind: "none" },
        ...fid(y),
      }),
    member: { as: "reviewer", expect: { ok: own } },
  },
  {
    name: "review.setRolloverAction",
    call: (y) => reviewActions.setRolloverAction({ enabled: false, ...fid(y) }),
    member: { as: "reviewer", expect: { ok: own } },
  },
  {
    name: "review.adjustCommitmentAction",
    call: (y) =>
      reviewActions.adjustCommitmentAction({
        slot: "B",
        regularMonthly: "900",
        specialAnnual: "4000",
        userId: y.partner,
      }),
    member: { as: "reviewer", expect: { ok: own } },
  },
  {
    name: "review.approveBudgetAction",
    call: () => reviewActions.approveBudgetAction(),
    member: { as: "reviewer", expect: { ok: own } },
  },
  {
    name: "review.withdrawApprovalAction",
    call: () => reviewActions.withdrawApprovalAction(),
    member: { as: "reviewer", expect: { ok: own } },
  },
  {
    name: "final.reopenBudgetAction",
    call: () => finalActions.reopenBudgetAction(),
    member: { as: "reviewer", expect: { error: "budget_not_approved" } },
  },
];

// ---------- World ----------

const world = isolationWorld("actions");
let y: Victim;
let actors: Record<ActorRole, string>;
let before: Awaited<ReturnType<typeof snapshotFamily>>;

/**
 * Signs in with a real database session. Unless `unlocked` is false, the session is unlocked
 * with the user's family key the way the passkey flow does it (Session.unlockWrapped + the
 * cb_unlock cookie), so the actions read the key through the real session helper.
 */
async function signInAs(userId: string | null, options: { unlocked?: boolean } = {}) {
  cookieJar.clear();
  if (!userId) {
    signedIn = null;
    return;
  }
  const row = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { id: true, nameEnc: true, emailEnc: true },
  });
  const user = (await identity()).user(row);
  signedIn = { id: user.id, email: user.email };

  const sessionToken = `test-${randomBytes(16).toString("hex")}`;
  await db.session.create({
    data: { sessionToken, userId, expires: new Date(Date.now() + 3_600_000) },
  });
  cookieJar.set("authjs.session-token", sessionToken);
  const { familyKey } = world.as(userId);
  const membership = await db.membership.findUnique({ where: { userId } });
  if (options.unlocked !== false && familyKey && membership) {
    const unlock = await storeSessionUnlock({
      sessionToken,
      familyId: membership.familyId,
      familyKey,
    });
    cookieJar.set(UNLOCK_COOKIE, unlock);
  }
}

beforeAll(async () => {
  y = await world.victim();
  actors = await world.actors();
  before = await snapshotFamily(y.familyId);
}, 60_000);

afterAll(async () => {
  await world.cleanup();
  await db.$disconnect();
});

/** Normalises the two result shapes the actions use. */
function outcomeOf(result: unknown): { ok: true } | { error: string } {
  const r = result as { status?: string; ok?: boolean; error?: string };
  if (r.status === "ok" || r.ok === true) return { ok: true };
  return { error: r.error ?? JSON.stringify(result) };
}

async function expectAction(run: () => Promise<unknown>, expected: Expect) {
  let result: unknown;
  try {
    result = await run();
  } catch (error) {
    if (!(error instanceof Redirect)) throw error;
    expect({ redirect: error.url }).toEqual(
      "redirect" in expected ? expected : { unexpectedRedirect: true },
    );
    return;
  }
  if ("redirect" in expected) throw new Error(`expected a redirect, got ${JSON.stringify(result)}`);
  expect(outcomeOf(result)).toEqual("ok" in expected ? { ok: true } : expected);
  expectNoLeak(result, y);
}

describe("every server action", () => {
  it("is covered by the isolation table", () => {
    const exported = Object.entries(MODULES).flatMap(([mod, exports]) =>
      Object.entries(exports)
        .filter(([, value]) => typeof value === "function")
        .map(([name]) => `${mod}.${name}`),
    );
    const covered = ACTION_CASES.map((c) => c.name);
    expect(exported.filter((name) => !covered.includes(name))).toEqual([]);
    expect(covered.filter((name) => !exported.includes(name))).toEqual([]);
  });
});

describe("an anonymous request", () => {
  for (const c of ACTION_CASES) {
    it(`${c.name}: is sent to sign-in`, async () => {
      await signInAs(null);
      let redirected: string | null = null;
      try {
        await c.call(y);
      } catch (error) {
        if (!(error instanceof Redirect)) throw error;
        redirected = error.url;
      }
      expect(redirected).toMatch(/^\/signin\b/);
      expect(await snapshotFamily(y.familyId)).toEqual(before);
    });
  }
});

describe("a signed-in user without a family", () => {
  for (const c of ACTION_CASES) {
    const expected = c.outsider ?? { error: "not_member" };
    it(`${c.name}: ${JSON.stringify(expected)}`, async () => {
      await signInAs(await world.stranger());
      await expectAction(() => c.call(y), expected);
      expect(await snapshotFamily(y.familyId)).toEqual(before);
    });
  }
});

describe("a member of another family whose session isn't unlocked", () => {
  for (const c of ACTION_CASES) {
    const expected = c.locked ?? { error: "family_locked" };
    it(`${c.name} (as ${c.member.as}, locked): ${JSON.stringify(expected)}`, async () => {
      await signInAs(actors[c.member.as], { unlocked: false });
      await expectAction(() => c.call(y), expected);
      expect(await snapshotFamily(y.familyId)).toEqual(before);
    });
  }
});

describe("a member of another family, passing this family's ids", () => {
  for (const c of ACTION_CASES) {
    it(`${c.name} (as ${c.member.as}): ${JSON.stringify(c.member.expect)}`, async () => {
      await signInAs(actors[c.member.as]);
      await expectAction(() => c.call(y), c.member.expect);
      expect(await snapshotFamily(y.familyId)).toEqual(before);
    });
  }
});
