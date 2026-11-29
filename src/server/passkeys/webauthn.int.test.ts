import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { softAuthenticator } from "@/test/soft-authenticator";
import { prfInput, relyingPartyFromUrl } from "./config";
import { PasskeyError } from "./errors";
import {
  authenticationOptions,
  hasPasskey,
  listPasskeys,
  registrationOptions,
  removePasskey,
  verifyAssertion,
  verifyRegistration,
  wrappedCredentialIds,
} from "./webauthn";

const rp = relyingPartyFromUrl("http://localhost:3121");
const userIds: string[] = [];

async function newUser() {
  const user = await db.user.create({
    data: { emailEnc: "test", emailHash: randomBytes(16).toString("hex") },
  });
  userIds.push(user.id);
  return user.id;
}

const challenge = () => randomBytes(32).toString("base64url");
const fails = (p: Promise<unknown>, code: string) =>
  expect(p).rejects.toEqual(new PasskeyError(code as never));

/** A user with one registered passkey on a software authenticator. */
async function userWithPasskey(opts: { synced?: boolean } = {}) {
  const userId = await newUser();
  const auth = softAuthenticator({ rpID: rp.rpID, origin: rp.origin, ...opts });
  const c = challenge();
  await verifyRegistration({ rp, userId, expectedChallenge: c, response: auth.register(c) });
  return { userId, auth };
}

afterAll(async () => {
  await db.family.deleteMany({ where: { keyWraps: { some: { userId: { in: userIds } } } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("registration", () => {
  it("asks for a discoverable, user-verified passkey with PRF", async () => {
    const userId = await newUser();
    const options = await registrationOptions({
      rp,
      rpName: "Couples Budget",
      user: { id: userId, email: "dan@example.test", name: "Daniel" },
      challenge: "YWJj",
    });
    expect(options.rp).toEqual({ name: "Couples Budget", id: "localhost" });
    expect(options.authenticatorSelection).toMatchObject({
      residentKey: "required",
      requireResidentKey: true,
      userVerification: "required",
    });
    expect(options.extensions).toMatchObject({
      prf: { eval: { first: Buffer.from(prfInput()).toString("base64url") } },
    });
    expect(options.challenge).toBe("YWJj");
  });

  it("stores a verified passkey with its counter, transports and backup state", async () => {
    const { userId, auth } = await userWithPasskey();
    const row = await db.passkey.findUniqueOrThrow({ where: { credentialId: auth.credentialId } });
    expect(row).toMatchObject({
      userId,
      counter: BigInt(0),
      transports: ["internal", "hybrid"],
      deviceType: "multiDevice",
      backedUp: true,
    });
    expect(await hasPasskey(userId)).toBe(true);
  });

  it("refuses a credential without PRF and stores nothing", async () => {
    const userId = await newUser();
    const auth = softAuthenticator({ rpID: rp.rpID, origin: rp.origin, prf: false });
    const c = challenge();
    await fails(
      verifyRegistration({ rp, userId, expectedChallenge: c, response: auth.register(c) }),
      "prf_unsupported",
    );
    expect(await db.passkey.count({ where: { userId } })).toBe(0);
  });

  it("refuses a wrong challenge, origin, RP id or missing user verification", async () => {
    const userId = await newUser();
    const auth = softAuthenticator({ rpID: rp.rpID, origin: rp.origin });
    const c = challenge();
    await fails(
      verifyRegistration({
        rp,
        userId,
        expectedChallenge: challenge(),
        response: auth.register(c),
      }),
      "verification_failed",
    );
    await fails(
      verifyRegistration({
        rp,
        userId,
        expectedChallenge: c,
        response: auth.register(c, { origin: "https://evil.example" }),
      }),
      "verification_failed",
    );
    await fails(
      verifyRegistration({
        rp,
        userId,
        expectedChallenge: c,
        response: auth.register(c, { rpID: "evil.example" }),
      }),
      "verification_failed",
    );
    const noUv = softAuthenticator({ rpID: rp.rpID, origin: rp.origin, userVerified: false });
    await fails(
      verifyRegistration({ rp, userId, expectedChallenge: c, response: noUv.register(c) }),
      "verification_failed",
    );
    await fails(
      verifyRegistration({ rp, userId, expectedChallenge: c, response: { id: "x" } }),
      "invalid_response",
    );
    expect(await db.passkey.count({ where: { userId } })).toBe(0);
  });
});

describe("authentication", () => {
  it("offers any discoverable passkey when signed out, only the user's when signed in", async () => {
    const { userId, auth } = await userWithPasskey();
    const anyone = await authenticationOptions({ rp, challenge: "c1", userId: null });
    expect(anyone.allowCredentials).toBeUndefined();
    expect(anyone.userVerification).toBe("required");
    expect(anyone.extensions).toHaveProperty("prf.eval.first");
    const mine = await authenticationOptions({ rp, challenge: "c2", userId });
    expect(mine.allowCredentials?.map((c) => c.id)).toEqual([auth.credentialId]);
  });

  it("verifies an assertion, returns the PRF output and bumps the counter", async () => {
    const { userId, auth } = await userWithPasskey();
    const c = challenge();
    const result = await verifyAssertion({
      rp,
      expectedChallenge: c,
      response: auth.assert(c, prfInput()),
      userId: null,
    });
    expect(result.userId).toBe(userId);
    expect(result.credentialId).toBe(auth.credentialId);
    expect(Buffer.from(result.prfOutput).equals(auth.prfOutput(prfInput()))).toBe(true);
    const row = await db.passkey.findUniqueOrThrow({ where: { credentialId: auth.credentialId } });
    expect(row.counter).toBe(BigInt(1));
    expect(row.lastUsedAt).not.toBeNull();
  });

  it("fails on a bad signature, wrong challenge or origin", async () => {
    const { auth } = await userWithPasskey();
    const c = challenge();
    const good = auth.assert(c, prfInput());
    const tampered = {
      ...good,
      response: { ...good.response, signature: auth.assert(challenge()).response.signature },
    };
    await fails(
      verifyAssertion({ rp, expectedChallenge: c, response: tampered, userId: null }),
      "verification_failed",
    );
    await fails(
      verifyAssertion({
        rp,
        expectedChallenge: challenge(),
        response: auth.assert(c, prfInput()),
        userId: null,
      }),
      "verification_failed",
    );
    await fails(
      verifyAssertion({
        rp,
        expectedChallenge: c,
        response: auth.assert(c, prfInput(), { origin: "https://evil.example" }),
        userId: null,
      }),
      "verification_failed",
    );
  });

  it("refuses unknown credentials and other users' passkeys", async () => {
    const stranger = softAuthenticator({ rpID: rp.rpID, origin: rp.origin });
    const c = challenge();
    await fails(
      verifyAssertion({ rp, expectedChallenge: c, response: stranger.assert(c), userId: null }),
      "unknown_credential",
    );
    const { auth } = await userWithPasskey();
    const other = await newUser();
    await fails(
      verifyAssertion({ rp, expectedChallenge: c, response: auth.assert(c), userId: other }),
      "wrong_account",
    );
  });

  it("refuses an assertion without a PRF result", async () => {
    const { auth } = await userWithPasskey();
    const c = challenge();
    await fails(
      verifyAssertion({ rp, expectedChallenge: c, response: auth.assert(c), userId: null }),
      "prf_missing",
    );
  });
});

describe("managing passkeys", () => {
  it("lists and removes passkeys (with their family key wrap), never the last one", async () => {
    const { userId, auth } = await userWithPasskey({ synced: false });
    const second = softAuthenticator({ rpID: rp.rpID, origin: rp.origin });
    const c = challenge();
    await verifyRegistration({ rp, userId, expectedChallenge: c, response: second.register(c) });

    const family = await db.family.create({ data: { nameEnc: "x" } });
    await db.familyKeyWrap.create({
      data: {
        familyId: family.id,
        kind: "passkey",
        userId,
        credentialId: auth.credentialId,
        wrapped: {},
        kdf: {},
      },
    });
    expect(await wrappedCredentialIds(userId)).toEqual([auth.credentialId]);

    const list = await listPasskeys(userId);
    expect(list.map((p) => p.deviceType)).toEqual(["singleDevice", "multiDevice"]);

    await removePasskey(userId, list[0]!.id);
    expect(await wrappedCredentialIds(userId)).toEqual([]);
    expect(await listPasskeys(userId)).toHaveLength(1);

    await fails(removePasskey(userId, list[1]!.id), "last_passkey");
    const someoneElse = await newUser();
    await fails(removePasskey(someoneElse, list[1]!.id), "unknown_credential");
    expect(await listPasskeys(userId)).toHaveLength(1);
  });
});
