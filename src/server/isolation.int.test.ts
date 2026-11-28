/**
 * Tenant isolation for every exported service function, against the real database.
 *
 * Each service is called (a) by a signed-in user who belongs to no family, and (b) by a member of
 * another family who passes the victim family's ids (expense ids, its familyId, its user ids).
 * Either way the victim family's rows must stay exactly as they were, and none of its data may
 * appear in the response.
 *
 * Adding a service: add a row to SERVICE_CASES. The "covers every export" test fails until you do.
 * Server actions wrap these services; see src/app/actions/isolation.int.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { TEST_PASSPHRASE } from "@/test/factories";
import {
  expectNoLeak,
  isolationWorld,
  PLANNER_CSV,
  snapshotFamily,
  type ActorRole,
  type Outcome,
  type Victim,
} from "@/test/isolation-world";
import * as board from "./board";
import * as commitments from "./commitments";
import * as dashboard from "./dashboard";
import type { Actor } from "./crypto";
import { ServiceError } from "./errors";
import * as families from "./families";
import * as final from "./final";
import * as imports from "./imports";
import * as invites from "./invites";
import * as review from "./review";

const MODULES = { families, invites, imports, commitments, board, review, dashboard, final };

/** Exported functions that take no user and touch no family data. */
const EXEMPT: Record<string, string> = {
  "invites.hashToken": "pure SHA-256 helper",
};

interface ServiceCase {
  /** `<module>.<export>` */
  name: string;
  /** Calls the service as `actor`, passing the victim's ids wherever the input has room. */
  call: (actor: Actor, y: Victim) => Promise<unknown>;
  /** As a signed-in user without a family. Defaults to `{ rejects: "not_member" }`. */
  outsider?: Outcome;
  /** As a member of another family in the state where the call would otherwise succeed. */
  member: { as: ActorRole; expect: Outcome };
  /** As a member of another family whose session isn't unlocked. Defaults to `{ rejects: "family_locked" }`. */
  locked?: Outcome;
}

const ownOnly = "acts on the caller's own family; the victim's ids in the input are ignored";
const reads = "returns the caller's own family only";
const fid = (y: Victim) => ({ familyId: y.familyId, budgetYearId: y.budgetYearId });

/**
 * Order matters only where a call changes the actor's own state: `board.submitBoard` locks the
 * planner's board, so it comes after the other board calls.
 */
export const SERVICE_CASES: ServiceCase[] = [
  // ---------- families ----------
  {
    name: "families.createFamily",
    call: (u, y) =>
      families.createFamily(u, {
        familyName: "Mine",
        yourName: "Me",
        currency: "USD",
        year: 2027,
        passphrase: TEST_PASSPHRASE,
        ...fid(y),
      }),
    outsider: { resolves: "a user without a family creates their own" },
    member: { as: "planner", expect: { rejects: "already_in_family" } },
    locked: { rejects: "already_in_family" },
  },
  {
    name: "families.getFamilySettings",
    call: (u) => families.getFamilySettings(u),
    member: { as: "planner", expect: { resolves: reads } },
  },
  {
    name: "families.updateFamilySettings",
    call: (u, y) =>
      families.updateFamilySettings(u, {
        name: "Renamed",
        currency: "EUR",
        language: "en",
        ...fid(y),
      }),
    member: { as: "solo", expect: { resolves: ownOnly } },
  },
  {
    name: "families.getShellInfo",
    call: (u) => families.getShellInfo(u),
    outsider: { resolves: "nothing to show", check: (r) => expect(r).toBeNull() },
    member: { as: "planner", expect: { resolves: reads } },
  },
  {
    name: "families.getFamilyLanguage",
    call: (u) => families.getFamilyLanguage(u.userId),
    outsider: { resolves: "nothing to show", check: (r) => expect(r).toBeNull() },
    member: { as: "planner", expect: { resolves: reads } },
    locked: { resolves: "the language isn't secret: the unlock page needs it" },
  },

  // ---------- invites ----------
  {
    name: "invites.createInvite",
    call: (u, y) => invites.createInvite(u, { email: `friend-${Date.now()}@iso.test`, ...fid(y) }),
    member: { as: "solo", expect: { resolves: ownOnly } },
  },
  {
    name: "invites.revokeInvite",
    call: (u) => invites.revokeInvite(u),
    member: { as: "solo", expect: { resolves: "revokes only the caller's family's invite" } },
  },
  {
    name: "invites.getInvitePreview",
    call: (u, y) => invites.getInvitePreview(y.inviteToken, u.userId),
    outsider: {
      resolves: "the preview is for whoever holds the link",
      mayShowVictim: "the invite link shows its holder the inviter's name and the invited email",
      check: (r) => {
        // The family name is encrypted with the family key: never in the preview.
        expect(r).toMatchObject({ status: "invite_wrong_email", familyName: null });
        expect(Object.keys(r as object).sort()).toEqual(
          ["familyName", "invitedEmail", "inviterName", "status", "userName"].sort(),
        );
      },
    },
    member: {
      as: "planner",
      expect: {
        resolves: "the preview is for whoever holds the link",
        mayShowVictim: "the invite link shows its holder the inviter's name and the invited email",
        check: (r) => expect(r).toMatchObject({ status: "invite_wrong_email" }),
      },
    },
    locked: {
      resolves: "the preview needs no family key",
      mayShowVictim: "the invite link shows its holder the inviter's name and the invited email",
      check: (r) => expect(r).toMatchObject({ status: "invite_wrong_email" }),
    },
  },
  {
    name: "invites.acceptInvite",
    call: (u, y) =>
      invites.acceptInvite(u, {
        token: y.inviteToken,
        yourName: "Eve",
        passphrase: TEST_PASSPHRASE,
      }),
    outsider: { rejects: "invite_wrong_email" },
    member: { as: "planner", expect: { rejects: "invite_wrong_email" } },
    locked: { rejects: "invite_wrong_email" },
  },

  // ---------- imports ----------
  {
    name: "imports.getImportPage",
    call: (u) => imports.getImportPage(u),
    member: { as: "planner", expect: { resolves: reads } },
  },
  {
    name: "imports.previewImport",
    call: (u, y) => imports.previewImport(u, { fileName: "x.csv", text: PLANNER_CSV, ...fid(y) }),
    member: { as: "planner", expect: { resolves: ownOnly } },
  },
  {
    name: "imports.confirmImport",
    call: (u, y) => imports.confirmImport(u, { fileName: "x.csv", text: PLANNER_CSV, ...fid(y) }),
    member: { as: "planner", expect: { resolves: ownOnly } },
  },

  // ---------- commitments ----------
  {
    name: "commitments.getCommitmentPage",
    call: (u) => commitments.getCommitmentPage(u),
    member: { as: "planner", expect: { resolves: reads } },
  },
  {
    name: "commitments.saveCommitment",
    call: (u, y) =>
      commitments.saveCommitment(u, {
        regularMonthly: "10",
        specialAnnual: "10",
        intent: "draft",
        userId: y.owner,
        ...fid(y),
      }),
    member: { as: "solo", expect: { resolves: ownOnly } },
  },

  // ---------- board ----------
  {
    name: "board.getBoard",
    call: (u) => board.getBoard(u),
    member: { as: "planner", expect: { resolves: reads } },
  },
  {
    name: "board.takeExpense",
    call: (u, y) => board.takeExpense(u, { expenseId: y.expenseIds.dining, lane: "regular" }),
    member: { as: "planner", expect: { rejects: "expense_not_found" } },
  },
  {
    name: "board.releaseExpense",
    call: (u, y) => board.releaseExpense(u, { expenseId: y.expenseIds.secret }),
    member: { as: "planner", expect: { rejects: "expense_not_found" } },
  },
  {
    name: "board.addExpense",
    call: (u, y) =>
      board.addExpense(u, {
        category: "Pets",
        subcategory: "Food",
        amount: "10",
        bucket: "regular",
        lane: "regular",
        ...fid(y),
      }),
    member: { as: "planner", expect: { resolves: ownOnly } },
  },

  // ---------- review ----------
  {
    name: "review.getReviewPage",
    call: (u) => review.getReviewPage(u),
    member: { as: "reviewer", expect: { resolves: reads } },
  },
  {
    name: "review.assignExpense",
    call: (u, y) =>
      review.assignExpense(u, {
        expenseId: y.expenseIds.dining,
        cover: { kind: "single", slot: "A" },
      }),
    member: { as: "reviewer", expect: { rejects: "expense_not_found" } },
  },
  {
    name: "review.editExpenseAmount",
    call: (u, y) => review.editExpenseAmount(u, { expenseId: y.expenseIds.rent, amount: "1" }),
    member: { as: "reviewer", expect: { rejects: "expense_not_found" } },
  },
  {
    name: "review.removeExpense",
    call: (u, y) => review.removeExpense(u, { expenseId: y.expenseIds.secret, reason: "x" }),
    member: { as: "reviewer", expect: { rejects: "expense_not_found" } },
  },
  {
    name: "review.restoreExpense",
    call: (u, y) => review.restoreExpense(u, { expenseId: y.expenseIds.magazine }),
    member: { as: "reviewer", expect: { rejects: "expense_not_found" } },
  },
  {
    name: "review.addReviewExpense",
    call: (u, y) =>
      review.addReviewExpense(u, {
        category: "Pets",
        subcategory: "Vet",
        bucket: "regular",
        amount: "10",
        cover: { kind: "split", percentA: 50 },
        ...fid(y),
      }),
    member: { as: "reviewer", expect: { resolves: ownOnly } },
  },
  {
    name: "review.setRollover",
    call: (u, y) => review.setRollover(u, { enabled: false, ...fid(y) }),
    member: { as: "reviewer", expect: { resolves: ownOnly } },
  },
  {
    name: "review.adjustCommitment",
    call: (u, y) =>
      review.adjustCommitment(u, {
        slot: "B",
        regularMonthly: "900",
        specialAnnual: "4000",
        userId: y.partner,
        ...fid(y),
      }),
    member: { as: "reviewer", expect: { resolves: "slot B is looked up in the caller's family" } },
  },
  {
    name: "review.approveBudget",
    call: (u) => review.approveBudget(u),
    member: { as: "reviewer", expect: { resolves: "approves the caller's own family" } },
  },
  {
    name: "review.withdrawApproval",
    call: (u) => review.withdrawApproval(u),
    member: { as: "reviewer", expect: { resolves: "withdraws in the caller's own family" } },
  },

  // ---------- dashboard ----------
  {
    name: "dashboard.getDashboard",
    call: (u) => dashboard.getDashboard(u),
    member: { as: "planner", expect: { resolves: reads } },
  },

  // Last: locks the planner's board.
  {
    name: "board.submitBoard",
    call: (u) => board.submitBoard(u),
    member: { as: "planner", expect: { resolves: "submits the caller's own board" } },
  },
  // ---------- final (M6) ----------
  // The reviewer's own year is in review, so the approved-only calls refuse with
  // budget_not_approved for their own family; they never reach the victim's data.
  {
    name: "final.getFinalPage",
    call: (u) => final.getFinalPage(u),
    member: { as: "reviewer", expect: { resolves: reads } },
  },
  {
    name: "final.requireFinalData",
    call: (u) => final.requireFinalData(u),
    member: { as: "reviewer", expect: { rejects: "budget_not_approved" } },
  },
  {
    name: "final.reopenBudget",
    call: (u) => final.reopenBudget(u),
    member: { as: "reviewer", expect: { rejects: "budget_not_approved" } },
  },
];

const world = isolationWorld("isolation");
let y: Victim;
let actors: Record<ActorRole, string>;
let before: Awaited<ReturnType<typeof snapshotFamily>>;

beforeAll(async () => {
  y = await world.victim();
  actors = await world.actors();
  before = await snapshotFamily(y.familyId);
}, 60_000);

afterAll(async () => {
  await world.cleanup();
  await db.$disconnect();
});

async function expectOutcome(run: () => Promise<unknown>, outcome: Outcome) {
  if ("rejects" in outcome) {
    const error = await run().then(
      (result) => ({ resolved: result }),
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ServiceError);
    expect((error as ServiceError).code).toBe(outcome.rejects);
    return;
  }
  const result = await run();
  outcome.check?.(result);
  if (!outcome.mayShowVictim) expectNoLeak(result, y);
  // Even a by-design preview never carries ids or other members' emails.
  else expect(JSON.stringify(result)).not.toContain(y.familyId);
}

describe("every exported service", () => {
  it("is covered by the isolation table", () => {
    const exported = Object.entries(MODULES).flatMap(([mod, exports]) =>
      Object.entries(exports)
        .filter(([, value]) => typeof value === "function")
        .map(([name]) => `${mod}.${name}`),
    );
    const covered = [...SERVICE_CASES.map((c) => c.name), ...Object.keys(EXEMPT)];
    expect(exported.filter((name) => !covered.includes(name))).toEqual([]);
    expect(covered.filter((name) => !exported.includes(name))).toEqual([]);
  });
});

describe("a signed-in user without a family", () => {
  for (const c of SERVICE_CASES) {
    const outcome = c.outsider ?? { rejects: "not_member" };
    const label = "rejects" in outcome ? `gets ${outcome.rejects}` : outcome.resolves;
    it(`${c.name}: ${label}`, async () => {
      const stranger = await world.stranger();
      await expectOutcome(() => c.call(world.as(stranger), y), outcome);
      expect(await snapshotFamily(y.familyId)).toEqual(before);
    });
  }
});

describe("a member of another family whose session isn't unlocked", () => {
  for (const c of SERVICE_CASES) {
    const outcome = c.locked ?? { rejects: "family_locked" };
    const label = "rejects" in outcome ? `gets ${outcome.rejects}` : outcome.resolves;
    it(`${c.name} (as ${c.member.as}, locked): ${label}`, async () => {
      const actor = world.locked(actors[c.member.as]);
      await expectOutcome(() => c.call(actor, y), outcome);
      expect(await snapshotFamily(y.familyId)).toEqual(before);
    });
  }
});

describe("a member of another family, passing this family's ids", () => {
  for (const c of SERVICE_CASES) {
    const outcome = c.member.expect;
    const label = "rejects" in outcome ? `gets ${outcome.rejects}` : outcome.resolves;
    it(`${c.name} (as ${c.member.as}): ${label}`, async () => {
      await expectOutcome(() => c.call(world.as(actors[c.member.as]), y), outcome);
      expect(await snapshotFamily(y.familyId)).toEqual(before);
    });
  }
});
