import { randomBytes } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { ServiceError } from "@/server/errors";
import type { SessionUser } from "@/server/session";
import { createFakeCookies } from "@/test/passkey-mocks";
import { softAuthenticator } from "@/test/soft-authenticator";

const h = vi.hoisted(() => ({
  user: null as SessionUser | null,
  cookies: null as unknown as ReturnType<typeof import("@/test/passkey-mocks").createFakeCookies>,
}));

vi.mock("next/headers", () => ({ cookies: async () => h.cookies.jar }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/auth", () => ({ signOut: vi.fn(async () => undefined) }));
vi.mock("@/server/session", () => ({
  getSessionUser: async () => h.user,
  requireSessionUser: async () => h.user,
  requireMemberUser: async () => h.user,
}));
vi.mock("@/server/passkeys/data-layer", () => ({
  unlockWithPasskey: vi.fn(async () => null),
  storeSessionUnlock: vi.fn(async () => "unlock-key"),
  addPasskeyWrap: vi.fn(async () => undefined),
  unlockWithPassphrase: vi.fn(),
  createFamily: vi.fn(),
  acceptInvite: vi.fn(),
  readSessionUnlock: vi.fn(async () => null),
}));

process.env.AUTH_URL = "http://localhost:3121";
const { prfInput, UNLOCK_COOKIE } = await import("@/server/passkeys/config");
const flows = await import("@/server/passkeys/flows");
const dataLayer = await import("@/server/passkeys/data-layer");
const { signOut } = await import("@/auth");
const actions = await import("./unlock");
const idle = { status: "idle" } as const;

const userIds: string[] = [];

/** A signed-in family member with a registered passkey and a database session. */
async function member() {
  const row = await db.user.create({
    data: { emailEnc: "test", emailHash: randomBytes(16).toString("hex") },
  });
  userIds.push(row.id);
  const user = { id: row.id, email: "m@example.test", name: null };
  h.user = user;
  const auth = softAuthenticator({ rpID: "localhost", origin: "http://localhost:3121" });
  const reg = await flows.beginRegistration("Couples Budget");
  await flows.finishRegistration(auth.register(reg.challenge));
  const family = await db.family.create({ data: { nameEnc: "x" } });
  await db.membership.create({
    data: { familyId: family.id, userId: user.id, role: "owner", slot: "A" },
  });
  const sessionToken = randomBytes(16).toString("hex");
  await db.session.create({
    data: { sessionToken, userId: user.id, expires: new Date(Date.now() + 86_400_000) },
  });
  h.cookies.jar.set("authjs.session-token", sessionToken);
  return { user, auth, familyId: family.id, sessionToken };
}

async function formWithAssertion(
  auth: ReturnType<typeof softAuthenticator>,
  fields: Record<string, string>,
) {
  const options = await flows.beginAuthentication({});
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  form.set("assertion", JSON.stringify(auth.assert(options.challenge, prfInput())));
  return form;
}

beforeEach(() => {
  h.cookies = createFakeCookies();
  h.user = null;
  vi.clearAllMocks();
});

afterAll(async () => {
  await db.family.deleteMany({ where: { memberships: { some: { userId: { in: userIds } } } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("unlockWithPassphraseAction (new device)", () => {
  it("unlocks with the passphrase, then adds a wrap for this credential", async () => {
    const { user, auth, familyId, sessionToken } = await member();
    vi.mocked(dataLayer.unlockWithPassphrase).mockResolvedValue(new Uint8Array(32) as never);
    const form = await formWithAssertion(auth, {
      passphrase: "blue river morning",
      next: "/board",
    });

    await expect(actions.unlockWithPassphraseAction(idle, form)).rejects.toThrow("NEXT_REDIRECT");
    expect(dataLayer.unlockWithPassphrase).toHaveBeenCalledWith({
      userId: user.id,
      familyId,
      passphrase: "blue river morning",
    });
    const wrap = vi.mocked(dataLayer.addPasskeyWrap).mock.calls[0]![0];
    expect(wrap).toMatchObject({ familyId, userId: user.id, credentialId: auth.credentialId });
    expect(Buffer.from(wrap.prfOutput).equals(auth.prfOutput(prfInput()))).toBe(true);
    expect(vi.mocked(dataLayer.storeSessionUnlock).mock.calls[0]![0].sessionToken).toBe(
      sessionToken,
    );
    expect(h.cookies.store.get(UNLOCK_COOKIE)?.value).toBe("unlock-key");
  });

  it("reports a wrong passphrase with the tries left, and a lockout with its end", async () => {
    const { user, auth } = await member();
    vi.mocked(dataLayer.unlockWithPassphrase).mockImplementation(async () => {
      await db.membership.update({
        where: { userId: user.id },
        data: { failedUnlocks: { increment: 1 } },
      });
      throw new ServiceError("wrong_passphrase" as never);
    });
    const state = await actions.unlockWithPassphraseAction(
      idle,
      await formWithAssertion(auth, { passphrase: "nope nope nope", next: "/" }),
    );
    expect(state).toEqual({
      status: "error",
      error: "wrong_passphrase",
      attemptsLeft: 4,
      lockedUntil: undefined,
    });
    expect(dataLayer.addPasskeyWrap).not.toHaveBeenCalled();
    expect(h.cookies.store.has(UNLOCK_COOKIE)).toBe(false);

    const until = new Date(Date.now() + 15 * 60_000);
    await db.membership.update({
      where: { userId: user.id },
      data: { failedUnlocks: 5, unlockLockedUntil: until },
    });
    vi.mocked(dataLayer.unlockWithPassphrase).mockRejectedValue(
      new ServiceError("unlock_locked" as never),
    );
    const locked = await actions.unlockWithPassphraseAction(
      idle,
      await formWithAssertion(auth, { passphrase: "nope nope nope", next: "/" }),
    );
    expect(locked).toMatchObject({ error: "unlock_locked", lockedUntil: until.toISOString() });
  });

  it("needs a fresh assertion: a replayed one is refused", async () => {
    const { auth } = await member();
    vi.mocked(dataLayer.unlockWithPassphrase).mockResolvedValue(new Uint8Array(32) as never);
    const form = await formWithAssertion(auth, { passphrase: "blue river morning", next: "/" });
    await expect(actions.unlockWithPassphraseAction(idle, form)).rejects.toThrow("NEXT_REDIRECT");
    const again = await actions.unlockWithPassphraseAction(idle, form);
    expect(again).toEqual({ status: "error", error: "challenge_invalid", fields: undefined });
  });
});

describe("createFamilyUnlockedAction", () => {
  it("checks the passphrase fields before asking anything else", async () => {
    h.user = { id: "u1", email: "x@example.test", name: null };
    const form = new FormData();
    form.set("passphrase", "short");
    form.set("passphraseConfirm", "short");
    const state = await actions.createFamilyUnlockedAction(idle, form);
    expect(state).toEqual({
      status: "error",
      error: "invalid_input",
      fields: { passphrase: "too_short", understood: "required" },
    });
    expect(dataLayer.createFamily).not.toHaveBeenCalled();
  });
});

describe("signOutAction", () => {
  it("clears cb_unlock and signs out", async () => {
    h.cookies.jar.set(UNLOCK_COOKIE, "unlock-key");
    const form = new FormData();
    form.set("redirectTo", "/signin");
    await actions.signOutAction(form);
    expect(h.cookies.store.has(UNLOCK_COOKIE)).toBe(false);
    expect(signOut).toHaveBeenCalledWith({ redirectTo: "/signin" });
  });
});
