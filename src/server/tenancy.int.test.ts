/**
 * Tenant isolation and partner privacy, against the real database.
 * Needs Postgres running and migrated (`npm run db:up && npm run db:migrate`).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { readCommitment, TEST_PASSPHRASE, testWorld } from "@/test/factories";
import { identity } from "./crypto";
import { familyCipher } from "./crypto/core";
import { getDashboard } from "./dashboard";
import { ServiceError } from "./errors";
import { createFamily, getFamilySettings, updateFamilySettings } from "./families";
import { acceptInvite, createInvite, getInvitePreview, hashToken, revokeInvite } from "./invites";
import { encryptCommitment } from "./records";

const world = testWorld("tenancy");
const emailOf = world.emailOf;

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
const join = (token: string, yourName: string, passphrase = TEST_PASSPHRASE) => ({
  token,
  yourName,
  passphrase,
});

let daniel: string;
let maria: string;
let intruder: string;
let token: string;

beforeAll(async () => {
  [daniel, maria, intruder] = await Promise.all([
    world.newUser("daniel"),
    world.newUser("maria"),
    world.newUser("intruder"),
  ]);
  await world.family(daniel, familyInput);
  ({ token } = await createInvite(world.as(daniel), { email: emailOf("maria") }));
});

afterAll(async () => {
  await world.cleanup();
  await db.$disconnect();
});

describe("forming a family", () => {
  it("stores only a hash of the invite token, and finds invites by email hash", async () => {
    const ids = await identity();
    const invite = await db.invite.findFirstOrThrow({
      where: { emailHash: ids.emailHash(emailOf("maria")) },
    });
    expect(invite.tokenHash).toBe(hashToken(token));
    expect(invite.tokenHash).not.toContain(token);
    expect(invite.emailEnc).not.toContain(emailOf("maria"));
  });

  it("shows the invite holder only the inviter and the invited email", async () => {
    const preview = await getInvitePreview(token, null);
    expect(preview).toEqual({
      status: "ok",
      // Encrypted with the family key: the invitee can't read it before entering the passphrase.
      familyName: null,
      inviterName: "Daniel",
      invitedEmail: emailOf("maria"),
      userName: "",
    });
  });

  it("doesn't let another user accept the invite", async () => {
    await expectError(acceptInvite(world.as(intruder), join(token, "Eve")), "invite_wrong_email");
    expect((await getInvitePreview(token, intruder)).status).toBe("invite_wrong_email");
  });

  it("refuses a wrong family passphrase without joining", async () => {
    await expectError(
      acceptInvite(world.as(maria), join(token, "Maria", "not the passphrase")),
      "wrong_passphrase",
    );
    expect(await db.membership.findUnique({ where: { userId: maria } })).toBeNull();
  });

  it("lets the invited partner join as partner B with the passphrase, and returns the key", async () => {
    const joined = await acceptInvite(world.as(maria), join(token, "Maria"));
    world.remember(maria, joined.familyKey);
    expect(Buffer.from(joined.familyKey)).toEqual(Buffer.from(world.as(daniel).familyKey!));
    const settings = await getFamilySettings(world.as(maria));
    expect(settings.members).toEqual([
      expect.objectContaining({ name: "Daniel", role: "owner", slot: "A", isMe: false }),
      expect.objectContaining({ name: "Maria", role: "partner", slot: "B", isMe: true }),
    ]);
    // A successful passphrase resets the invite's attempt count.
    const invite = await db.invite.findUniqueOrThrow({ where: { tokenHash: hashToken(token) } });
    expect(invite.failedUnlocks).toBe(0);
  });

  it("doesn't let the invite be used twice", async () => {
    await expectError(acceptInvite(world.as(maria), join(token, "Maria")), "invite_used");
    await expectError(acceptInvite(world.as(intruder), join(token, "Eve")), "invite_used");
  });

  it("doesn't let a full family invite a third person", async () => {
    await expectError(
      createInvite(world.as(daniel), { email: emailOf("intruder") }),
      "family_full",
    );
  });

  it("lets only the owner invite", async () => {
    await expectError(createInvite(world.as(maria), { email: emailOf("someone") }), "not_owner");
    await expectError(revokeInvite(world.as(maria)), "not_owner");
  });

  it("shares settings between both partners", async () => {
    await updateFamilySettings(world.as(maria), {
      name: "The Riveras",
      currency: "EUR",
      language: "en",
    });
    const seenByDaniel = await getFamilySettings(world.as(daniel));
    expect(seenByDaniel).toMatchObject({ name: "The Riveras", currency: "EUR", language: "en" });
  });

  it("rejects invalid settings", async () => {
    await expectError(
      updateFamilySettings(world.as(daniel), { name: "", currency: "USD", language: "en" }),
      "invalid_input",
    );
    await expectError(
      updateFamilySettings(world.as(daniel), { name: "X", currency: "XYZ", language: "en" }),
      "invalid_input",
    );
    await expectError(
      updateFamilySettings(world.as(daniel), { name: "X", currency: "USD", language: "es" }),
      "invalid_input",
    );
  });
});

describe("the family passphrase", () => {
  it("must be at least 12 characters and not one character repeated", async () => {
    const owner = await world.newUser("weak");
    for (const passphrase of ["too short", "aaaaaaaaaaaaaaaa", ""]) {
      await expectError(
        createFamily(world.as(owner), { ...familyInput, passphrase }),
        "passphrase_too_weak",
      );
    }
    expect(await db.membership.findUnique({ where: { userId: owner } })).toBeNull();
  });

  it("locks an invite for 15 minutes after 5 wrong passphrases", async () => {
    const owner = await world.newUser("owner-lock");
    const guest = await world.newUser("guest-lock");
    await world.family(owner, { ...familyInput, familyName: "Locked" });
    const invite = await createInvite(world.as(owner), { email: emailOf("guest-lock") });
    for (let i = 1; i <= 4; i++) {
      await expectError(
        acceptInvite(world.as(guest), join(invite.token, "G", `wrong guess ${i}`)),
        "wrong_passphrase",
      );
    }
    await expectError(
      acceptInvite(world.as(guest), join(invite.token, "G", "wrong guess 5")),
      "unlock_locked",
    );
    // Even the right passphrase is refused while locked.
    await expectError(acceptInvite(world.as(guest), join(invite.token, "G")), "unlock_locked");
    const row = await db.invite.findUniqueOrThrow({
      where: { tokenHash: hashToken(invite.token) },
    });
    expect(row.unlockLockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60 * 1000);

    // Once the lock has passed, the right passphrase works.
    await db.invite.update({
      where: { id: row.id },
      data: { unlockLockedUntil: new Date(Date.now() - 1000) },
    });
    await acceptInvite(world.as(guest), join(invite.token, "G"));
  });
});

describe("an outsider", () => {
  it("can't read or change the family through any service", async () => {
    await expectError(getFamilySettings(world.as(intruder)), "not_member");
    await expectError(getDashboard(world.as(intruder)), "not_member");
    await expectError(
      updateFamilySettings(world.as(intruder), { name: "Hacked", currency: "USD", language: "en" }),
      "not_member",
    );
    await expectError(createInvite(world.as(intruder), { email: emailOf("friend") }), "not_member");
    await expectError(revokeInvite(world.as(intruder)), "not_member");
  });

  it("can't reach another family's data after creating their own", async () => {
    const other = await world.newUser("other-owner");
    await world.family(other, { ...familyInput, familyName: "Other family", yourName: "Olga" });

    const settings = await getFamilySettings(world.as(other));
    const dashboard = await getDashboard(world.as(other));
    const seen = JSON.stringify({ settings, dashboard });
    expect(settings.members.map((m) => m.name)).toEqual(["Olga"]);
    expect(seen).not.toContain(emailOf("daniel"));
    expect(seen).not.toContain("Riveras");
    await expectError(
      createFamily(world.as(other), { ...familyInput, passphrase: TEST_PASSPHRASE }),
      "already_in_family",
    );
  });

  it("can't read another family with its own family key", async () => {
    const other = await world.newUser("other-key");
    await world.family(other, { ...familyInput, familyName: "Keyed family" });
    // Daniel's user id with another family's key: the data doesn't decrypt.
    const forged = { userId: daniel, familyKey: world.as(other).familyKey };
    await expect(getFamilySettings(forged)).rejects.toThrow();
  });

  it("can't join a family it was invited to after joining another", async () => {
    const owner = await world.newUser("owner2");
    const joiner = await world.newUser("joiner2");
    await world.family(owner, { ...familyInput, familyName: "Second" });
    const first = await createInvite(world.as(owner), { email: emailOf("joiner2") });
    await world.family(joiner, { ...familyInput, familyName: "Joiner's own" });
    await expectError(acceptInvite(world.as(joiner), join(first.token, "J")), "already_in_family");
  });
});

describe("expired invites", () => {
  it("can't be accepted", async () => {
    const owner = await world.newUser("owner3");
    const guest = await world.newUser("guest3");
    await world.family(owner, { ...familyInput, familyName: "Third" });
    const invite = await createInvite(world.as(owner), { email: emailOf("guest3") });
    await db.invite.update({
      where: { tokenHash: hashToken(invite.token) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expectError(acceptInvite(world.as(guest), join(invite.token, "G")), "invite_expired");
  });

  it("are replaced by a new invite, which invalidates the old link", async () => {
    const owner = await world.newUser("owner4");
    const guest = await world.newUser("guest4");
    await world.family(owner, { ...familyInput, familyName: "Fourth" });
    const old = await createInvite(world.as(owner), { email: emailOf("guest4") });
    await createInvite(world.as(owner), { email: emailOf("guest4") });
    await expectError(acceptInvite(world.as(guest), join(old.token, "G")), "invite_not_found");
  });
});

describe("dashboard privacy", () => {
  // Distinctive cents values so a leak is easy to spot in the serialized response.
  const DANIEL = { regularMonthly: 450_017, specialAnnual: 800_023 };
  const MARIA = { regularMonthly: 320_031, specialAnnual: 900_041 };

  async function setCommitments() {
    const { familyId } = await db.membership.findUniqueOrThrow({ where: { userId: daniel } });
    const year = await db.budgetYear.findFirstOrThrow({ where: { familyId } });
    const crypto = familyCipher(familyId, world.as(daniel).familyKey!);
    for (const [userId, amounts] of [
      [daniel, DANIEL],
      [maria, MARIA],
    ] as const) {
      const existing = await readCommitment({ familyId, budgetYearId: year.id, crypto }, userId);
      const id = existing?.id ?? `c-${userId}`;
      const encrypted = encryptCommitment(crypto, id, amounts);
      await db.commitment.upsert({
        where: { budgetYearId_userId: { budgetYearId: year.id, userId } },
        update: encrypted,
        create: { id, familyId, budgetYearId: year.id, userId, status: "submitted", ...encrypted },
      });
    }
    return year;
  }

  it("never returns the other partner's amounts before the review", async () => {
    const year = await setCommitments();
    await db.budgetYear.update({ where: { id: year.id }, data: { status: "planning" } });

    const forMaria = await getDashboard(world.as(maria));
    const json = JSON.stringify(forMaria);
    expect(forMaria.partners[0]).toMatchObject({ name: "Daniel", isMe: false, amounts: null });
    expect(forMaria.partners[1]).toMatchObject({ isMe: true, amounts: MARIA });
    for (const value of Object.values(DANIEL)) expect(json).not.toContain(String(value));

    const forDaniel = JSON.stringify(await getDashboard(world.as(daniel)));
    for (const value of Object.values(MARIA)) expect(forDaniel).not.toContain(String(value));
  });

  it("shows both partners' amounts once the year is in review", async () => {
    const year = await setCommitments();
    await db.budgetYear.update({ where: { id: year.id }, data: { status: "review" } });
    const forMaria = await getDashboard(world.as(maria));
    expect(forMaria.partners[0]?.amounts).toEqual(DANIEL);
    await db.budgetYear.update({ where: { id: year.id }, data: { status: "setup" } });
  });
});
