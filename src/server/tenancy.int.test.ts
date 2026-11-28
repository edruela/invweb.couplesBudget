/**
 * Tenant isolation and partner privacy, against the real database.
 * Needs Postgres running and migrated (`npm run db:up && npm run db:migrate`).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { getDashboard } from "./dashboard";
import { ServiceError } from "./errors";
import { createFamily, getFamilySettings, updateFamilySettings } from "./families";
import { acceptInvite, createInvite, getInvitePreview, hashToken, revokeInvite } from "./invites";

const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const emailOf = (who: string) => `${who}-${run}@tenancy.test`;
const userIds: string[] = [];

async function newUser(who: string) {
  const user = await db.user.create({ data: { email: emailOf(who) } });
  userIds.push(user.id);
  return user.id;
}

async function expectError(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toSatisfy(
    (error) => error instanceof ServiceError && error.code === code,
  );
}

const familyInput = {
  familyName: "Rivera family",
  yourName: "Daniel",
  currency: "USD",
  year: 2027,
};

let daniel: string;
let maria: string;
let intruder: string;
let token: string;

beforeAll(async () => {
  [daniel, maria, intruder] = await Promise.all([
    newUser("daniel"),
    newUser("maria"),
    newUser("intruder"),
  ]);
  await createFamily(daniel, familyInput);
  ({ token } = await createInvite(daniel, { email: emailOf("maria") }));
});

afterAll(async () => {
  await db.family.deleteMany({
    where: { memberships: { some: { userId: { in: userIds } } } },
  });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
  await db.$disconnect();
});

describe("forming a family", () => {
  it("stores only a hash of the invite token", async () => {
    const invite = await db.invite.findFirstOrThrow({ where: { email: emailOf("maria") } });
    expect(invite.tokenHash).toBe(hashToken(token));
    expect(invite.tokenHash).not.toContain(token);
  });

  it("shows the invite holder only the family name and the inviter", async () => {
    const preview = await getInvitePreview(token, null);
    expect(preview).toEqual({
      status: "ok",
      familyName: "Rivera family",
      inviterName: "Daniel",
      invitedEmail: emailOf("maria"),
      userName: "",
    });
  });

  it("doesn't let another user accept the invite", async () => {
    await expectError(acceptInvite(intruder, { token, yourName: "Eve" }), "invite_wrong_email");
    expect((await getInvitePreview(token, intruder)).status).toBe("invite_wrong_email");
  });

  it("lets the invited partner join as partner B", async () => {
    await acceptInvite(maria, { token, yourName: "Maria" });
    const settings = await getFamilySettings(maria);
    expect(settings.members).toEqual([
      expect.objectContaining({ name: "Daniel", role: "owner", slot: "A", isMe: false }),
      expect.objectContaining({ name: "Maria", role: "partner", slot: "B", isMe: true }),
    ]);
  });

  it("doesn't let the invite be used twice", async () => {
    await expectError(acceptInvite(maria, { token, yourName: "Maria" }), "invite_used");
    await expectError(acceptInvite(intruder, { token, yourName: "Eve" }), "invite_used");
  });

  it("doesn't let a full family invite a third person", async () => {
    await expectError(createInvite(daniel, { email: emailOf("intruder") }), "family_full");
  });

  it("lets only the owner invite", async () => {
    await expectError(createInvite(maria, { email: emailOf("someone") }), "not_owner");
    await expectError(revokeInvite(maria), "not_owner");
  });

  it("shares settings between both partners", async () => {
    await updateFamilySettings(maria, { name: "The Riveras", currency: "EUR", language: "en" });
    const seenByDaniel = await getFamilySettings(daniel);
    expect(seenByDaniel).toMatchObject({ name: "The Riveras", currency: "EUR", language: "en" });
  });

  it("rejects invalid settings", async () => {
    await expectError(
      updateFamilySettings(daniel, { name: "", currency: "USD", language: "en" }),
      "invalid_input",
    );
    await expectError(
      updateFamilySettings(daniel, { name: "X", currency: "XYZ", language: "en" }),
      "invalid_input",
    );
    await expectError(
      updateFamilySettings(daniel, { name: "X", currency: "USD", language: "es" }),
      "invalid_input",
    );
  });
});

describe("an outsider", () => {
  it("can't read or change the family through any service", async () => {
    await expectError(getFamilySettings(intruder), "not_member");
    await expectError(getDashboard(intruder), "not_member");
    await expectError(
      updateFamilySettings(intruder, { name: "Hacked", currency: "USD", language: "en" }),
      "not_member",
    );
    await expectError(createInvite(intruder, { email: emailOf("friend") }), "not_member");
    await expectError(revokeInvite(intruder), "not_member");
  });

  it("can't reach another family's data after creating their own", async () => {
    const other = await newUser("other-owner");
    await createFamily(other, { ...familyInput, familyName: "Other family", yourName: "Olga" });

    const settings = await getFamilySettings(other);
    const dashboard = await getDashboard(other);
    const seen = JSON.stringify({ settings, dashboard });
    expect(settings.members.map((m) => m.name)).toEqual(["Olga"]);
    expect(seen).not.toContain(emailOf("daniel"));
    expect(seen).not.toContain("Riveras");
    await expectError(createFamily(other, familyInput), "already_in_family");
  });

  it("can't join a family it was invited to after joining another", async () => {
    const owner = await newUser("owner2");
    const joiner = await newUser("joiner2");
    await createFamily(owner, { ...familyInput, familyName: "Second" });
    const first = await createInvite(owner, { email: emailOf("joiner2") });
    await createFamily(joiner, { ...familyInput, familyName: "Joiner's own" });
    await expectError(
      acceptInvite(joiner, { token: first.token, yourName: "J" }),
      "already_in_family",
    );
  });
});

describe("expired invites", () => {
  it("can't be accepted", async () => {
    const owner = await newUser("owner3");
    const guest = await newUser("guest3");
    await createFamily(owner, { ...familyInput, familyName: "Third" });
    const invite = await createInvite(owner, { email: emailOf("guest3") });
    await db.invite.update({
      where: { tokenHash: hashToken(invite.token) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expectError(
      acceptInvite(guest, { token: invite.token, yourName: "G" }),
      "invite_expired",
    );
  });

  it("are replaced by a new invite, which invalidates the old link", async () => {
    const owner = await newUser("owner4");
    const guest = await newUser("guest4");
    await createFamily(owner, { ...familyInput, familyName: "Fourth" });
    const old = await createInvite(owner, { email: emailOf("guest4") });
    await createInvite(owner, { email: emailOf("guest4") });
    await expectError(acceptInvite(guest, { token: old.token, yourName: "G" }), "invite_not_found");
  });
});

describe("dashboard privacy", () => {
  // Distinctive cents values so a leak is easy to spot in the serialized response.
  const DANIEL = { regularMonthly: 450_017, specialAnnual: 800_023 };
  const MARIA = { regularMonthly: 320_031, specialAnnual: 900_041 };

  async function setCommitments() {
    const { familyId } = await db.membership.findUniqueOrThrow({ where: { userId: daniel } });
    const year = await db.budgetYear.findFirstOrThrow({ where: { familyId } });
    for (const [userId, amounts] of [
      [daniel, DANIEL],
      [maria, MARIA],
    ] as const) {
      await db.commitment.upsert({
        where: { budgetYearId_userId: { budgetYearId: year.id, userId } },
        update: amounts,
        create: { familyId, budgetYearId: year.id, userId, status: "submitted", ...amounts },
      });
    }
    return year;
  }

  it("never returns the other partner's amounts before the review", async () => {
    const year = await setCommitments();
    await db.budgetYear.update({ where: { id: year.id }, data: { status: "planning" } });

    const forMaria = await getDashboard(maria);
    const json = JSON.stringify(forMaria);
    expect(forMaria.partners[0]).toMatchObject({ name: "Daniel", isMe: false, amounts: null });
    expect(forMaria.partners[1]).toMatchObject({ isMe: true, amounts: MARIA });
    for (const value of Object.values(DANIEL)) expect(json).not.toContain(String(value));

    const forDaniel = JSON.stringify(await getDashboard(daniel));
    for (const value of Object.values(MARIA)) expect(forDaniel).not.toContain(String(value));
  });

  it("shows both partners' amounts once the year is in review", async () => {
    const year = await setCommitments();
    await db.budgetYear.update({ where: { id: year.id }, data: { status: "review" } });
    const forMaria = await getDashboard(maria);
    expect(forMaria.partners[0]?.amounts).toEqual(DANIEL);
    await db.budgetYear.update({ where: { id: year.id }, data: { status: "setup" } });
  });
});
