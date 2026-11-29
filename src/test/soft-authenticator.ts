/**
 * A tiny software WebAuthn authenticator (ES256, "none" attestation) for tests: produces the
 * same JSON @simplewebauthn/browser sends, so server verification runs for real.
 */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";

const b64url = (bytes: Uint8Array | Buffer) => Buffer.from(bytes).toString("base64url");
const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest();

export interface SoftAuthenticatorOptions {
  rpID: string;
  origin: string;
  /** Does it evaluate PRF? Default true. */
  prf?: boolean;
  /** User verification flag. Default true. */
  userVerified?: boolean;
  /** Synced passkey (backup eligible + backed up). Default true. */
  synced?: boolean;
}

export function softAuthenticator(options: SoftAuthenticatorOptions) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const credentialId = randomBytes(16);
  const prfSecret = randomBytes(32);
  let counter = 0;
  const prf = options.prf ?? true;
  const uv = options.userVerified ?? true;
  const synced = options.synced ?? true;

  function flags(attested: boolean) {
    let f = 0x01; // user present
    if (uv) f |= 0x04;
    if (synced) f |= 0x08 | 0x10; // backup eligible, backed up
    if (attested) f |= 0x40;
    return f;
  }

  function cosePublicKey(key: KeyObject) {
    const jwk = key.export({ format: "jwk" });
    return isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, new Uint8Array(Buffer.from(jwk.x!, "base64url"))],
        [-3, new Uint8Array(Buffer.from(jwk.y!, "base64url"))],
      ]),
    );
  }

  function authData(attested: boolean, rpID = options.rpID) {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(counter);
    const parts: Buffer[] = [sha256(rpID), Buffer.from([flags(attested)]), count];
    if (attested) {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(credentialId.length);
      parts.push(Buffer.alloc(16), len, credentialId, Buffer.from(cosePublicKey(publicKey)));
    }
    return Buffer.concat(parts);
  }

  function clientData(type: string, challenge: string, origin = options.origin) {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }

  /** The PRF output this authenticator gives for an input (deterministic per credential). */
  function prfOutput(input: Uint8Array) {
    return createHash("sha256").update(prfSecret).update(input).digest();
  }

  return {
    credentialId: b64url(credentialId),

    /** Like startRegistration() + encodePrfResults() in the browser. */
    register(challenge: string, overrides: { origin?: string; rpID?: string } = {}) {
      const attestationObject = isoCBOR.encode(
        new Map<string, unknown>([
          ["fmt", "none"],
          ["attStmt", new Map()],
          ["authData", new Uint8Array(authData(true, overrides.rpID))],
        ]) as never,
      );
      return {
        id: b64url(credentialId),
        rawId: b64url(credentialId),
        type: "public-key",
        response: {
          clientDataJSON: b64url(clientData("webauthn.create", challenge, overrides.origin)),
          attestationObject: b64url(attestationObject),
          transports: ["internal", "hybrid"],
        },
        clientExtensionResults: prf ? { prf: { enabled: true } } : {},
      };
    },

    /** Like startAuthentication() + encodePrfResults() in the browser. */
    assert(challenge: string, prfInput?: Uint8Array, overrides: { origin?: string } = {}) {
      counter += 1;
      const data = authData(false);
      const cd = clientData("webauthn.get", challenge, overrides.origin);
      const signature = sign("sha256", Buffer.concat([data, sha256(cd)]), privateKey);
      return {
        id: b64url(credentialId),
        rawId: b64url(credentialId),
        type: "public-key",
        response: {
          clientDataJSON: b64url(cd),
          authenticatorData: b64url(data),
          signature: b64url(signature),
        },
        clientExtensionResults:
          prf && prfInput ? { prf: { results: { first: b64url(prfOutput(prfInput)) } } } : {},
      };
    },

    prfOutput,
  };
}
