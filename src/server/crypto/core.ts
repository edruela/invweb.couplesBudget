/**
 * Key handling over a Prisma client (docs/encryption.md): the app key, identity encryption, the
 * family key wraps (recovery passphrase and passkeys) and the per-session unlock.
 *
 * No `server-only` and only relative imports: the seed script and the end-to-end helpers use
 * this module outside Next.js. The app uses it through ./index.ts, bound to the app's client.
 */
import { createHash } from "node:crypto";
import { normalizeEmail } from "../../domain/family";
import { expenseKey } from "../../domain/import";
import type { Prisma, PrismaClient } from "../../generated/prisma/client";
import type { FamilyKey } from "./contract";
import type { KeyContext } from "./key-provider";
import {
  aadFor,
  constantTimeEqual,
  DecryptError,
  decryptBytes,
  decryptString,
  deriveFromPassphrase,
  encryptBytes,
  encryptString,
  fromBase64Url,
  hkdf,
  hmac,
  INFO,
  KEY_BYTES,
  newArgon2Params,
  randomKey,
  subKeys,
  toBase64Url,
  type Argon2Params,
  type SubKeys,
} from "./primitives";
import { parseWrappedKey, type KeyProviderRegistry } from "./providers";

export type Client = PrismaClient | Prisma.TransactionClient;

export const asFamilyKey = (bytes: Uint8Array): FamilyKey => {
  if (bytes.length !== KEY_BYTES) throw new Error("A family key is 32 bytes");
  return bytes as FamilyKey;
};

export const generateFamilyKey = (): FamilyKey => asFamilyKey(randomKey());

const isUniqueViolation = (error: unknown) =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";

// ---------- App key and identity ----------

export const APP_KEY_ID = "app";
const APP_KEY_CONTEXT: KeyContext = { purpose: "app-key" };
/** familyId part of the AAD for values under the app key that don't belong to a family. */
const NO_FAMILY = "-";

/** Loads the installation's app key, creating it on first use. */
export async function loadAppKey(
  client: PrismaClient,
  providers: KeyProviderRegistry,
): Promise<SubKeys> {
  let row = await client.appKey.findUnique({ where: { id: APP_KEY_ID } });
  if (!row) {
    const key = randomKey();
    const wrapped = await providers.wrap(key, APP_KEY_CONTEXT);
    try {
      row = await client.appKey.create({
        data: { id: APP_KEY_ID, wrapped: { ...wrapped } },
      });
    } catch (error) {
      // Another process created it first: use theirs.
      if (!isUniqueViolation(error)) throw error;
      row = await client.appKey.findUniqueOrThrow({ where: { id: APP_KEY_ID } });
    }
  }
  const key = await providers.unwrap(parseWrappedKey(row.wrapped), APP_KEY_CONTEXT);
  return subKeys(key);
}

/** Names and emails, encrypted with the app key; emails found through a blind index. */
export function identityCipher(app: SubKeys) {
  const enc = (aad: string, value: string) => encryptString(app.data, value, aad);
  const dec = (aad: string, text: string) => decryptString(app.data, text, aad);
  return {
    emailHash: (email: string) => hmac(app.lookup, `email:${normalizeEmail(email)}`),
    encUserEmail: (userId: string, email: string) =>
      enc(aadFor("User", "email", NO_FAMILY, userId), normalizeEmail(email)),
    decUserEmail: (userId: string, text: string) =>
      dec(aadFor("User", "email", NO_FAMILY, userId), text),
    encUserName: (userId: string, name: string) =>
      enc(aadFor("User", "name", NO_FAMILY, userId), name),
    decUserName: (userId: string, text: string | null) =>
      text === null ? null : dec(aadFor("User", "name", NO_FAMILY, userId), text),
    encInviteEmail: (familyId: string, inviteId: string, email: string) =>
      enc(aadFor("Invite", "email", familyId, inviteId), normalizeEmail(email)),
    decInviteEmail: (familyId: string, inviteId: string, text: string) =>
      dec(aadFor("Invite", "email", familyId, inviteId), text),
    /** A user row with `nameEnc`/`emailEnc` as plain `name`/`email`. */
    user<T extends { id: string; nameEnc: string | null; emailEnc: string }>(row: T) {
      const { nameEnc, emailEnc, ...rest } = row;
      return {
        ...rest,
        name: nameEnc === null ? null : dec(aadFor("User", "name", NO_FAMILY, row.id), nameEnc),
        email: dec(aadFor("User", "email", NO_FAMILY, row.id), emailEnc),
      };
    },
  };
}

export type IdentityCipher = ReturnType<typeof identityCipher>;

// ---------- Family data ----------

/**
 * Encrypts and decrypts one family's values with AAD `<table>.<column>|<familyId>|<rowId>`, and
 * computes blind indexes. Numbers are stored as decimal strings, JSON as its serialized text.
 */
export function familyCipher(familyId: string, familyKey: Uint8Array) {
  const keys = subKeys(familyKey);
  const aad = (table: string, column: string, rowId: string) =>
    aadFor(table, column, familyId, rowId);

  const enc = (table: string, column: string, rowId: string, value: string) =>
    encryptString(keys.data, value, aad(table, column, rowId));
  const dec = (table: string, column: string, rowId: string, text: string) =>
    decryptString(keys.data, text, aad(table, column, rowId));

  const encInt = (table: string, column: string, rowId: string, value: number) => {
    if (!Number.isSafeInteger(value)) throw new Error(`${table}.${column} must be an integer`);
    return enc(table, column, rowId, String(value));
  };
  const decInt = (table: string, column: string, rowId: string, text: string) => {
    const value = Number(dec(table, column, rowId, text));
    if (!Number.isSafeInteger(value)) throw new DecryptError("not_an_integer");
    return value;
  };

  return {
    familyId,
    enc,
    dec,
    encInt,
    decInt,
    encOpt: (table: string, column: string, rowId: string, value: string | null) =>
      value === null ? null : enc(table, column, rowId, value),
    decOpt: (table: string, column: string, rowId: string, text: string | null) =>
      text === null ? null : dec(table, column, rowId, text),
    encIntOpt: (table: string, column: string, rowId: string, value: number | null) =>
      value === null ? null : encInt(table, column, rowId, value),
    decIntOpt: (table: string, column: string, rowId: string, text: string | null) =>
      text === null ? null : decInt(table, column, rowId, text),
    encJson: (table: string, column: string, rowId: string, value: unknown) =>
      value === null || value === undefined
        ? null
        : enc(table, column, rowId, JSON.stringify(value)),
    decJson: (table: string, column: string, rowId: string, text: string | null): unknown =>
      text === null ? null : (JSON.parse(dec(table, column, rowId, text)) as unknown),
    /**
     * Blind index of category + subcategory (case- and space-insensitive): the database
     * enforces uniqueness and imports match on it without seeing the names.
     */
    lineKey: (category: string, subcategory: string) =>
      hmac(keys.lookup, `expense-line:${expenseKey(category, subcategory)}`),
  };
}

export type FamilyCipher = ReturnType<typeof familyCipher>;

// ---------- Family key wraps ----------

const familyContext = (familyId: string): KeyContext => ({ purpose: "family-key", familyId });
const RECOVERY_AAD = (familyId: string) =>
  aadFor("FamilyKeyWrap", "recovery", familyId, "recovery");
const PASSKEY_AAD = (familyId: string, credentialId: string) =>
  aadFor("FamilyKeyWrap", "passkey", familyId, credentialId);

interface PasskeyKdf {
  alg: "hkdf-sha256";
  info: string;
  /** The credential id (base64url): HKDF salt. */
  salt: string;
}

/** Writes the family's one recovery wrap: Argon2id(passphrase) → AES-GCM → key provider. */
export async function writeRecoveryWrap(
  client: Client,
  providers: KeyProviderRegistry,
  input: { familyId: string; familyKey: FamilyKey; passphrase: string },
) {
  const kdf = newArgon2Params();
  const wrapKey = await deriveFromPassphrase(input.passphrase, kdf);
  const inner = encryptBytes(wrapKey, input.familyKey, RECOVERY_AAD(input.familyId));
  const wrapped = await providers.wrap(
    new Uint8Array(Buffer.from(inner, "utf8")),
    familyContext(input.familyId),
  );
  await client.familyKeyWrap.create({
    data: {
      familyId: input.familyId,
      kind: "recovery",
      wrapped: { ...wrapped },
      kdf: { ...kdf },
    },
  });
}

/** The family key from the recovery wrap, or null when the passphrase is wrong. */
export async function recoverFamilyKey(
  client: Client,
  providers: KeyProviderRegistry,
  input: { familyId: string; passphrase: string },
): Promise<FamilyKey | null> {
  const wrap = await client.familyKeyWrap.findFirst({
    where: { familyId: input.familyId, kind: "recovery" },
    orderBy: { createdAt: "asc" },
  });
  if (!wrap) throw new Error("This family has no recovery wrap");
  const inner = await providers.unwrap(
    parseWrappedKey(wrap.wrapped),
    familyContext(input.familyId),
  );
  const wrapKey = await deriveFromPassphrase(input.passphrase, wrap.kdf as unknown as Argon2Params);
  try {
    return asFamilyKey(
      decryptBytes(wrapKey, Buffer.from(inner).toString("utf8"), RECOVERY_AAD(input.familyId)),
    );
  } catch (error) {
    if (error instanceof DecryptError) return null;
    throw error;
  }
}

/** Wrap key for a passkey: HKDF(PRF output, salt = credential id). */
function passkeyWrapKey(prfOutput: Uint8Array, credentialId: string): Uint8Array {
  if (prfOutput.length < 32) throw new Error("PRF output too short");
  return hkdf(prfOutput, INFO.passkeyWrap, new Uint8Array(Buffer.from(credentialId, "utf8")));
}

export async function writePasskeyWrap(
  client: Client,
  providers: KeyProviderRegistry,
  input: {
    familyId: string;
    userId: string;
    credentialId: string;
    prfOutput: Uint8Array;
    familyKey: FamilyKey;
  },
) {
  const inner = encryptBytes(
    passkeyWrapKey(input.prfOutput, input.credentialId),
    input.familyKey,
    PASSKEY_AAD(input.familyId, input.credentialId),
  );
  const wrapped = await providers.wrap(
    new Uint8Array(Buffer.from(inner, "utf8")),
    familyContext(input.familyId),
  );
  const kdf: PasskeyKdf = { alg: "hkdf-sha256", info: INFO.passkeyWrap, salt: input.credentialId };
  const data = {
    familyId: input.familyId,
    kind: "passkey" as const,
    userId: input.userId,
    credentialId: input.credentialId,
    wrapped: { ...wrapped },
    kdf: { ...kdf },
  };
  await client.familyKeyWrap.upsert({
    where: { credentialId: input.credentialId },
    create: data,
    update: data,
  });
}

/**
 * The family key from a passkey wrap. Null when this credential has no wrap for this user, or
 * the user is no longer a member of the wrap's family. Throws DecryptError for a wrong PRF output.
 */
export async function unwrapWithPasskey(
  client: Client,
  providers: KeyProviderRegistry,
  input: { userId: string; credentialId: string; prfOutput: Uint8Array },
): Promise<{ familyId: string; familyKey: FamilyKey } | null> {
  const wrap = await client.familyKeyWrap.findUnique({
    where: { credentialId: input.credentialId },
  });
  if (!wrap || wrap.kind !== "passkey" || wrap.userId !== input.userId) return null;
  const member = await client.membership.findFirst({
    where: { userId: input.userId, familyId: wrap.familyId },
    select: { id: true },
  });
  if (!member) return null;
  const inner = await providers.unwrap(parseWrappedKey(wrap.wrapped), familyContext(wrap.familyId));
  const familyKey = decryptBytes(
    passkeyWrapKey(input.prfOutput, input.credentialId),
    Buffer.from(inner).toString("utf8"),
    PASSKEY_AAD(wrap.familyId, input.credentialId),
  );
  return { familyId: wrap.familyId, familyKey: asFamilyKey(familyKey) };
}

// ---------- Session unlock ----------

/** The session row is identified by a hash of its token in the AAD, never the token itself. */
const sessionAad = (familyId: string, sessionToken: string) =>
  aadFor(
    "Session",
    "unlockWrapped",
    familyId,
    createHash("sha256").update(sessionToken).digest("base64url"),
  );

export async function storeSessionUnlock(
  client: Client,
  input: { sessionToken: string; familyId: string; familyKey: FamilyKey },
): Promise<string> {
  const unlockKey = randomKey();
  const unlockWrapped = encryptBytes(
    unlockKey,
    input.familyKey,
    sessionAad(input.familyId, input.sessionToken),
  );
  const updated = await client.session.updateMany({
    where: { sessionToken: input.sessionToken, expires: { gt: new Date() } },
    data: { unlockWrapped, unlockFamilyId: input.familyId },
  });
  if (updated.count !== 1) throw new Error("No active session to unlock");
  return toBase64Url(unlockKey);
}

export async function readSessionUnlock(
  client: Client,
  input: { sessionToken: string; cookieValue: string },
): Promise<{ familyId: string; familyKey: FamilyKey } | null> {
  if (!input.sessionToken || !input.cookieValue) return null;
  const session = await client.session.findUnique({
    where: { sessionToken: input.sessionToken },
    select: { userId: true, expires: true, unlockWrapped: true, unlockFamilyId: true },
  });
  if (!session?.unlockWrapped || !session.unlockFamilyId) return null;
  if (session.expires <= new Date()) return null;
  const unlockKey = fromBase64Url(input.cookieValue);
  if (
    unlockKey.length !== KEY_BYTES ||
    !constantTimeEqual(toBase64Url(unlockKey), input.cookieValue)
  ) {
    return null;
  }
  // A partner who left the family can't keep reading it with an old session.
  const member = await client.membership.findFirst({
    where: { userId: session.userId, familyId: session.unlockFamilyId },
    select: { id: true },
  });
  if (!member) return null;
  try {
    const familyKey = decryptBytes(
      unlockKey,
      session.unlockWrapped,
      sessionAad(session.unlockFamilyId, input.sessionToken),
    );
    return { familyId: session.unlockFamilyId, familyKey: asFamilyKey(familyKey) };
  } catch (error) {
    if (error instanceof DecryptError) return null;
    throw error;
  }
}

// ---------- Passphrase attempt limit ----------

export const MAX_UNLOCK_ATTEMPTS = 5;
export const UNLOCK_LOCK_MS = 15 * 60 * 1000;

export type AttemptOutcome<T> =
  { ok: true; value: T } | { ok: false; reason: "wrong_passphrase" | "unlock_locked" };

/** Where attempts are counted: a Membership or an Invite row (same two columns). */
export function attemptCounter(client: Client, table: "membership" | "invite", id: string) {
  // The two delegates differ only in their types; both have failedUnlocks/unlockLockedUntil.
  const delegate = client[table] as unknown as {
    updateMany(args: { where: object; data: object }): Promise<{ count: number }>;
  };
  // From the fixed union above, never from input.
  const tableName = table === "membership" ? '"Membership"' : '"Invite"';
  return {
    /** Counts one attempt and returns the attempts so far; null while the row is locked. */
    async reserve(now: Date): Promise<number | null> {
      // One statement: the count returned is the one this attempt wrote. A separate read could
      // see a parallel attempt's lock() reset it to 0 and let an extra guess through.
      const rows = await client.$queryRawUnsafe<{ failedUnlocks: number }[]>(
        `UPDATE ${tableName} SET "failedUnlocks" = "failedUnlocks" + 1
         WHERE "id" = $1 AND ("unlockLockedUntil" IS NULL OR "unlockLockedUntil" <= $2)
         RETURNING "failedUnlocks"`,
        id,
        now,
      );
      return rows[0]?.failedUnlocks ?? null;
    },
    lock: (until: Date) =>
      delegate.updateMany({ where: { id }, data: { failedUnlocks: 0, unlockLockedUntil: until } }),
    reset: () =>
      delegate.updateMany({ where: { id }, data: { failedUnlocks: 0, unlockLockedUntil: null } }),
  };
}

export type AttemptCounter = ReturnType<typeof attemptCounter>;

/**
 * Runs a passphrase check under the attempt limit. The attempt is counted before the (slow)
 * check, so parallel guesses can't get past the limit. The fifth wrong passphrase in a row locks
 * the row for 15 minutes; a right one resets the count.
 */
export async function limitedAttempt<T>(
  counter: AttemptCounter,
  attempt: () => Promise<T | null>,
  now = new Date(),
): Promise<AttemptOutcome<T>> {
  const attempts = await counter.reserve(now);
  if (attempts === null) return { ok: false, reason: "unlock_locked" };
  const lockUntil = new Date(now.getTime() + UNLOCK_LOCK_MS);
  if (attempts > MAX_UNLOCK_ATTEMPTS) {
    await counter.lock(lockUntil);
    return { ok: false, reason: "unlock_locked" };
  }
  const value = await attempt();
  if (value !== null) {
    await counter.reset();
    return { ok: true, value };
  }
  if (attempts >= MAX_UNLOCK_ATTEMPTS) {
    await counter.lock(lockUntil);
    return { ok: false, reason: "unlock_locked" };
  }
  return { ok: false, reason: "wrong_passphrase" };
}
