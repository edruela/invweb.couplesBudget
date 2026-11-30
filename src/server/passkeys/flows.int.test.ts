import { randomBytes } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import type { SessionUser } from "@/server/session";
import { createFakeCookies } from "@/test/passkey-mocks";
import { softAuthenticator } from "@/test/soft-authenticator";

const h = vi.hoisted(() => ({
  user: null as SessionUser | null,
  cookies: null as unknown as ReturnType<typeof import("@/test/passkey-mocks").createFakeCookies>,
}));

vi.mock("next/headers", () => ({ cookies: async () => h.cookies.jar }));
vi.mock("@/server/session", () => ({
  getSessionUser: async () => h.user,
  requireSessionUser: async () => h.user,
  requireMemberUser: async () => h.user,
}));
vi.mock("./data-layer", () => ({
  unlockWithPasskey: vi.fn(),
  storeSessionUnlock: vi.fn(async () => "unlock-key-from-data-layer"),
  addPasskeyWrap: vi.fn(),
  unlockWithPassphrase: vi.fn(),
  readSessionUnlock: vi.fn(async () => null),
}));

process.env.AUTH_URL = "http://localhost:3121";
const ORIGIN = "http://localhost:3121";

const { prfInput, CHALLENGE_COOKIE, AUTOFILL_CHALLENGE_COOKIE, UNLOCK_COOKIE, SESSION_MAX_AGE_MS } =
  await import("./config");
const dataLayer = await import("./data-layer");
const flows = await import("./flows");
const { PasskeyError } = await import("./errors");

const userIds: string[] = [];
async function newUser(): Promise<SessionUser> {
  const user = await db.user.create({
    data: { emailEnc: "test", emailHash: randomBytes(16).toString("hex") },
  });
  userIds.push(user.id);
  return { id: user.id, email: `${user.id}@example.test`, name: null };
}

/** Registers a passkey for `user` through the real flow (signed in as them). */
async function registered(user: SessionUser, opts: { prf?: boolean } = {}) {
  h.user = user;
  const auth = softAuthenticator({ rpID: "localhost", origin: ORIGIN, ...opts });
  const options = await flows.beginRegistration("Couples Budget");
  await flows.finishRegistration(auth.register(options.challenge));
  return auth;
}

async function assertion(auth: ReturnType<typeof softAuthenticator>) {
  const options = await flows.beginAuthentication({});
  return auth.assert(options.challenge, prfInput());
}

beforeEach(() => {
  h.cookies = createFakeCookies();
  h.user = null;
  vi.mocked(dataLayer.unlockWithPasskey).mockReset();
  vi.mocked(dataLayer.storeSessionUnlock).mockClear();
});

afterAll(async () => {
  await db.family.deleteMany({ where: { memberships: { some: { userId: { in: userIds } } } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("passkey registration flow", () => {
  it("binds the challenge to this browser and uses it once", async () => {
    const user = await newUser();
    h.user = user;
    const auth = softAuthenticator({ rpID: "localhost", origin: ORIGIN });
    const options = await flows.beginRegistration("Couples Budget");
    const token = h.cookies.store.get(CHALLENGE_COOKIE)?.value;
    expect(token).toBeTruthy();
    await flows.finishRegistration(auth.register(options.challenge));
    expect(h.cookies.store.has(CHALLENGE_COOKIE)).toBe(false);

    // Replaying the same browser token fails: the challenge is gone.
    h.cookies.jar.set(CHALLENGE_COOKIE, token!);
    const again = softAuthenticator({ rpID: "localhost", origin: ORIGIN });
    await expect(flows.finishRegistration(again.register(options.challenge))).rejects.toEqual(
      new PasskeyError("challenge_invalid"),
    );
  });

  it("refuses a passkey without PRF and stores nothing", async () => {
    const user = await newUser();
    await expect(registered(user, { prf: false })).rejects.toEqual(
      new PasskeyError("prf_unsupported"),
    );
    expect(await db.passkey.count({ where: { userId: user.id } })).toBe(0);
  });

  it("needs a signed-in user", async () => {
    await expect(flows.beginRegistration("x")).rejects.toEqual(new PasskeyError("signed_out"));
  });
});

describe("sign in with passkey", () => {
  it("keeps the autofill and the button's challenges apart when both are pending", async () => {
    // The sign-in page asks for autofill options on load; tapping the button asks again before
    // the autofill request is done. Neither may overwrite the other's challenge.
    const user = await newUser();
    const auth = await registered(user);
    h.user = null;
    h.cookies = createFakeCookies();
    vi.mocked(dataLayer.unlockWithPasskey).mockResolvedValue({
      familyId: "fam-1",
      familyKey: new Uint8Array(32) as never,
    });

    const button = await flows.beginAuthentication({});
    const autofill = await flows.beginAuthentication({ autofill: true });
    expect(h.cookies.store.has(CHALLENGE_COOKIE)).toBe(true);
    expect(h.cookies.store.has(AUTOFILL_CHALLENGE_COOKIE)).toBe(true);

    const result = await flows.passkeySignIn({
      response: auth.assert(button.challenge, prfInput()),
      next: "/",
    });
    expect(result).toEqual({ status: "unlocked", redirect: "/dashboard" });
    // The autofill challenge is untouched, and still only good for an autofill assertion.
    expect(h.cookies.store.has(CHALLENGE_COOKIE)).toBe(false);
    expect(h.cookies.store.has(AUTOFILL_CHALLENGE_COOKIE)).toBe(true);
    await expect(
      flows.passkeySignIn({ response: auth.assert(autofill.challenge, prfInput()), next: "/" }),
    ).rejects.toEqual(new PasskeyError("challenge_invalid"));
  });

  it("creates an Auth.js session and unlocks it (cb_unlock with the session's expiry)", async () => {
    const user = await newUser();
    const auth = await registered(user);
    h.user = null;
    h.cookies = createFakeCookies();
    vi.mocked(dataLayer.unlockWithPasskey).mockResolvedValue({
      familyId: "fam-1",
      familyKey: new Uint8Array(32) as never,
    });

    const before = Date.now();
    const result = await flows.passkeySignIn({ response: await assertion(auth), next: "/board" });
    expect(result).toEqual({ status: "unlocked", redirect: "/board" });

    // The data layer got the PRF output of this credential.
    const call = vi.mocked(dataLayer.unlockWithPasskey).mock.calls[0]![0];
    expect(call.userId).toBe(user.id);
    expect(call.credentialId).toBe(auth.credentialId);
    expect(Buffer.from(call.prfOutput).equals(auth.prfOutput(prfInput()))).toBe(true);

    // Same cookie Auth.js uses, pointing at a new database session.
    const session = h.cookies.store.get("authjs.session-token")!;
    expect(session.options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
    const row = await db.session.findUniqueOrThrow({ where: { sessionToken: session.value } });
    expect(row.userId).toBe(user.id);
    expect(row.expires.getTime()).toBeGreaterThanOrEqual(before + SESSION_MAX_AGE_MS - 1000);

    expect(vi.mocked(dataLayer.storeSessionUnlock)).toHaveBeenCalledWith({
      sessionToken: session.value,
      familyId: "fam-1",
      familyKey: expect.any(Uint8Array),
    });
    const unlock = h.cookies.store.get(UNLOCK_COOKIE)!;
    expect(unlock.value).toBe("unlock-key-from-data-layer");
    expect(unlock.options).toEqual({
      httpOnly: true,
      secure: false,
      sameSite: "lax",
      path: "/",
      expires: row.expires,
    });
  });

  it("asks for the passphrase when the credential has no wrap yet", async () => {
    const user = await newUser();
    const auth = await registered(user);
    const family = await db.family.create({ data: { nameEnc: "x" } });
    await db.membership.create({
      data: { familyId: family.id, userId: user.id, role: "owner", slot: "A" },
    });
    h.user = null;
    vi.mocked(dataLayer.unlockWithPasskey).mockResolvedValue(null);

    const result = await flows.passkeySignIn({ response: await assertion(auth), next: "/board" });
    expect(result).toEqual({
      status: "needs_passphrase",
      credentialId: auth.credentialId,
      redirect: "/unlock?next=%2Fboard",
    });
    expect(h.cookies.store.has("authjs.session-token")).toBe(true);
    expect(h.cookies.store.has(UNLOCK_COOKIE)).toBe(false);
  });

  it("sends someone without a family on (onboarding or their invite)", async () => {
    const user = await newUser();
    const auth = await registered(user);
    h.user = null;
    vi.mocked(dataLayer.unlockWithPasskey).mockResolvedValue(null);
    const result = await flows.passkeySignIn({
      response: await assertion(auth),
      next: "/invite/abc",
    });
    expect(result).toEqual({ status: "no_family", redirect: "/invite/abc" });
  });

  it("reuses the current session when already signed in, and refuses another user's passkey", async () => {
    const user = await newUser();
    const auth = await registered(user);
    const sessionToken = randomBytes(16).toString("hex");
    await db.session.create({
      data: { sessionToken, userId: user.id, expires: new Date(Date.now() + 86_400_000) },
    });
    h.cookies.jar.set("authjs.session-token", sessionToken);
    vi.mocked(dataLayer.unlockWithPasskey).mockResolvedValue({
      familyId: "fam-2",
      familyKey: new Uint8Array(32) as never,
    });
    await flows.passkeySignIn({ response: await assertion(auth), next: "/" });
    expect(vi.mocked(dataLayer.storeSessionUnlock).mock.calls[0]![0].sessionToken).toBe(
      sessionToken,
    );
    expect(await db.session.count({ where: { userId: user.id } })).toBe(1);

    const other = await newUser();
    h.user = other;
    await expect(
      flows.passkeySignIn({ response: await assertion(auth), next: "/" }),
    ).rejects.toEqual(new PasskeyError("wrong_account"));
  });

  it("never logs the PRF output", async () => {
    const user = await newUser();
    const auth = await registered(user);
    h.user = null;
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    vi.mocked(dataLayer.unlockWithPasskey).mockRejectedValue(new Error("boom"));
    const response = await assertion(auth);
    await expect(flows.passkeySignIn({ response, next: "/" })).rejects.toThrow("boom");
    const prf = Buffer.from(auth.prfOutput(prfInput())).toString("base64url");
    const logged = spies.flatMap((s) => s.mock.calls).map((args) => JSON.stringify(args));
    expect(logged.some((line) => line.includes(prf))).toBe(false);
    spies.forEach((s) => s.mockRestore());
  });
});

describe("unlock attempts", () => {
  it("reports tries left and an active lockout", async () => {
    const user = await newUser();
    const family = await db.family.create({ data: { nameEnc: "x" } });
    await db.membership.create({
      data: { familyId: family.id, userId: user.id, role: "owner", slot: "A", failedUnlocks: 3 },
    });
    expect(await flows.unlockAttempts(user.id)).toEqual({ attemptsLeft: 2, lockedUntil: null });
    const until = new Date(Date.now() + 60_000);
    await db.membership.update({
      where: { userId: user.id },
      data: { failedUnlocks: 5, unlockLockedUntil: until },
    });
    expect(await flows.unlockAttempts(user.id)).toEqual({ attemptsLeft: 0, lockedUntil: until });
  });
});
