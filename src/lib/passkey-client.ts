/**
 * Browser side of the passkey flows: fetches options from /api/passkeys/*, runs WebAuthn with
 * the PRF extension, and returns JSON the server can verify. The PRF input arrives as base64url
 * and goes to the authenticator as bytes; the PRF output goes back as base64url (only ever to
 * our own server, never stored in the browser).
 */
import {
  base64URLStringToBuffer,
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  bufferToBase64URLString,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/browser";

export type PasskeyFailure =
  | "cancelled"
  | "webauthn_unsupported"
  | "already_registered"
  | "prf_unsupported"
  | "prf_missing"
  | "network"
  | (string & {});

export type Outcome<T> = { ok: true; value: T } | { ok: false; error: PasskeyFailure };

async function postJson<T>(url: string, body: unknown): Promise<Outcome<T>> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      credentials: "same-origin",
    });
  } catch {
    return { ok: false, error: "network" };
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) return { ok: false, error: data.error ?? "unexpected" };
  return { ok: true, value: data as T };
}

type PrfEval = { prf?: { eval?: { first?: unknown } } };

/** Turns the base64url PRF input from the server into bytes for the authenticator. */
function withPrfBytes<T extends { extensions?: unknown }>(options: T): T {
  const ext = options.extensions as PrfEval | undefined;
  const first = ext?.prf?.eval?.first;
  if (typeof first !== "string") return options;
  return {
    ...options,
    extensions: { ...ext, prf: { eval: { first: base64URLStringToBuffer(first) } } },
  };
}

type PrfResults = { prf?: { enabled?: boolean; results?: { first?: unknown } } };

/**
 * The PRF output as bytes, whatever shape the authenticator handed back. Browsers return an
 * ArrayBuffer, but password-manager extensions that replace navigator.credentials build the
 * result themselves: some return a plain array of numbers, a typed array, or an ArrayBuffer
 * from another realm (where `instanceof ArrayBuffer` is false).
 */
function prfBytes(value: unknown): Uint8Array | null {
  const bytes = rawPrfBytes(value);
  return bytes && bytes.length > 0 ? bytes : null;
}

function rawPrfBytes(value: unknown): Uint8Array | null {
  if (Object.prototype.toString.call(value) === "[object ArrayBuffer]") {
    return new Uint8Array(value as ArrayBuffer).slice();
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();
  }
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
  ) {
    return Uint8Array.from(value as number[]);
  }
  return null;
}

/** Encodes the PRF output as base64url so it survives JSON. */
function encodePrfResults<T extends { clientExtensionResults: unknown }>(response: T): T {
  const ext = (response.clientExtensionResults ?? {}) as PrfResults;
  const first = ext.prf?.results?.first;
  const prf: { enabled?: boolean; results?: { first: string } } = {};
  if (typeof ext.prf?.enabled === "boolean") prf.enabled = ext.prf.enabled;
  const bytes = prfBytes(first);
  if (bytes) prf.results = { first: bufferToBase64URLString(bytes.buffer as ArrayBuffer) };
  else if (typeof first === "string" && /^[A-Za-z0-9_-]+$/.test(first)) {
    prf.results = { first }; // Already base64url.
  }
  return { ...response, clientExtensionResults: ext.prf ? { prf } : {} };
}

function failureOf(error: unknown): PasskeyFailure {
  const name = error instanceof Error ? error.name : "";
  const code = (error as { code?: string } | null)?.code ?? "";
  if (name === "AbortError" || code === "ERROR_CEREMONY_ABORTED") return "cancelled";
  if (name === "NotAllowedError") return "cancelled";
  if (name === "InvalidStateError" || code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") {
    return "already_registered";
  }
  if (error instanceof Error && /not supported/i.test(error.message)) return "webauthn_unsupported";
  return "unexpected";
}

export function passkeysAvailable(): boolean {
  return browserSupportsWebAuthn();
}

/** Creates a passkey for the signed-in user (requires PRF; the server refuses otherwise). */
export async function createPasskey(): Promise<Outcome<null>> {
  if (!browserSupportsWebAuthn()) return { ok: false, error: "webauthn_unsupported" };
  const opts = await postJson<{ options: PublicKeyCredentialCreationOptionsJSON }>(
    "/api/passkeys/register/options",
    {},
  );
  if (!opts.ok) return opts;
  let response: RegistrationResponseJSON;
  try {
    response = await startRegistration({ optionsJSON: withPrfBytes(opts.value.options) });
  } catch (error) {
    return { ok: false, error: failureOf(error) };
  }
  const verified = await postJson<{ ok: true }>("/api/passkeys/register/verify", {
    response: encodePrfResults(response),
  });
  return verified.ok ? { ok: true, value: null } : verified;
}

const CANCELLED: Outcome<never> = { ok: false, error: "cancelled" };

/**
 * Runs a passkey assertion with PRF. Signed in, the browser only offers the user's passkeys
 * (narrowed to `credentialId` when given). `conditional` waits for the autofill prompt.
 *
 * `signal` cancels a request that cancelPendingPasskeyRequest() can't reach yet: one still
 * fetching its options, or one whose assertion came back after it was cancelled.
 */
export async function getAssertion(
  input: { credentialId?: string; conditional?: boolean; signal?: AbortSignal } = {},
): Promise<Outcome<AuthenticationResponseJSON>> {
  if (!browserSupportsWebAuthn()) return { ok: false, error: "webauthn_unsupported" };
  if (input.conditional && !(await browserSupportsWebAuthnAutofill())) {
    return { ok: false, error: "webauthn_unsupported" };
  }
  // The autofill request keeps its challenge apart, so the button can start its own meanwhile.
  const opts = await postJson<{ options: PublicKeyCredentialRequestOptionsJSON }>(
    "/api/passkeys/authenticate/options",
    { credentialId: input.credentialId, autofill: input.conditional === true },
  );
  if (!opts.ok) return opts;
  if (input.signal?.aborted) return CANCELLED;
  try {
    const response = await startAuthentication({
      optionsJSON: withPrfBytes(opts.value.options),
      useBrowserAutofill: input.conditional ?? false,
    });
    if (input.signal?.aborted) return CANCELLED;
    const encoded = encodePrfResults(response);
    const prf = (encoded.clientExtensionResults as PrfResults).prf;
    if (!prf?.results?.first) return { ok: false, error: "prf_missing" };
    return { ok: true, value: encoded };
  } catch (error) {
    return { ok: false, error: failureOf(error) };
  }
}

export type SignInResult =
  | { status: "unlocked"; redirect: string }
  | { status: "needs_passphrase"; credentialId: string; redirect: string }
  | { status: "no_family"; redirect: string };

/**
 * Sign in, or unlock when already signed in, with one passkey tap. Once `signal` is aborted it
 * never reaches the server: a second sign-in would replace the session's unlock key while the
 * first one's pages are still loading.
 */
export async function signInWithPasskey(input: {
  next: string;
  conditional?: boolean;
  signal?: AbortSignal;
  /** Called once the assertion is on its way to the server: from then on it can't be cancelled. */
  onVerify?: () => void;
}): Promise<Outcome<SignInResult>> {
  const assertion = await getAssertion({ conditional: input.conditional, signal: input.signal });
  if (!assertion.ok) return assertion;
  if (input.signal?.aborted) return CANCELLED;
  input.onVerify?.();
  return postJson<SignInResult>("/api/passkeys/authenticate/verify", {
    response: assertion.value,
    next: input.next,
    autofill: input.conditional === true,
  });
}

/** Stops a pending autofill (conditional) request, e.g. before the button starts a new one. */
export function cancelPendingPasskeyRequest() {
  WebAuthnAbortService.cancelCeremony();
}
