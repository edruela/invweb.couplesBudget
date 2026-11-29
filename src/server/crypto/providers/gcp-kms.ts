/**
 * `gcp-kms` key provider: Google Cloud KMS symmetric encryption. The key context is sent as
 * additional authenticated data, so KMS refuses to unwrap a key for another family.
 * Config: `GCP_KMS_KEY_NAME` (projects/…/locations/…/keyRings/…/cryptoKeys/…) and application
 * default credentials. See docs/key-providers.md.
 */
import type { KeyContext, KeyProvider, WrappedKey } from "../key-provider";
import { fromBase64Url, toBase64Url } from "../primitives";
import { contextAad, type Env } from "./context";

export const GCP_PROVIDER_ID = "gcp-kms";

type Bytes = Uint8Array | Buffer | string | null | undefined;

/** The part of `KeyManagementServiceClient` this adapter uses (mocked in tests). */
export interface GcpKmsClient {
  encrypt(request: {
    name: string;
    plaintext: Uint8Array;
    additionalAuthenticatedData: Uint8Array;
  }): Promise<[{ name?: string | null; ciphertext?: Bytes }, ...unknown[]]>;
  decrypt(request: {
    name: string;
    ciphertext: Uint8Array;
    additionalAuthenticatedData: Uint8Array;
  }): Promise<[{ plaintext?: Bytes }, ...unknown[]]>;
}

const toBytes = (value: Bytes): Uint8Array => {
  if (value === null || value === undefined) throw new Error("KMS returned no data");
  return typeof value === "string" ? fromBase64Url(value) : new Uint8Array(value);
};

/** KMS decrypts with the crypto key name; the version that encrypted is found automatically. */
const cryptoKeyOf = (name: string) => name.replace(/\/cryptoKeyVersions\/[^/]+$/, "");

export function gcpKmsKeyProvider(options: {
  keyName: string;
  client: GcpKmsClient | (() => Promise<GcpKmsClient>);
}): KeyProvider {
  let client: Promise<GcpKmsClient> | null = null;
  const getClient = () =>
    (client ??=
      typeof options.client === "function" ? options.client() : Promise.resolve(options.client));
  const aad = (context: KeyContext) => new Uint8Array(Buffer.from(contextAad(context), "utf8"));

  return {
    id: GCP_PROVIDER_ID,
    async wrap(plaintext: Uint8Array, context: KeyContext): Promise<WrappedKey> {
      const kms = await getClient();
      const [response] = await kms.encrypt({
        name: options.keyName,
        plaintext,
        additionalAuthenticatedData: aad(context),
      });
      return {
        provider: GCP_PROVIDER_ID,
        keyRef: response.name ?? options.keyName,
        ciphertext: toBase64Url(toBytes(response.ciphertext)),
      };
    },
    async unwrap(wrapped: WrappedKey, context: KeyContext): Promise<Uint8Array> {
      if (wrapped.provider !== GCP_PROVIDER_ID) throw new Error("Not a gcp-kms wrap");
      const kms = await getClient();
      const [response] = await kms.decrypt({
        name: cryptoKeyOf(wrapped.keyRef),
        ciphertext: fromBase64Url(wrapped.ciphertext),
        additionalAuthenticatedData: aad(context),
      });
      return toBytes(response.plaintext);
    },
  };
}

export function gcpKmsFromEnv(env: Env = process.env): KeyProvider {
  const keyName = env.GCP_KMS_KEY_NAME;
  if (!keyName) throw new Error("Set GCP_KMS_KEY_NAME for the gcp-kms key provider");
  return gcpKmsKeyProvider({
    keyName,
    client: async () => {
      const { KeyManagementServiceClient } = await import("@google-cloud/kms");
      return new KeyManagementServiceClient() as unknown as GcpKmsClient;
    },
  });
}
