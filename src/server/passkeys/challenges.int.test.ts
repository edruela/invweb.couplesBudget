import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { consumeChallenge, hashToken, issueChallenge } from "./challenges";
import { CHALLENGE_TTL_MS } from "./config";
import { PasskeyError } from "./errors";

const issuedTokens: string[] = [];

async function issue(
  purpose: "registration" | "authentication",
  userId: string | null,
  now?: Date,
) {
  const c = await issueChallenge({ purpose, userId, now });
  issuedTokens.push(c.token);
  return c;
}

const invalid = (p: Promise<unknown>) =>
  expect(p).rejects.toEqual(new PasskeyError("challenge_invalid"));

afterAll(async () => {
  await db.webAuthnChallenge.deleteMany({
    where: { tokenHash: { in: issuedTokens.map(hashToken) } },
  });
});

describe("WebAuthn challenges", () => {
  it("stores only a hash of the browser token, and expires after 5 minutes", async () => {
    const now = new Date();
    const c = await issue("authentication", null, now);
    const row = await db.webAuthnChallenge.findUnique({ where: { tokenHash: hashToken(c.token) } });
    expect(row?.challenge).toBe(c.challenge);
    expect(row?.tokenHash).not.toBe(c.token);
    expect(c.expiresAt.getTime() - now.getTime()).toBe(CHALLENGE_TTL_MS);
  });

  it("can be used once", async () => {
    const c = await issue("authentication", null);
    await expect(
      consumeChallenge({ token: c.token, purpose: "authentication", userId: null }),
    ).resolves.toBe(c.challenge);
    await invalid(consumeChallenge({ token: c.token, purpose: "authentication", userId: null }));
  });

  it("only one of two concurrent uses wins", async () => {
    const c = await issue("authentication", null);
    const results = await Promise.allSettled([
      consumeChallenge({ token: c.token, purpose: "authentication", userId: null }),
      consumeChallenge({ token: c.token, purpose: "authentication", userId: null }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("is refused once expired (and is gone afterwards)", async () => {
    const past = new Date(Date.now() - CHALLENGE_TTL_MS - 1000);
    const c = await issue("registration", "user-x", past);
    await invalid(consumeChallenge({ token: c.token, purpose: "registration", userId: "user-x" }));
    expect(await db.webAuthnChallenge.count({ where: { tokenHash: hashToken(c.token) } })).toBe(0);
  });

  it("is bound to its purpose and its user", async () => {
    const a = await issue("registration", "user-a");
    await invalid(
      consumeChallenge({ token: a.token, purpose: "authentication", userId: "user-a" }),
    );
    const b = await issue("authentication", "user-a");
    await invalid(
      consumeChallenge({ token: b.token, purpose: "authentication", userId: "user-b" }),
    );
    const c = await issue("authentication", null);
    await invalid(
      consumeChallenge({ token: c.token, purpose: "authentication", userId: "user-a" }),
    );
  });

  it("refuses a missing or unknown token", async () => {
    await invalid(consumeChallenge({ token: undefined, purpose: "authentication", userId: null }));
    await invalid(consumeChallenge({ token: "nope", purpose: "authentication", userId: null }));
  });
});
