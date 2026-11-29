/**
 * Generic key provider adapter (docs/encryption.md). The rest of the app only sees this
 * interface; adapters for Google Cloud KMS, AWS KMS, a local key file, … live in ./providers.
 */
export interface KeyContext {
  purpose: "family-key" | "app-key";
  /** Bound into the wrap as additional authenticated data / encryption context. */
  familyId?: string;
}

export interface WrappedKey {
  /** Adapter id that produced the wrap, e.g. "local", "gcp-kms". Used to pick the unwrapper. */
  provider: string;
  /** Provider key name/version, e.g. a KMS key version resource name. */
  keyRef: string;
  /** base64url */
  ciphertext: string;
}

export interface KeyProvider {
  readonly id: string;
  wrap(plaintext: Uint8Array, context: KeyContext): Promise<WrappedKey>;
  unwrap(wrapped: WrappedKey, context: KeyContext): Promise<Uint8Array>;
}
