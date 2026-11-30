import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const webauthn = vi.hoisted(() => ({
  startAuthentication: vi.fn(),
}));

vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => true,
  browserSupportsWebAuthnAutofill: async () => true,
  base64URLStringToBuffer: () => new ArrayBuffer(32),
  bufferToBase64URLString: (b: ArrayBuffer) => Buffer.from(b).toString("base64url"),
  startAuthentication: webauthn.startAuthentication,
  startRegistration: vi.fn(),
  WebAuthnAbortService: { cancelCeremony: vi.fn() },
}));

import { getAssertion, signInWithPasskey } from "./passkey-client";

const assertion = {
  id: "cred",
  rawId: "cred",
  type: "public-key",
  response: {},
  clientExtensionResults: { prf: { results: { first: new ArrayBuffer(32) } } },
};

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200 });
}

let calls: string[];

beforeEach(() => {
  calls = [];
  webauthn.startAuthentication.mockReset();
  webauthn.startAuthentication.mockImplementation(async () => {
    calls.push("startAuthentication");
    return assertion;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("signInWithPasskey with a cancel signal", () => {
  it("signs in when nothing cancels it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        return url.endsWith("/options")
          ? json({ options: { challenge: "c" } })
          : json({ status: "unlocked", redirect: "/dashboard" });
      }),
    );
    const result = await signInWithPasskey({ next: "/", signal: new AbortController().signal });
    expect(result).toEqual({ ok: true, value: { status: "unlocked", redirect: "/dashboard" } });
    expect(calls).toEqual([
      "/api/passkeys/authenticate/options",
      "startAuthentication",
      "/api/passkeys/authenticate/verify",
    ]);
  });

  it("stops before asking the authenticator when cancelled while the options load", async () => {
    // The autofill request is still fetching its options when the person taps the button.
    const controller = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        controller.abort();
        return json({ options: { challenge: "c" } });
      }),
    );
    const result = await signInWithPasskey({
      next: "/",
      conditional: true,
      signal: controller.signal,
    });
    expect(result).toEqual({ ok: false, error: "cancelled" });
    expect(calls).toEqual(["/api/passkeys/authenticate/options"]);
  });

  it("never signs in a second time when cancelled after the authenticator answered", async () => {
    const controller = new AbortController();
    webauthn.startAuthentication.mockImplementation(async () => {
      calls.push("startAuthentication");
      controller.abort();
      return assertion;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        return json({ options: { challenge: "c" } });
      }),
    );
    const result = await signInWithPasskey({
      next: "/",
      conditional: true,
      signal: controller.signal,
    });
    expect(result).toEqual({ ok: false, error: "cancelled" });
    expect(calls).not.toContain("/api/passkeys/authenticate/verify");
  });

  it("tells the caller when the assertion goes to the server, and tags autofill ones", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push(url);
        bodies.push(JSON.parse(String(init.body)));
        return url.endsWith("/options")
          ? json({ options: { challenge: "c" } })
          : json({ status: "unlocked", redirect: "/dashboard" });
      }),
    );
    const onVerify = vi.fn(() => calls.push("onVerify"));
    await signInWithPasskey({ next: "/", conditional: true, onVerify });
    expect(calls).toEqual([
      "/api/passkeys/authenticate/options",
      "startAuthentication",
      "onVerify",
      "/api/passkeys/authenticate/verify",
    ]);
    expect(bodies[0]).toMatchObject({ autofill: true });
    expect(bodies[1]).toMatchObject({ autofill: true, next: "/" });
  });
});

describe("getAssertion reads the PRF output in every shape authenticators return", () => {
  const bytes = Array.from({ length: 32 }, (_, i) => i * 7);
  const expected = Buffer.from(bytes).toString("base64url");
  const otherRealmBuffer = Object.create(null, {
    [Symbol.toStringTag]: { value: "ArrayBuffer" },
  });

  async function prfFirst(first: unknown) {
    webauthn.startAuthentication.mockResolvedValue({
      ...assertion,
      clientExtensionResults: { prf: { results: { first } } },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ options: { challenge: "c" } })),
    );
    return getAssertion();
  }

  it.each([
    ["an ArrayBuffer", () => new Uint8Array(bytes).buffer],
    ["a Uint8Array", () => new Uint8Array(bytes)],
    ["a DataView", () => new DataView(new Uint8Array(bytes).buffer)],
    ["a plain array of numbers (password-manager extensions)", () => [...bytes]],
    ["a base64url string", () => expected],
  ])("accepts %s", async (_, make) => {
    const result = await prfFirst(make());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.clientExtensionResults).toEqual({
        prf: { results: { first: expected } },
      });
    }
  });

  it.each([
    ["nothing", undefined],
    ["an empty array", []],
    ["an array with values that aren't bytes", [1, 2, 300]],
    ["an object that only claims to be a buffer", otherRealmBuffer],
  ])("reports prf_missing for %s", async (_, first) => {
    const result = await prfFirst(first);
    expect(result).toEqual({ ok: false, error: "prf_missing" });
  });
});
