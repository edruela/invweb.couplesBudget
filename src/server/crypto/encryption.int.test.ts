/**
 * Family encryption against the real database (docs/encryption.md): what is stored, the family
 * passphrase and its attempt limit, passkey wraps, the session unlock, identities found by email
 * hash, and services refusing to work without the family key.
 */
import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { TEST_PASSPHRASE, testWorld } from "@/test/factories";
import { seedReviewCase } from "@/test/review-case";
import { encryptedPrismaAdapter } from "../auth-adapter";
import { getBoard } from "../board";
import { saveCommitment } from "../commitments";
import { getDashboard } from "../dashboard";
import { ServiceError } from "../errors";
import { getFamilySettings } from "../families";
import { confirmImport } from "../imports";
import { adjustCommitment, assignExpense, getReviewPage, removeExpense } from "../review";
import {
  addPasskeyWrap,
  identity,
  MAX_UNLOCK_ATTEMPTS,
  readSessionUnlock,
  storeSessionUnlock,
  unlockWithPasskey,
  unlockWithPassphrase,
} from "./index";
import { attemptCounter, limitedAttempt } from "./core";

const world = testWorld("encryption");

afterAll(async () => {
  await world.cleanup();
  await db.$disconnect();
});

async function expectError(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toSatisfy(
    (error) => error instanceof ServiceError && error.code === code,
  );
}

const same = (a: Uint8Array | null | undefined, b: Uint8Array | null | undefined) =>
  !!a && !!b && Buffer.from(a).equals(Buffer.from(b));

/** Every row of every table that can hold this family's or its partners' data, as text. */
async function rawRows(familyId: string, userIds: string[]): Promise<string> {
  const byFamily = [
    "Family",
    "Membership",
    "Invite",
    "FamilyKeyWrap",
    "BudgetYear",
    "Commitment",
    "BoardSubmission",
    "ImportBatch",
    "Expense",
    "Allocation",
    "Approval",
    "ReviewEvent",
  ];
  const parts: string[] = [];
  for (const table of byFamily) {
    const column = table === "Family" ? "id" : "familyId";
    const rows = await db.$queryRawUnsafe<{ row: string }[]>(
      `SELECT row_to_json(t)::text AS row FROM "${table}" t WHERE t."${column}" = $1`,
      familyId,
    );
    parts.push(...rows.map((r) => r.row));
  }
  for (const [table, column] of [
    ["User", "id"],
    ["Session", "userId"],
    ["Account", "userId"],
  ] as const) {
    const rows = await db.$queryRawUnsafe<{ row: string }[]>(
      `SELECT row_to_json(t)::text AS row FROM "${table}" t WHERE t."${column}" = ANY($1)`,
      userIds,
    );
    parts.push(...rows.map((r) => r.row));
  }
  const tokens = await db.$queryRawUnsafe<{ row: string }[]>(
    `SELECT row_to_json(t)::text AS row FROM "VerificationToken" t`,
  );
  parts.push(...tokens.map((r) => r.row));
  return parts.join("\n");
}

describe("what the database holds", () => {
  it("has no plain text for any encrypted column", async () => {
    const couple = await world.couple("Zanzibar household");
    const { owner, partner, familyId } = couple;
    const names = await identity();
    await db.user.update({
      where: { id: owner },
      data: { nameEnc: names.encUserName(owner, "Quentin Quokka") },
    });
    // Distinctive values, so a plain copy anywhere is easy to spot.
    const csv = [
      "category,subcategory,bucket,amount,previous_amount",
      "Xylophonics,Marimba lessons,regular,4321.87,4100.13",
      "Yachting,Spinnaker repair,special,98765.43,",
    ].join("\n");
    await confirmImport(world.as(owner), { fileName: "wombat-ledger.csv", text: csv });
    // The review case adds splits; the changes below add the review log.
    const ids = await seedReviewCase(db, couple);
    await adjustCommitment(world.as(owner), {
      slot: "A",
      regularMonthly: "7777.71",
      specialAnnual: "88888.82",
    });
    await adjustCommitment(world.as(partner), {
      slot: "B",
      regularMonthly: "6666.63",
      specialAnnual: "55555.54",
    });
    await assignExpense(world.as(owner), {
      expenseId: ids.carMaintenance,
      cover: { kind: "split", percentA: 37 },
    });
    await removeExpense(world.as(partner), { expenseId: ids.dining, reason: "Narwhal reasons" });

    // The values are all readable through the services...
    const page = await getReviewPage(world.as(owner));
    expect(JSON.stringify(page)).toContain("Marimba lessons");
    expect(JSON.stringify(page)).toContain("Narwhal reasons");

    // ...and none of them is in the database in plain text.
    const raw = await rawRows(familyId, [owner, partner]);
    const ownerEmail = (await getFamilySettings(world.as(owner))).members[0]!.email;
    for (const secret of [
      "Zanzibar",
      "Quentin",
      "Quokka",
      ownerEmail,
      "world.test",
      "Xylophonics",
      "Marimba",
      "Yachting",
      "Spinnaker",
      "432187",
      "410013",
      "9876543",
      "wombat-ledger",
      "777771",
      "8888882",
      "666663",
      "5555554",
      "Narwhal",
      "Kitchen renovation",
      "Summer holiday",
      '"splitPercentA"',
      TEST_PASSPHRASE,
      "correct horse",
    ]) {
      expect(raw, `"${secret}" stored in plain text`).not.toContain(secret);
    }
    // The ciphertexts are there instead.
    expect(raw).toMatch(/"amountEnc":"v1\./);
    expect(raw).toMatch(/"splitPercentAEnc":"v1\./);
    expect(raw).toMatch(/"beforeEnc":"v1\./);
  });

  it("keeps the app key wrapped by the key provider, created once", async () => {
    await identity();
    const rows = await db.appKey.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.wrapped).toMatchObject({ provider: "local" });
  });

  it("writes one recovery wrap per family with its Argon2id parameters", async () => {
    const { familyId } = await world.couple();
    const wraps = await db.familyKeyWrap.findMany({ where: { familyId } });
    expect(wraps).toHaveLength(1);
    expect(wraps[0]).toMatchObject({
      kind: "recovery",
      userId: null,
      credentialId: null,
      wrapped: { provider: "local" },
      kdf: { alg: "argon2id", memoryCost: 65536, timeCost: 3, parallelism: 1 },
    });
  });
});

describe("services without the family key", () => {
  it("refuse with family_locked, and a key for another family doesn't decrypt", async () => {
    const couple = await world.couple();
    await expectError(getBoard(world.locked(couple.owner)), "family_locked");
    await expectError(getDashboard(world.locked(couple.partner)), "family_locked");
    await expectError(
      saveCommitment(world.locked(couple.owner), {
        regularMonthly: "1",
        specialAnnual: "1",
        intent: "draft",
      }),
      "family_locked",
    );

    const other = await world.couple();
    const wrongKey = { userId: couple.owner, familyKey: other.familyKey };
    await expect(getDashboard(wrongKey)).rejects.toThrow();
  });
});

describe("the family passphrase", () => {
  it("unlocks the family key for a member", async () => {
    const couple = await world.couple();
    const key = await unlockWithPassphrase({
      userId: couple.partner,
      familyId: couple.familyId,
      passphrase: TEST_PASSPHRASE,
    });
    expect(same(key, couple.familyKey)).toBe(true);
  });

  it("refuses non-members, even with the right passphrase", async () => {
    const couple = await world.couple();
    const stranger = await world.newUser("passphrase-stranger");
    await expectError(
      unlockWithPassphrase({
        userId: stranger,
        familyId: couple.familyId,
        passphrase: TEST_PASSPHRASE,
      }),
      "not_member",
    );
  });

  it("locks unlocking for 15 minutes after 5 wrong passphrases in a row", async () => {
    const couple = await world.couple();
    const attempt = (passphrase: string) =>
      unlockWithPassphrase({ userId: couple.owner, familyId: couple.familyId, passphrase });

    // A right passphrase in between resets the count.
    for (let i = 1; i < MAX_UNLOCK_ATTEMPTS; i++) {
      await expectError(attempt(`wrong ${i}`), "wrong_passphrase");
    }
    await attempt(TEST_PASSPHRASE);
    for (let i = 1; i < MAX_UNLOCK_ATTEMPTS; i++) {
      await expectError(attempt(`wrong again ${i}`), "wrong_passphrase");
    }
    await expectError(attempt("fifth wrong"), "unlock_locked");
    await expectError(attempt(TEST_PASSPHRASE), "unlock_locked");

    const membership = await db.membership.findUniqueOrThrow({ where: { userId: couple.owner } });
    const minutes = (membership.unlockLockedUntil!.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(14);
    expect(minutes).toBeLessThanOrEqual(15);
    // The partner's own attempts are counted separately.
    await unlockWithPassphrase({
      userId: couple.partner,
      familyId: couple.familyId,
      passphrase: TEST_PASSPHRASE,
    });

    // After the lock, the right passphrase works again.
    await db.membership.update({
      where: { id: membership.id },
      data: { unlockLockedUntil: new Date(Date.now() - 1000) },
    });
    expect(same(await attempt(TEST_PASSPHRASE), couple.familyKey)).toBe(true);
    // About a dozen Argon2id derivations: more than the default 5 s on a busy machine.
  }, 30_000);

  it("counts parallel guesses: no more than 5 get checked", async () => {
    const couple = await world.couple();
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) =>
        unlockWithPassphrase({
          userId: couple.owner,
          familyId: couple.familyId,
          passphrase: `parallel ${i}`,
        }),
      ),
    );
    const codes = results.map((r) =>
      r.status === "rejected" ? (r.reason as ServiceError).code : "ok",
    );
    expect(codes.filter((c) => c === "wrong_passphrase").length).toBeLessThanOrEqual(4);
    expect(codes).toContain("unlock_locked");
    // Up to eight Argon2id derivations at once: more than the default 5 s on a busy machine.
  }, 30_000);

  it("never lets a parallel attempt past the limit when another one locks", async () => {
    // With an instant check the race between counting, locking and reading the count back
    // shows up within a few rounds; with Argon2 it only shows now and then.
    const couple = await world.couple();
    const membership = await db.membership.findUniqueOrThrow({ where: { userId: couple.owner } });
    for (let round = 0; round < 30; round++) {
      await db.membership.update({
        where: { id: membership.id },
        data: { failedUnlocks: 0, unlockLockedUntil: null },
      });
      const counter = attemptCounter(db, "membership", membership.id);
      const outcomes = await Promise.all(
        Array.from({ length: 8 }, () => limitedAttempt(counter, async () => null)),
      );
      const checked = outcomes.filter((o) => !o.ok && o.reason === "wrong_passphrase");
      expect(checked.length, `round ${round}`).toBeLessThanOrEqual(MAX_UNLOCK_ATTEMPTS - 1);
    }
  });
});

describe("passkey wraps", () => {
  const prf = () => new Uint8Array(randomBytes(32));
  const credential = () => randomBytes(16).toString("base64url");

  it("store one wrap per credential, each opened only by its own PRF output", async () => {
    const couple = await world.couple();
    const phone = { credentialId: credential(), prfOutput: prf() };
    const laptop = { credentialId: credential(), prfOutput: prf() };
    for (const device of [phone, laptop]) {
      await addPasskeyWrap({
        familyId: couple.familyId,
        userId: couple.owner,
        familyKey: couple.familyKey,
        ...device,
      });
    }
    const wraps = await db.familyKeyWrap.findMany({
      where: { familyId: couple.familyId, kind: "passkey" },
    });
    expect(wraps.map((w) => w.credentialId).sort()).toEqual(
      [phone.credentialId, laptop.credentialId].sort(),
    );
    expect(wraps[0]!.kdf).toMatchObject({ alg: "hkdf-sha256" });

    for (const device of [phone, laptop]) {
      const unlocked = await unlockWithPasskey({ userId: couple.owner, ...device });
      expect(unlocked?.familyId).toBe(couple.familyId);
      expect(same(unlocked?.familyKey, couple.familyKey)).toBe(true);
    }
    // Another credential's PRF output doesn't open this wrap.
    expect(
      await unlockWithPasskey({
        userId: couple.owner,
        credentialId: phone.credentialId,
        prfOutput: laptop.prfOutput,
      }),
    ).toBeNull();
    // A credential without a wrap yet, or someone else's credential.
    expect(
      await unlockWithPasskey({
        userId: couple.owner,
        credentialId: credential(),
        prfOutput: prf(),
      }),
    ).toBeNull();
    expect(await unlockWithPasskey({ userId: couple.partner, ...phone })).toBeNull();
  });

  it("re-wrapping a credential replaces its wrap", async () => {
    const couple = await world.couple();
    const device = { credentialId: credential(), prfOutput: prf() };
    const input = {
      familyId: couple.familyId,
      userId: couple.partner,
      familyKey: couple.familyKey,
    };
    await addPasskeyWrap({ ...input, ...device });
    const newPrf = prf();
    await addPasskeyWrap({ ...input, credentialId: device.credentialId, prfOutput: newPrf });
    expect(await db.familyKeyWrap.count({ where: { credentialId: device.credentialId } })).toBe(1);
    expect(await unlockWithPasskey({ userId: couple.partner, ...device })).toBeNull();
    const unlocked = await unlockWithPasskey({
      userId: couple.partner,
      credentialId: device.credentialId,
      prfOutput: newPrf,
    });
    expect(same(unlocked?.familyKey, couple.familyKey)).toBe(true);
  });

  it("can't be added for a family the user isn't in", async () => {
    const couple = await world.couple();
    const stranger = await world.newUser("passkey-stranger");
    await expectError(
      addPasskeyWrap({
        familyId: couple.familyId,
        userId: stranger,
        familyKey: couple.familyKey,
        credentialId: credential(),
        prfOutput: prf(),
      }),
      "not_member",
    );
  });
});

describe("the session unlock", () => {
  async function session(userId: string, expires = new Date(Date.now() + 3_600_000)) {
    const sessionToken = randomBytes(24).toString("hex");
    await db.session.create({ data: { sessionToken, userId, expires } });
    return sessionToken;
  }

  it("keeps the family key only under the browser's cookie key", async () => {
    const couple = await world.couple();
    const sessionToken = await session(couple.owner);
    const cookieValue = await storeSessionUnlock({
      sessionToken,
      familyId: couple.familyId,
      familyKey: couple.familyKey,
    });
    expect(Buffer.from(cookieValue, "base64url")).toHaveLength(32);
    const row = await db.session.findUniqueOrThrow({ where: { sessionToken } });
    expect(row.unlockFamilyId).toBe(couple.familyId);
    expect(row.unlockWrapped).toMatch(/^v1\./);
    expect(row.unlockWrapped).not.toContain(cookieValue);

    const unlocked = await readSessionUnlock({ sessionToken, cookieValue });
    expect(unlocked?.familyId).toBe(couple.familyId);
    expect(same(unlocked?.familyKey, couple.familyKey)).toBe(true);

    // A wrong cookie, the cookie with another session, or garbage: locked.
    const otherCookie = randomBytes(32).toString("base64url");
    expect(await readSessionUnlock({ sessionToken, cookieValue: otherCookie })).toBeNull();
    expect(await readSessionUnlock({ sessionToken, cookieValue: "not-a-key" })).toBeNull();
    const otherSession = await session(couple.owner);
    expect(await readSessionUnlock({ sessionToken: otherSession, cookieValue })).toBeNull();
  });

  it("is gone when the session expires, or the partner leaves the family", async () => {
    const couple = await world.couple();
    const expired = await session(couple.owner, new Date(Date.now() + 2000));
    const cookie = await storeSessionUnlock({
      sessionToken: expired,
      familyId: couple.familyId,
      familyKey: couple.familyKey,
    });
    await db.session.update({
      where: { sessionToken: expired },
      data: { expires: new Date(Date.now() - 1000) },
    });
    expect(await readSessionUnlock({ sessionToken: expired, cookieValue: cookie })).toBeNull();

    const partnerSession = await session(couple.partner);
    const partnerCookie = await storeSessionUnlock({
      sessionToken: partnerSession,
      familyId: couple.familyId,
      familyKey: couple.familyKey,
    });
    await db.membership.delete({ where: { userId: couple.partner } });
    expect(
      await readSessionUnlock({ sessionToken: partnerSession, cookieValue: partnerCookie }),
    ).toBeNull();
  });

  it("can't be stored for a missing session", async () => {
    const couple = await world.couple();
    await expect(
      storeSessionUnlock({
        sessionToken: "no-such-session",
        familyId: couple.familyId,
        familyKey: couple.familyKey,
      }),
    ).rejects.toThrow();
  });
});

describe("identities", () => {
  const adapter = encryptedPrismaAdapter(db);
  const email = `Ada.Lovelace-${Date.now()}@Identity.TEST`;

  it("creates users with encrypted name and email, found by email hash", async () => {
    const created = await adapter.createUser!({
      id: "ignored",
      email,
      emailVerified: null,
      name: "Ada Lovelace",
    });
    expect(created).toMatchObject({ email: email.toLowerCase(), name: "Ada Lovelace" });
    const row = await db.user.findUniqueOrThrow({ where: { id: created.id } });
    expect(JSON.stringify(row)).not.toMatch(/lovelace/i);
    expect(row.emailHash).toBe((await identity()).emailHash(email));

    // Case and surrounding spaces don't matter.
    const found = await adapter.getUserByEmail!(`  ${email.toUpperCase()} `);
    expect(found?.id).toBe(created.id);
    expect(await adapter.getUser!(created.id)).toMatchObject({ name: "Ada Lovelace" });
    expect(await adapter.getUserByEmail!(`nobody-${Date.now()}@identity.test`)).toBeNull();

    const updated = await adapter.updateUser!({ id: created.id, name: "Countess" });
    expect(updated.name).toBe("Countess");

    const sessionToken = randomBytes(16).toString("hex");
    await adapter.createSession!({
      sessionToken,
      userId: created.id,
      expires: new Date(Date.now() + 60_000),
    });
    const both = await adapter.getSessionAndUser!(sessionToken);
    expect(both?.user).toMatchObject({
      id: created.id,
      email: email.toLowerCase(),
      name: "Countess",
    });

    await db.user.delete({ where: { id: created.id } });
  });

  it("stores verification tokens under the email hash", async () => {
    const token = randomBytes(16).toString("hex");
    const expires = new Date(Date.now() + 60_000);
    await adapter.createVerificationToken!({ identifier: email, token, expires });
    const stored = await db.verificationToken.findFirstOrThrow({ where: { token } });
    expect(stored.identifier).toBe((await identity()).emailHash(email));
    expect(stored.identifier).not.toMatch(/lovelace/i);

    const used = await adapter.useVerificationToken!({ identifier: email, token });
    expect(used).toMatchObject({ identifier: email.toLowerCase(), token });
    expect(await adapter.useVerificationToken!({ identifier: email, token })).toBeNull();
  });

  it("deletes a session that is already gone without failing", async () => {
    // A browser can keep a cookie for a session the database no longer has (after a reseed,
    // say). Signing in by email then deletes that session first, and must not throw.
    const missing = randomBytes(16).toString("hex");
    await expect(adapter.deleteSession!(missing)).resolves.toBeNull();
  });
});
