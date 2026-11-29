/**
 * `aws-kms` key provider: AWS KMS symmetric encryption. The key context is sent as the KMS
 * EncryptionContext, so KMS refuses to unwrap a key for another family (and logs the context in
 * CloudTrail). Config: `AWS_KMS_KEY_ID` (key id, ARN or alias) and the standard AWS credentials.
 * See docs/key-providers.md.
 */
import type { KeyContext, KeyProvider, WrappedKey } from "../key-provider";
import { fromBase64Url, toBase64Url } from "../primitives";
import { contextMap, type Env } from "./context";

export const AWS_PROVIDER_ID = "aws-kms";

/** The KMS calls this adapter makes, as plain functions (mocked in tests). */
export interface AwsKmsClient {
  encrypt(input: {
    KeyId: string;
    Plaintext: Uint8Array;
    EncryptionContext: Record<string, string>;
  }): Promise<{ KeyId?: string; CiphertextBlob?: Uint8Array }>;
  decrypt(input: {
    KeyId: string;
    CiphertextBlob: Uint8Array;
    EncryptionContext: Record<string, string>;
  }): Promise<{ Plaintext?: Uint8Array }>;
}

export function awsKmsKeyProvider(options: {
  keyId: string;
  client: AwsKmsClient | (() => Promise<AwsKmsClient>);
}): KeyProvider {
  let client: Promise<AwsKmsClient> | null = null;
  const getClient = () =>
    (client ??=
      typeof options.client === "function" ? options.client() : Promise.resolve(options.client));

  return {
    id: AWS_PROVIDER_ID,
    async wrap(plaintext: Uint8Array, context: KeyContext): Promise<WrappedKey> {
      const kms = await getClient();
      const response = await kms.encrypt({
        KeyId: options.keyId,
        Plaintext: plaintext,
        EncryptionContext: contextMap(context),
      });
      if (!response.CiphertextBlob) throw new Error("KMS returned no ciphertext");
      return {
        provider: AWS_PROVIDER_ID,
        keyRef: response.KeyId ?? options.keyId,
        ciphertext: toBase64Url(response.CiphertextBlob),
      };
    },
    async unwrap(wrapped: WrappedKey, context: KeyContext): Promise<Uint8Array> {
      if (wrapped.provider !== AWS_PROVIDER_ID) throw new Error("Not an aws-kms wrap");
      const kms = await getClient();
      const response = await kms.decrypt({
        KeyId: wrapped.keyRef,
        CiphertextBlob: fromBase64Url(wrapped.ciphertext),
        EncryptionContext: contextMap(context),
      });
      if (!response.Plaintext) throw new Error("KMS returned no plaintext");
      return new Uint8Array(response.Plaintext);
    },
  };
}

export function awsKmsFromEnv(env: Env = process.env): KeyProvider {
  const keyId = env.AWS_KMS_KEY_ID;
  if (!keyId) throw new Error("Set AWS_KMS_KEY_ID for the aws-kms key provider");
  return awsKmsKeyProvider({
    keyId,
    client: async () => {
      const { KMSClient, EncryptCommand, DecryptCommand } = await import("@aws-sdk/client-kms");
      const kms = new KMSClient({});
      return {
        encrypt: (input) => kms.send(new EncryptCommand(input)),
        decrypt: (input) => kms.send(new DecryptCommand(input)),
      };
    },
  });
}
