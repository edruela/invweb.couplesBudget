/**
 * Crypto primitives (docs/encryption.md). Pure functions over `node:crypto` and Argon2id.
 * No database and no `server-only`, so the seed script and the end-to-end helpers can use them.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { hashRaw } from "@node-rs/argon2";

export const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const FORMAT = "v1";

/** Versioned HKDF info strings. Changing one makes every value derived from it unreadable. */
export const INFO = {
  data: "couples-budget/v1/data",
  lookup: "couples-budget/v1/lookup",
  passkeyWrap: "couples-budget/v1/passkey-wrap",
} as const;

/** Thrown when a ciphertext can't be decrypted: wrong key, wrong AAD, tampered or malformed. */
export class DecryptError extends Error {
  constructor(message = "decrypt_failed") {
    super(message);
    this.name = "DecryptError";
  }
}

export function randomKey(bytes = KEY_BYTES): Uint8Array {
  return new Uint8Array(randomBytes(bytes));
}

export const toBase64Url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");
export const fromBase64Url = (text: string): Uint8Array =>
  new Uint8Array(Buffer.from(text, "base64url"));

function requireKey(key: Uint8Array) {
  if (key.length !== KEY_BYTES) throw new Error(`Expected a ${KEY_BYTES}-byte key`);
}

/**
 * AES-256-GCM. Returns `v1.<base64url(nonce ‖ ciphertext ‖ tag)>`. The AAD says where the value
 * belongs (`<table>.<column>|<familyId>|<rowId>`): decrypting with any other AAD fails.
 */
export function encryptBytes(key: Uint8Array, plaintext: Uint8Array, aad: string): string {
  requireKey(key);
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${FORMAT}.${Buffer.concat([nonce, body, tag]).toString("base64url")}`;
}

export function decryptBytes(key: Uint8Array, text: string, aad: string): Uint8Array {
  requireKey(key);
  const dot = text.indexOf(".");
  if (dot < 0 || text.slice(0, dot) !== FORMAT) throw new DecryptError("unknown_format");
  const raw = Buffer.from(text.slice(dot + 1), "base64url");
  if (raw.length < NONCE_BYTES + TAG_BYTES) throw new DecryptError("too_short");
  const nonce = raw.subarray(0, NONCE_BYTES);
  const tag = raw.subarray(raw.length - TAG_BYTES);
  const body = raw.subarray(NONCE_BYTES, raw.length - TAG_BYTES);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(tag);
    return new Uint8Array(Buffer.concat([decipher.update(body), decipher.final()]));
  } catch {
    throw new DecryptError();
  }
}

export const encryptString = (key: Uint8Array, plaintext: string, aad: string): string =>
  encryptBytes(key, new Uint8Array(Buffer.from(plaintext, "utf8")), aad);

export const decryptString = (key: Uint8Array, text: string, aad: string): string =>
  Buffer.from(decryptBytes(key, text, aad)).toString("utf8");

/** HKDF-SHA-256. */
export function hkdf(
  ikm: Uint8Array,
  info: string,
  salt: Uint8Array = new Uint8Array(0),
  length = KEY_BYTES,
): Uint8Array {
  return new Uint8Array(hkdfSync("sha256", ikm, salt, info, length));
}

/** HMAC-SHA-256, hex. Used for blind indexes (lookups without the plain value). */
export function hmac(key: Uint8Array, data: string): string {
  return createHmac("sha256", key).update(data, "utf8").digest("hex");
}

/** Constant-time comparison of two byte strings or texts. Different lengths are unequal. */
export function constantTimeEqual(a: Uint8Array | string, b: Uint8Array | string): boolean {
  const x = typeof a === "string" ? Buffer.from(a, "utf8") : Buffer.from(a);
  const y = typeof b === "string" ? Buffer.from(b, "utf8") : Buffer.from(b);
  if (x.length !== y.length) return false;
  return timingSafeEqual(x, y);
}

/** The data-encryption and lookup sub-keys of a family key or the app key. */
export interface SubKeys {
  data: Uint8Array;
  lookup: Uint8Array;
}

export function subKeys(root: Uint8Array): SubKeys {
  requireKey(root);
  return { data: hkdf(root, INFO.data), lookup: hkdf(root, INFO.lookup) };
}

// ---------- Argon2id ----------

export interface Argon2Params {
  alg: "argon2id";
  /** KiB */
  memoryCost: number;
  timeCost: number;
  parallelism: number;
  /** base64url, 16 bytes */
  salt: string;
}

/** docs/encryption.md: 64 MiB, 3 iterations, parallelism 1, 16-byte random salt. */
export function newArgon2Params(): Argon2Params {
  return {
    alg: "argon2id",
    memoryCost: 64 * 1024,
    timeCost: 3,
    parallelism: 1,
    salt: toBase64Url(randomKey(16)),
  };
}

export async function deriveFromPassphrase(
  passphrase: string,
  params: Argon2Params,
): Promise<Uint8Array> {
  if (params.alg !== "argon2id") throw new Error("Unsupported KDF");
  const raw = await hashRaw(passphrase.normalize("NFC"), {
    algorithm: 2, // Argon2id
    memoryCost: params.memoryCost,
    timeCost: params.timeCost,
    parallelism: params.parallelism,
    outputLen: KEY_BYTES,
    salt: Buffer.from(params.salt, "base64url"),
  });
  return new Uint8Array(raw);
}

/** AAD for a stored value: `<table>.<column>|<familyId>|<rowId>`. */
export function aadFor(table: string, column: string, familyId: string, rowId: string): string {
  return `${table}.${column}|${familyId}|${rowId}`;
}
