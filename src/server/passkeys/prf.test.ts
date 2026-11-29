import { describe, expect, it } from "vitest";
import { prfInput } from "./config";
import {
  parseAuthenticationResponse,
  parseRegistrationResponse,
  prfExtensionInputs,
  readPrfOutput,
  registrationSupportsPrf,
  withoutPrfOutput,
} from "./prf";

const b64 = (n: number, fill = 7) => Buffer.alloc(n, fill).toString("base64url");

const assertion = (ext: unknown) => ({
  id: "abc",
  rawId: "abc",
  type: "public-key",
  response: { clientDataJSON: "eyJ9", authenticatorData: "AAAA", signature: "AAAA" },
  clientExtensionResults: ext,
});

describe("prfExtensionInputs", () => {
  it("sends the fixed PRF input as base64url", () => {
    expect(prfExtensionInputs()).toEqual({
      prf: { eval: { first: Buffer.from(prfInput()).toString("base64url") } },
    });
  });
});

describe("registrationSupportsPrf", () => {
  it("accepts prf.enabled or a PRF result at creation", () => {
    expect(registrationSupportsPrf({ clientExtensionResults: { prf: { enabled: true } } })).toBe(
      true,
    );
    expect(
      registrationSupportsPrf({
        clientExtensionResults: { prf: { results: { first: b64(32) } } },
      }),
    ).toBe(true);
  });

  it("refuses anything else", () => {
    expect(registrationSupportsPrf({ clientExtensionResults: {} })).toBe(false);
    expect(registrationSupportsPrf({ clientExtensionResults: { prf: { enabled: false } } })).toBe(
      false,
    );
    expect(registrationSupportsPrf({ clientExtensionResults: { prf: {} } })).toBe(false);
    expect(registrationSupportsPrf({})).toBe(false);
    expect(registrationSupportsPrf({ clientExtensionResults: { prf: { enabled: "yes" } } })).toBe(
      false,
    );
  });
});

describe("readPrfOutput", () => {
  it("returns the 32-byte PRF output", () => {
    const out = readPrfOutput(assertion({ prf: { results: { first: b64(32, 9) } } }));
    expect(out).toEqual(new Uint8Array(32).fill(9));
  });

  it("is null when missing, malformed or the wrong length", () => {
    expect(readPrfOutput(assertion({}))).toBeNull();
    expect(readPrfOutput(assertion({ prf: { results: {} } }))).toBeNull();
    expect(readPrfOutput(assertion({ prf: { results: { first: b64(16) } } }))).toBeNull();
    expect(readPrfOutput(assertion({ prf: { results: { first: "not base64!" } } }))).toBeNull();
  });
});

describe("response parsing", () => {
  it("accepts well-formed responses and rejects others", () => {
    expect(parseAuthenticationResponse(assertion({}))).not.toBeNull();
    expect(parseAuthenticationResponse({ ...assertion({}), type: "password" })).toBeNull();
    expect(parseAuthenticationResponse(null)).toBeNull();
    expect(parseAuthenticationResponse("{}")).toBeNull();
    expect(
      parseRegistrationResponse({
        id: "abc",
        rawId: "abc",
        type: "public-key",
        response: { clientDataJSON: "eyJ9", attestationObject: "AAAA" },
        clientExtensionResults: { prf: { enabled: true } },
      }),
    ).not.toBeNull();
    expect(parseRegistrationResponse(assertion({}))).toBeNull();
  });

  it("strips the PRF output before verification", () => {
    const stripped = withoutPrfOutput(assertion({ prf: { results: { first: b64(32) } } }));
    expect(stripped.clientExtensionResults).toEqual({});
  });
});
