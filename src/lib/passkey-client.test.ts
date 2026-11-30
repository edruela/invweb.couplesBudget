import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const webauthn = vi.hoisted(() => ({
  startAuthentication: vi.fn(),
}));

vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => true,
  browserSupportsWebAuthnAutofill: async () => true,
  base64URLStringToBuffer: () => new ArrayBuffer(32),
  bufferToBase64URLString: () => "cHJm",
  startAuthentication: webauthn.startAuthentication,
  startRegistration: vi.fn(),
  WebAuthnAbortService: { cancelCeremony: vi.fn() },
}));

import { signInWithPasskey } from "./passkey-client";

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
