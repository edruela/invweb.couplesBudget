import { describe, expect, it } from "vitest";
import {
  canAcceptInvite,
  canCreateFamily,
  canInvite,
  inviteExpiry,
  nextFreeSlot,
  normalizeEmail,
} from "./family";

const now = new Date("2026-11-28T12:00:00Z");
const invite = {
  email: "Maria@Example.com",
  expiresAt: new Date("2026-12-01T00:00:00Z"),
  acceptedAt: null,
};
const accept = (overrides: Partial<Parameters<typeof canAcceptInvite>[0]> = {}) =>
  canAcceptInvite({
    invite,
    now,
    userEmail: "maria@example.com",
    userHasFamily: false,
    memberCount: 1,
    ...overrides,
  });

describe("family rules", () => {
  it("hands out slot A, then B, then nothing", () => {
    expect(nextFreeSlot([])).toBe("A");
    expect(nextFreeSlot(["A"])).toBe("B");
    expect(nextFreeSlot(["A", "B"])).toBeNull();
  });

  it("lets a user create a family only when they don't belong to one", () => {
    expect(canCreateFamily({ userHasFamily: false })).toEqual({ ok: true });
    expect(canCreateFamily({ userHasFamily: true })).toEqual({
      ok: false,
      error: "already_in_family",
    });
  });

  it("lets only the owner invite, once, and not themselves", () => {
    const base = {
      role: "owner" as const,
      memberCount: 1,
      inviterEmail: "daniel@example.com",
      inviteeEmail: "maria@example.com",
    };
    expect(canInvite(base)).toEqual({ ok: true });
    expect(canInvite({ ...base, role: "partner" })).toEqual({ ok: false, error: "not_owner" });
    expect(canInvite({ ...base, memberCount: 2 })).toEqual({ ok: false, error: "family_full" });
    expect(canInvite({ ...base, inviteeEmail: " Daniel@example.com" })).toEqual({
      ok: false,
      error: "invite_self",
    });
  });

  it("accepts a valid invite for the invited email, case-insensitively", () => {
    expect(accept()).toEqual({ ok: true });
  });

  it.each([
    [{ invite: null }, "invite_not_found"],
    [{ invite: { ...invite, acceptedAt: now } }, "invite_used"],
    [{ invite: { ...invite, expiresAt: now } }, "invite_expired"],
    [{ userEmail: "intruder@example.com" }, "invite_wrong_email"],
    [{ userHasFamily: true }, "already_in_family"],
    [{ memberCount: 2 }, "family_full"],
  ] as const)("rejects %o with %s", (overrides, error) => {
    expect(accept(overrides)).toEqual({ ok: false, error });
  });

  it("expires invites after seven days", () => {
    expect(inviteExpiry(now).toISOString()).toBe("2026-12-05T12:00:00.000Z");
  });

  it("normalizes emails", () => {
    expect(normalizeEmail("  Maria@Example.COM ")).toBe("maria@example.com");
  });
});
