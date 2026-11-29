/**
 * Key provider registry. `KEY_PROVIDER` picks the adapter for new wraps; unwrapping uses the
 * adapter named in the wrapped key, so keys wrapped before a provider switch keep working (as
 * long as that provider is still configured). Adding a provider = one file plus one entry here.
 */
import type { KeyContext, KeyProvider, WrappedKey } from "../key-provider";
import { awsKmsFromEnv, AWS_PROVIDER_ID } from "./aws-kms";
import { gcpKmsFromEnv, GCP_PROVIDER_ID } from "./gcp-kms";
import type { Env } from "./context";
import { loadLocalMasterKey, localKeyProvider, LOCAL_PROVIDER_ID } from "./local";

type Factory = (env: Env) => KeyProvider;

const FACTORIES: Record<string, Factory> = {
  [LOCAL_PROVIDER_ID]: (env) => localKeyProvider(loadLocalMasterKey(env)),
  [GCP_PROVIDER_ID]: gcpKmsFromEnv,
  [AWS_PROVIDER_ID]: awsKmsFromEnv,
};

export const PROVIDER_IDS = Object.keys(FACTORIES);

export interface KeyProviderRegistry {
  /** The provider new wraps use. */
  current(): KeyProvider;
  /** The provider that made a wrap. */
  forWrap(wrapped: WrappedKey): KeyProvider;
  wrap(plaintext: Uint8Array, context: KeyContext): Promise<WrappedKey>;
  unwrap(wrapped: WrappedKey, context: KeyContext): Promise<Uint8Array>;
}

export function createRegistry(
  env: Env = process.env,
  overrides: Record<string, KeyProvider> = {},
): KeyProviderRegistry {
  const cache = new Map<string, KeyProvider>(Object.entries(overrides));
  const get = (id: string): KeyProvider => {
    const cached = cache.get(id);
    if (cached) return cached;
    const factory = FACTORIES[id];
    if (!factory)
      throw new Error(`Unknown key provider "${id}" (known: ${PROVIDER_IDS.join(", ")})`);
    const provider = factory(env);
    cache.set(id, provider);
    return provider;
  };
  const currentId = () => env.KEY_PROVIDER || LOCAL_PROVIDER_ID;
  return {
    current: () => get(currentId()),
    forWrap: (wrapped) => get(wrapped.provider),
    wrap: (plaintext, context) => get(currentId()).wrap(plaintext, context),
    unwrap: (wrapped, context) => get(wrapped.provider).unwrap(wrapped, context),
  };
}

let defaultRegistry: KeyProviderRegistry | null = null;

/** The registry configured from the environment. */
export function keyProviders(): KeyProviderRegistry {
  return (defaultRegistry ??= createRegistry());
}

/** Tests only: swap the registry (for example, to count calls). */
export function setKeyProvidersForTests(registry: KeyProviderRegistry | null) {
  defaultRegistry = registry;
}

export function parseWrappedKey(value: unknown): WrappedKey {
  const v = value as Partial<WrappedKey> | null;
  if (
    !v ||
    typeof v.provider !== "string" ||
    typeof v.keyRef !== "string" ||
    typeof v.ciphertext !== "string"
  ) {
    throw new Error("Malformed wrapped key");
  }
  return { provider: v.provider, keyRef: v.keyRef, ciphertext: v.ciphertext };
}
