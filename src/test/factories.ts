import { db } from "@/lib/db";
import { newId } from "@/lib/ids";
import { identity, type Actor, type FamilyKey } from "@/server/crypto";
import { familyCipher, type FamilyCipher } from "@/server/crypto/core";
import { createFamily } from "@/server/families";
import { acceptInvite, createInvite } from "@/server/invites";
import {
  decryptCommitment,
  decryptExpense,
  decryptReviewEvent,
  decryptSplit,
  encryptNewExpense,
} from "@/server/records";

/** The family passphrase of every test family. */
export const TEST_PASSPHRASE = "correct horse battery staple";

/**
 * Creates users and families for database tests through the real key code (local key provider),
 * and cleans them all up afterwards. `as(userId)` is that user as an unlocked Actor: the family
 * key of their family, as a session unlocked with their passkey would have it.
 */
export function testWorld(prefix: string) {
  const run = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const userIds: string[] = [];
  const keys = new Map<string, FamilyKey>();

  const emailOf = (who: string) => `${who}-${run}@world.test`;

  /** The user as an Actor, unlocked when they belong to a family made here. */
  const as = (userId: string): Actor => ({ userId, familyKey: keys.get(userId) ?? null });
  /** The user with a session that isn't unlocked. */
  const locked = (userId: string): Actor => ({ userId, familyKey: null });
  /** Remembers the family key for a user who joined a family outside these helpers. */
  const remember = (userId: string, familyKey: FamilyKey) => keys.set(userId, familyKey);

  async function newUser(who: string, name?: string) {
    const ids = await identity();
    const id = newId();
    const email = emailOf(who);
    await db.user.create({
      data: {
        id,
        emailEnc: ids.encUserEmail(id, email),
        emailHash: ids.emailHash(email),
        nameEnc: name ? ids.encUserName(id, name) : null,
      },
    });
    userIds.push(id);
    return id;
  }

  /** A family owned by `userId` (no partner yet). Returns its ids and key. */
  async function family(
    userId: string,
    options: { familyName?: string; yourName?: string; year?: number; currency?: string } = {},
  ) {
    const { familyId, familyKey } = await createFamily(as(userId), {
      familyName: options.familyName ?? "Rivera family",
      yourName: options.yourName ?? "Daniel",
      currency: options.currency ?? "USD",
      year: options.year ?? 2027,
      passphrase: TEST_PASSPHRASE,
    });
    remember(userId, familyKey);
    const budgetYear = await db.budgetYear.findFirstOrThrow({ where: { familyId } });
    return { familyId, familyKey, budgetYearId: budgetYear.id };
  }

  /** A family with both partners joined. */
  async function couple(familyName = "Rivera family", year = 2027) {
    const owner = await newUser(`owner-${userIds.length}`);
    const partnerWho = `partner-${userIds.length}`;
    const partner = await newUser(partnerWho);
    const { familyId, familyKey, budgetYearId } = await family(owner, { familyName, year });
    const { token } = await createInvite(as(owner), { email: emailOf(partnerWho) });
    const joined = await acceptInvite(as(partner), {
      token,
      yourName: "Maria",
      passphrase: TEST_PASSPHRASE,
    });
    remember(partner, joined.familyKey);
    return {
      owner,
      partner,
      familyId,
      budgetYearId,
      familyKey,
      /** Encrypts and decrypts this family's values, for rows written directly in tests. */
      crypto: familyCipher(familyId, familyKey),
    };
  }

  async function cleanup() {
    await db.family.deleteMany({ where: { memberships: { some: { userId: { in: userIds } } } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }

  return { emailOf, newUser, family, couple, as, locked, remember, cleanup };
}

interface FamilyRef {
  familyId: string;
  budgetYearId: string;
  crypto: FamilyCipher;
}

export interface TestExpense {
  category: string;
  subcategory: string;
  bucket: "regular" | "special";
  amount: number;
  previousAmount?: number | null;
  source?: "import" | "manual";
  state?: "active" | "removed" | "missing_from_import";
  createdBy: string;
}

/** Writes expenses straight into the database, encrypted like the app does. Returns their ids. */
export async function insertExpenses(family: FamilyRef, rows: readonly TestExpense[]) {
  const data = rows.map((row) => {
    const id = newId();
    return {
      id,
      familyId: family.familyId,
      budgetYearId: family.budgetYearId,
      ...encryptNewExpense(family.crypto, id, {
        category: row.category,
        subcategory: row.subcategory,
        amount: row.amount,
        previousAmount: row.previousAmount ?? null,
      }),
      bucket: row.bucket,
      source: row.source ?? ("import" as const),
      state: row.state ?? ("active" as const),
      createdBy: row.createdBy,
    };
  });
  await db.expense.createMany({ data });
  return data.map((d) => d.id);
}

/** The year's expenses with their values decrypted. */
export async function readExpenses(family: FamilyRef) {
  const rows = await db.expense.findMany({
    where: { familyId: family.familyId, budgetYearId: family.budgetYearId },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((row) => ({ ...row, ...decryptExpense(family.crypto, row) }));
}

/** One expense, found by its subcategory. */
export async function expenseBySubcategory(family: FamilyRef, subcategory: string) {
  const found = (await readExpenses(family)).find((e) => e.subcategory === subcategory);
  if (!found) throw new Error(`No expense "${subcategory}"`);
  return found;
}

/** A commitment row's amounts, decrypted. Null when the user has none. */
export async function readCommitment(family: FamilyRef, userId: string) {
  const row = await db.commitment.findUnique({
    where: { budgetYearId_userId: { budgetYearId: family.budgetYearId, userId } },
  });
  return row ? { ...row, ...decryptCommitment(family.crypto, row) } : null;
}

/** The year's review log, decrypted, oldest first. */
export async function readReviewEvents(family: FamilyRef) {
  const rows = await db.reviewEvent.findMany({
    where: { familyId: family.familyId, budgetYearId: family.budgetYearId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows.map((row) => ({ ...row, ...decryptReviewEvent(family.crypto, row) }));
}

/** An allocation's split, decrypted. */
export const splitOf = (family: FamilyRef, a: { id: string; splitPercentAEnc: string | null }) =>
  decryptSplit(family.crypto, a);
