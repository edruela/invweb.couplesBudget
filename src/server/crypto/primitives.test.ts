import { describe, expect, it } from "vitest";
import { familyCipher } from "./core";
import {
  aadFor,
  constantTimeEqual,
  DecryptError,
  decryptString,
  deriveFromPassphrase,
  encryptString,
  hkdf,
  hmac,
  newArgon2Params,
  randomKey,
  subKeys,
} from "./primitives";

const key = randomKey();
const aad = aadFor("Expense", "amount", "fam1", "row1");

describe("AES-256-GCM", () => {
  it("round-trips text in the v1 format", () => {
    const text = encryptString(key, "Groceries ✓", aad);
    expect(text).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
    expect(text).not.toContain("Groceries");
    expect(decryptString(key, text, aad)).toBe("Groceries ✓");
  });

  it("uses a fresh nonce every time", () => {
    expect(encryptString(key, "same", aad)).not.toBe(encryptString(key, "same", aad));
  });

  it("detects tampering", () => {
    const text = encryptString(key, "120000", aad);
    const raw = Buffer.from(text.slice(3), "base64url");
    raw[raw.length - 20]! ^= 1;
    const tampered = `v1.${raw.toString("base64url")}`;
    expect(() => decryptString(key, tampered, aad)).toThrow(DecryptError);
    expect(() => decryptString(key, "v1.AAAA", aad)).toThrow(DecryptError);
    expect(() => decryptString(key, "v2.AAAA", aad)).toThrow(DecryptError);
  });

  it("fails with the wrong key", () => {
    const text = encryptString(key, "secret", aad);
    expect(() => decryptString(randomKey(), text, aad)).toThrow(DecryptError);
  });

  it("binds the value to its table, column, family and row (AAD)", () => {
    const text = encryptString(key, "secret", aad);
    for (const other of [
      aadFor("Expense", "amount", "fam1", "row2"), // another row
      aadFor("Expense", "category", "fam1", "row1"), // another column
      aadFor("Commitment", "amount", "fam1", "row1"), // another table
      aadFor("Expense", "amount", "fam2", "row1"), // another family
    ]) {
      expect(() => decryptString(key, text, other)).toThrow(DecryptError);
    }
  });
});

describe("family cipher", () => {
  const familyKey = randomKey();
  const a = familyCipher("famA", familyKey);

  it("round-trips strings, integers and JSON", () => {
    expect(a.dec("Family", "name", "famA", a.enc("Family", "name", "famA", "Riveras"))).toBe(
      "Riveras",
    );
    expect(a.decInt("Expense", "amount", "e1", a.encInt("Expense", "amount", "e1", 9999))).toBe(
      9999,
    );
    expect(a.decIntOpt("Expense", "previousAmount", "e1", null)).toBeNull();
    const json = a.encJson("ReviewEvent", "after", "r1", { cover: { kind: "none" } });
    expect(a.decJson("ReviewEvent", "after", "r1", json)).toEqual({ cover: { kind: "none" } });
    expect(a.encJson("ReviewEvent", "before", "r1", null)).toBeNull();
  });

  it("refuses non-integers for money", () => {
    expect(() => a.encInt("Expense", "amount", "e1", 1.5)).toThrow();
  });

  it("can't move a value to another row or another family, even with the same key", () => {
    const text = a.encInt("Expense", "amount", "e1", 100);
    expect(() => a.decInt("Expense", "amount", "e2", text)).toThrow(DecryptError);
    const b = familyCipher("famB", familyKey);
    expect(() => b.decInt("Expense", "amount", "e1", text)).toThrow(DecryptError);
  });

  it("computes the line key as a case- and space-insensitive blind index", () => {
    expect(a.lineKey("Food", "Dining  out")).toBe(a.lineKey(" food ", "DINING OUT"));
    expect(a.lineKey("Food", "Dining out")).not.toBe(a.lineKey("Food", "Groceries"));
    expect(a.lineKey("Food", "Dining out")).toMatch(/^[0-9a-f]{64}$/);
    // Another family's key gives another index for the same names.
    expect(familyCipher("famA", randomKey()).lineKey("Food", "Dining out")).not.toBe(
      a.lineKey("Food", "Dining out"),
    );
  });
});

describe("key derivation", () => {
  it("derives distinct data and lookup sub-keys", () => {
    const keys = subKeys(key);
    expect(Buffer.from(keys.data)).not.toEqual(Buffer.from(keys.lookup));
    expect(Buffer.from(subKeys(key).data)).toEqual(Buffer.from(keys.data));
  });

  it("HKDF depends on the salt and info", () => {
    const ikm = randomKey();
    const x = hkdf(ikm, "info", new Uint8Array([1]));
    expect(Buffer.from(hkdf(ikm, "info", new Uint8Array([2])))).not.toEqual(Buffer.from(x));
    expect(Buffer.from(hkdf(ikm, "other", new Uint8Array([1])))).not.toEqual(Buffer.from(x));
  });

  it("HMAC is deterministic per key", () => {
    expect(hmac(key, "x")).toBe(hmac(key, "x"));
    expect(hmac(randomKey(), "x")).not.toBe(hmac(key, "x"));
  });

  it("Argon2id: same passphrase and salt give the same key; the doc's parameters", async () => {
    const params = newArgon2Params();
    expect(params).toMatchObject({
      alg: "argon2id",
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });
    expect(Buffer.from(params.salt, "base64url")).toHaveLength(16);
    const fast = { ...params, memoryCost: 1024, timeCost: 1 };
    const one = await deriveFromPassphrase("correct horse battery", fast);
    expect(one).toHaveLength(32);
    expect(Buffer.from(await deriveFromPassphrase("correct horse battery", fast))).toEqual(
      Buffer.from(one),
    );
    expect(Buffer.from(await deriveFromPassphrase("correct horse batterY", fast))).not.toEqual(
      Buffer.from(one),
    );
    expect(
      Buffer.from(await deriveFromPassphrase("correct horse battery", newArgon2Params())),
    ).not.toEqual(Buffer.from(one));
  });
});

describe("constantTimeEqual", () => {
  it("compares bytes and strings", () => {
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
  });
});
