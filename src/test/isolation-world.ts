/**
 * Families for the tenant-isolation tests (src/server/isolation.int.test.ts and
 * src/app/actions/isolation.int.test.ts).
 *
 * - The victim family ("Y") is in the joint review with the review test case plus a secret expense
 *   and an open invite. Its data must never change and never appear in another user's responses.
 * - The actors are members of other families, each in the state where the service under test would
 *   otherwise succeed: `planner` (planning, commitment submitted, board open), `reviewer` (joint
 *   review) and `solo` (owner without a partner yet, still in setup).
 *
 * Everything is encrypted with the families' own keys (local key provider), as in the app.
 */
import { randomBytes } from "node:crypto";
import { expect } from "vitest";
import { db } from "@/lib/db";
import { newId } from "@/lib/ids";
import { identity } from "@/server/crypto";
import type { ServiceErrorCode } from "@/server/errors";
import { saveCommitment } from "@/server/commitments";
import { confirmImport } from "@/server/imports";
import { hashToken } from "@/server/invites";
import { insertExpenses, testWorld } from "./factories";
import { seedReviewCase, type CaseKey } from "./review-case";

export const PLANNER_CSV = [
  "category,subcategory,bucket,amount",
  "Housing,Rent,regular,1000",
  "Travel,Trip,special,2000",
].join("\n");

export interface Victim {
  familyId: string;
  budgetYearId: string;
  owner: string;
  partner: string;
  expenseIds: Record<CaseKey | "secret", string>;
  inviteToken: string;
  /** Strings that only the victim family's data contains. None may appear in another's response. */
  markers: string[];
}

/** The role a member of another family plays in an isolation case. */
export type ActorRole = "planner" | "reviewer" | "solo";

export function isolationWorld(prefix: string) {
  const world = testWorld(prefix);

  async function victim(): Promise<Victim> {
    const couple = await world.couple("Yonder family");
    const ids = await seedReviewCase(db, couple);
    const names = await identity();
    for (const [userId, name] of [
      [couple.owner, "Yvonne"],
      [couple.partner, "Yusuf"],
    ] as const) {
      await db.user.update({
        where: { id: userId },
        data: { nameEnc: names.encUserName(userId, name) },
      });
    }
    const [secretId] = await insertExpenses(couple, [
      {
        category: "Ysecret",
        subcategory: "Hidden",
        bucket: "regular",
        amount: 123457,
        source: "manual",
        createdBy: couple.owner,
      },
    ]);
    const secret = { id: secretId! };
    await db.allocation.create({
      data: {
        familyId: couple.familyId,
        budgetYearId: couple.budgetYearId,
        expenseId: secret.id,
        mode: "single",
        ownerUserId: couple.owner,
      },
    });
    const inviteToken = randomBytes(32).toString("base64url");
    const inviteEmail = world.emailOf("victim-guest");
    const inviteId = newId();
    await db.invite.create({
      data: {
        id: inviteId,
        familyId: couple.familyId,
        emailEnc: names.encInviteEmail(couple.familyId, inviteId, inviteEmail),
        emailHash: names.emailHash(inviteEmail),
        tokenHash: hashToken(inviteToken),
        invitedById: couple.owner,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const expenseIds = { ...ids, secret: secret.id };
    const members = await db.user.findMany({
      where: { id: { in: [couple.owner, couple.partner] } },
      select: { id: true, nameEnc: true, emailEnc: true },
    });
    return {
      ...couple,
      expenseIds,
      inviteToken,
      markers: [
        couple.familyId,
        couple.budgetYearId,
        couple.owner,
        couple.partner,
        ...members.map((m) => names.user(m).email),
        ...Object.values(expenseIds),
        inviteToken,
        inviteEmail,
        "Yonder family",
        "Yvonne",
        "Yusuf",
        "Ysecret",
      ],
    };
  }

  /** One user per actor role; each is the owner (partner A) of their own family. */
  async function actors(): Promise<Record<ActorRole, string>> {
    const planner = await world.couple("Planner family");
    await confirmImport(world.as(planner.owner), { fileName: "plan.csv", text: PLANNER_CSV });
    for (const userId of [planner.owner, planner.partner]) {
      await saveCommitment(world.as(userId), {
        regularMonthly: "3000",
        specialAnnual: "5000",
        intent: "submit",
      });
    }

    const reviewer = await world.couple("Reviewer family");
    await seedReviewCase(db, reviewer);

    const solo = await world.newUser("solo");
    await world.family(solo, { familyName: "Solo family", yourName: "Sol" });
    return { planner: planner.owner, reviewer: reviewer.owner, solo };
  }

  /** A signed-in user who belongs to no family. A fresh one per call, since some calls create one. */
  const stranger = () => world.newUser(`stranger-${Math.random().toString(36).slice(2, 8)}`);

  return { ...world, victim, actors, stranger };
}

/** Every row the victim family owns, to prove a call changed nothing. */
export async function snapshotFamily(familyId: string) {
  const scope = { where: { familyId }, orderBy: { id: "asc" as const } };
  const memberships = await db.membership.findMany(scope);
  return {
    family: await db.family.findUnique({ where: { id: familyId } }),
    users: await db.user.findMany({
      where: { id: { in: memberships.map((m) => m.userId) } },
      orderBy: { id: "asc" },
    }),
    memberships,
    invites: await db.invite.findMany(scope),
    keyWraps: await db.familyKeyWrap.findMany(scope),
    budgetYears: await db.budgetYear.findMany(scope),
    commitments: await db.commitment.findMany(scope),
    boardSubmissions: await db.boardSubmission.findMany(scope),
    importBatches: await db.importBatch.findMany(scope),
    expenses: await db.expense.findMany(scope),
    allocations: await db.allocation.findMany(scope),
    approvals: await db.approval.findMany(scope),
    reviewEvents: await db.reviewEvent.findMany(scope),
  };
}

/** Fails when any of the victim's markers appears anywhere in `value`. */
export function expectNoLeak(value: unknown, victim: Victim) {
  const json = JSON.stringify(value ?? null);
  const leaked = victim.markers.filter((marker) => json.includes(marker));
  expect(leaked, "another family's data in the response").toEqual([]);
}

/** What a call is expected to do. */
export type Outcome =
  | { rejects: ServiceErrorCode }
  /** Resolves, acting on the caller's own family only. `why` says why that's correct. */
  | { resolves: string; check?: (result: unknown) => void; mayShowVictim?: string };
