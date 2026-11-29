/**
 * `local` key provider: a 32-byte master key from `LOCAL_KEY_PROVIDER_KEY` (base64) or the file
 * named by `LOCAL_KEY_PROVIDER_FILE` (raw 32 bytes, or base64 text). For development, tests and
 * single-server installs. The master key never goes into the database.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { KeyContext, KeyProvider, WrappedKey } from "../key-provider";
import { decryptBytes, encryptBytes, KEY_BYTES } from "../primitives";
import { contextAad, type Env } from "./context";

export const LOCAL_PROVIDER_ID = "local";

function parseKey(raw: Buffer, source: string): Uint8Array {
  if (raw.length === KEY_BYTES) return new Uint8Array(raw);
  const decoded = Buffer.from(raw.toString("utf8").trim(), "base64");
  if (decoded.length === KEY_BYTES) return new Uint8Array(decoded);
  throw new Error(`${source} must hold a ${KEY_BYTES}-byte key (raw or base64)`);
}

export function loadLocalMasterKey(env: Env = process.env): Uint8Array {
  if (env.LOCAL_KEY_PROVIDER_KEY) {
    return parseKey(Buffer.from(env.LOCAL_KEY_PROVIDER_KEY, "utf8"), "LOCAL_KEY_PROVIDER_KEY");
  }
  if (env.LOCAL_KEY_PROVIDER_FILE) {
    return parseKey(readFileSync(env.LOCAL_KEY_PROVIDER_FILE), "LOCAL_KEY_PROVIDER_FILE");
  }
  throw new Error(
    "Set LOCAL_KEY_PROVIDER_KEY or LOCAL_KEY_PROVIDER_FILE for the local key provider",
  );
}

/** A short, non-secret fingerprint of the master key, so a wrap says which key made it. */
const fingerprint = (key: Uint8Array) =>
  createHash("sha256").update(key).digest("base64url").slice(0, 16);

export function localKeyProvider(masterKey: Uint8Array): KeyProvider {
  if (masterKey.length !== KEY_BYTES) throw new Error("The local master key must be 32 bytes");
  const keyRef = `local:${fingerprint(masterKey)}`;
  return {
    id: LOCAL_PROVIDER_ID,
    async wrap(plaintext: Uint8Array, context: KeyContext): Promise<WrappedKey> {
      const text = encryptBytes(masterKey, plaintext, contextAad(context));
      return { provider: LOCAL_PROVIDER_ID, keyRef, ciphertext: text };
    },
    async unwrap(wrapped: WrappedKey, context: KeyContext): Promise<Uint8Array> {
      if (wrapped.provider !== LOCAL_PROVIDER_ID) throw new Error("Not a local wrap");
      if (wrapped.keyRef !== keyRef) {
        throw new Error(`Wrapped by another local master key (${wrapped.keyRef})`);
      }
      return decryptBytes(masterKey, wrapped.ciphertext, contextAad(context));
    },
  };
}
