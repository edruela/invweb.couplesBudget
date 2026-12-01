import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { KeyContext } from "../key-provider";
import { randomKey } from "../primitives";
import { awsKmsKeyProvider, type AwsKmsClient } from "./aws-kms";
import { gcpKmsKeyProvider, type GcpKmsClient } from "./gcp-kms";
import { createRegistry } from "./index";
import { loadLocalMasterKey, localKeyProvider } from "./local";

const familyA: KeyContext = { purpose: "family-key", familyId: "famA" };
const familyB: KeyContext = { purpose: "family-key", familyId: "famB" };
const appKey: KeyContext = { purpose: "app-key" };

/** A fake KMS: AES-GCM under a key it never shares, with the AAD it is given. */
function fakeKms() {
  const master = randomBytes(32);
  const seal = (plaintext: Uint8Array, aad: Buffer) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", master, iv);
    cipher.setAAD(aad);
    const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return new Uint8Array(Buffer.concat([iv, body, cipher.getAuthTag()]));
  };
  const open = (blob: Uint8Array, aad: Buffer) => {
    const raw = Buffer.from(blob);
    const decipher = createDecipheriv("aes-256-gcm", master, raw.subarray(0, 12), {
      authTagLength: 16,
    });
    decipher.setAAD(aad);
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    return new Uint8Array(
      Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]),
    );
  };
  return { seal, open };
}

describe("local provider", () => {
  const provider = localKeyProvider(randomKey());

  it("round-trips a key and records itself in the wrap", async () => {
    const key = randomKey();
    const wrapped = await provider.wrap(key, familyA);
    expect(wrapped.provider).toBe("local");
    expect(wrapped.keyRef).toMatch(/^local:/);
    expect(wrapped.ciphertext).not.toContain(Buffer.from(key).toString("base64url"));
    expect(Buffer.from(await provider.unwrap(wrapped, familyA))).toEqual(Buffer.from(key));
  });

  it("binds the context: another family or purpose can't unwrap", async () => {
    const wrapped = await provider.wrap(randomKey(), familyA);
    await expect(provider.unwrap(wrapped, familyB)).rejects.toThrow();
    await expect(provider.unwrap(wrapped, appKey)).rejects.toThrow();
  });

  it("refuses a wrap made with another master key", async () => {
    const wrapped = await localKeyProvider(randomKey()).wrap(randomKey(), familyA);
    await expect(provider.unwrap(wrapped, familyA)).rejects.toThrow(/another local master key/);
  });

  it("reads the master key from the environment (base64) and requires 32 bytes", () => {
    const key = randomKey();
    const env = { LOCAL_KEY_PROVIDER_KEY: Buffer.from(key).toString("base64") };
    expect(Buffer.from(loadLocalMasterKey(env))).toEqual(Buffer.from(key));
    expect(() => loadLocalMasterKey({ LOCAL_KEY_PROVIDER_KEY: "c2hvcnQ=" })).toThrow(/32-byte/);
    expect(() => loadLocalMasterKey({})).toThrow(/LOCAL_KEY_PROVIDER_KEY/);
  });
});

describe("gcp-kms provider (mocked client)", () => {
  const keyName = "projects/p/locations/l/keyRings/r/cryptoKeys/family";
  function setup() {
    const kms = fakeKms();
    const client: GcpKmsClient = {
      encrypt: vi.fn<GcpKmsClient["encrypt"]>(async (req) => [
        {
          name: `${req.name}/cryptoKeyVersions/3`,
          ciphertext: kms.seal(req.plaintext, Buffer.from(req.additionalAuthenticatedData)),
        },
      ]),
      decrypt: vi.fn<GcpKmsClient["decrypt"]>(async (req) => [
        { plaintext: kms.open(req.ciphertext, Buffer.from(req.additionalAuthenticatedData)) },
      ]),
    };
    return { client, provider: gcpKmsKeyProvider({ keyName, client }) };
  }

  it("sends the context as AAD and round-trips", async () => {
    const { client, provider } = setup();
    const key = randomKey();
    const wrapped = await provider.wrap(key, familyA);
    expect(wrapped).toMatchObject({
      provider: "gcp-kms",
      keyRef: `${keyName}/cryptoKeyVersions/3`,
    });
    const aad = Buffer.from(
      vi.mocked(client.encrypt).mock.calls[0]![0].additionalAuthenticatedData,
    );
    expect(aad.toString()).toContain("familyId=famA");
    expect(aad.toString()).toContain("purpose=family-key");

    expect(Buffer.from(await provider.unwrap(wrapped, familyA))).toEqual(Buffer.from(key));
    const decryptReq = vi.mocked(client.decrypt).mock.calls[0]![0];
    // Decrypt goes to the crypto key; KMS finds the version itself.
    expect(decryptReq.name).toBe(keyName);
    expect(Buffer.from(decryptReq.additionalAuthenticatedData)).toEqual(aad);
  });

  it("can't unwrap for another family", async () => {
    const { provider } = setup();
    const wrapped = await provider.wrap(randomKey(), familyA);
    await expect(provider.unwrap(wrapped, familyB)).rejects.toThrow();
  });
});

describe("aws-kms provider (mocked client)", () => {
  function setup() {
    const kms = fakeKms();
    const ctx = (c: Record<string, string>) => Buffer.from(JSON.stringify(c));
    const client: AwsKmsClient = {
      encrypt: vi.fn<AwsKmsClient["encrypt"]>(async (input) => ({
        KeyId: "arn:aws:kms:eu-west-1:1:key/abc",
        CiphertextBlob: kms.seal(input.Plaintext, ctx(input.EncryptionContext)),
      })),
      decrypt: vi.fn<AwsKmsClient["decrypt"]>(async (input) => ({
        Plaintext: kms.open(input.CiphertextBlob, ctx(input.EncryptionContext)),
      })),
    };
    return { client, provider: awsKmsKeyProvider({ keyId: "alias/couples-budget", client }) };
  }

  it("sends the context as EncryptionContext and round-trips", async () => {
    const { client, provider } = setup();
    const key = randomKey();
    const wrapped = await provider.wrap(key, familyA);
    expect(wrapped).toMatchObject({
      provider: "aws-kms",
      keyRef: "arn:aws:kms:eu-west-1:1:key/abc",
    });
    expect(vi.mocked(client.encrypt).mock.calls[0]![0]).toMatchObject({
      KeyId: "alias/couples-budget",
      EncryptionContext: { app: "couples-budget", purpose: "family-key", familyId: "famA" },
    });
    expect(Buffer.from(await provider.unwrap(wrapped, familyA))).toEqual(Buffer.from(key));
    expect(vi.mocked(client.decrypt).mock.calls[0]![0]).toMatchObject({
      KeyId: "arn:aws:kms:eu-west-1:1:key/abc",
      EncryptionContext: { purpose: "family-key", familyId: "famA" },
    });
  });

  it("can't unwrap for another family or purpose", async () => {
    const { provider } = setup();
    const wrapped = await provider.wrap(randomKey(), familyA);
    await expect(provider.unwrap(wrapped, familyB)).rejects.toThrow();
    await expect(provider.unwrap(wrapped, appKey)).rejects.toThrow();
  });
});

describe("registry", () => {
  const master = Buffer.from(randomKey()).toString("base64");

  it("wraps with KEY_PROVIDER and unwraps with the provider named in the wrap", async () => {
    const other = localKeyProvider(randomKey());
    const fakeGcp = { ...other, id: "gcp-kms" };
    const registry = createRegistry(
      { KEY_PROVIDER: "local", LOCAL_KEY_PROVIDER_KEY: master },
      { "gcp-kms": fakeGcp },
    );
    const key = randomKey();
    const local = await registry.wrap(key, familyA);
    expect(local.provider).toBe("local");

    // Switching providers: old wraps still unwrap through the provider they name.
    const switched = createRegistry(
      { KEY_PROVIDER: "gcp-kms", LOCAL_KEY_PROVIDER_KEY: master },
      { "gcp-kms": fakeGcp },
    );
    expect(switched.current().id).toBe("gcp-kms");
    expect(Buffer.from(await switched.unwrap(local, familyA))).toEqual(Buffer.from(key));
  });

  it("defaults to local and rejects unknown providers", () => {
    expect(createRegistry({ LOCAL_KEY_PROVIDER_KEY: master }).current().id).toBe("local");
    expect(() => createRegistry({ KEY_PROVIDER: "nope" }).current()).toThrow(
      /Unknown key provider/,
    );
  });

  it("explains missing cloud configuration", () => {
    expect(() => createRegistry({ KEY_PROVIDER: "gcp-kms" }).current()).toThrow(/GCP_KMS_KEY_NAME/);
    expect(() => createRegistry({ KEY_PROVIDER: "aws-kms" }).current()).toThrow(/AWS_KMS_KEY_ID/);
  });
});
