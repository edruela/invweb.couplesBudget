/**
 * Pure helpers for the WebAuthn PRF extension and the JSON the browser sends back.
 * Unit-tested in prf.test.ts.
 *
 * The browser library passes extension inputs through untouched, so options carry the PRF
 * input as base64url and src/lib/passkey-client.ts turns it into bytes before calling
 * WebAuthn; on the way back the client encodes `prf.results.first` as base64url.
 */
import type {
  AuthenticationExtensionsClientInputs,
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { z } from "zod";
import { prfInput } from "./config";

const b64url = z.string().regex(/^[A-Za-z0-9_-]*$/);

/** `{ prf: { eval: { first: <base64url> } } }` for registration and authentication options. */
export function prfExtensionInputs(): AuthenticationExtensionsClientInputs {
  const first = Buffer.from(prfInput()).toString("base64url");
  // Base64url on the wire; the client converts it to bytes (see the file comment).
  return { prf: { eval: { first } } } as unknown as AuthenticationExtensionsClientInputs;
}

const prfResults = z
  .object({
    enabled: z.boolean().optional(),
    results: z.object({ first: b64url.optional() }).partial().optional(),
  })
  .optional();

const clientExtensionResults = z.looseObject({ prf: prfResults });

export const registrationResponseSchema = z.object({
  id: b64url.min(1),
  rawId: b64url.min(1),
  type: z.literal("public-key"),
  response: z.looseObject({
    clientDataJSON: b64url.min(1),
    attestationObject: b64url.min(1),
    transports: z.array(z.string()).optional(),
  }),
  authenticatorAttachment: z.string().optional(),
  clientExtensionResults,
});

export const authenticationResponseSchema = z.object({
  id: b64url.min(1),
  rawId: b64url.min(1),
  type: z.literal("public-key"),
  response: z.looseObject({
    clientDataJSON: b64url.min(1),
    authenticatorData: b64url.min(1),
    signature: b64url.min(1),
    userHandle: b64url.optional(),
  }),
  authenticatorAttachment: z.string().optional(),
  clientExtensionResults,
});

/** Parses a registration response from the client, or null when it isn't one. */
export function parseRegistrationResponse(raw: unknown): RegistrationResponseJSON | null {
  const parsed = registrationResponseSchema.safeParse(raw);
  return parsed.success ? (parsed.data as unknown as RegistrationResponseJSON) : null;
}

/** Parses an authentication (assertion) response from the client, or null when it isn't one. */
export function parseAuthenticationResponse(raw: unknown): AuthenticationResponseJSON | null {
  const parsed = authenticationResponseSchema.safeParse(raw);
  return parsed.success ? (parsed.data as unknown as AuthenticationResponseJSON) : null;
}

type WithExtensions = { clientExtensionResults?: unknown };

function prfOf(response: WithExtensions) {
  const parsed = clientExtensionResults.safeParse(response.clientExtensionResults ?? {});
  return parsed.success ? parsed.data.prf : undefined;
}

/**
 * Did the new credential show it can evaluate PRF? Either the authenticator says so
 * (`prf.enabled`), or it already returned a result at creation.
 */
export function registrationSupportsPrf(response: WithExtensions): boolean {
  const prf = prfOf(response);
  if (!prf) return false;
  return prf.enabled === true || readPrf(prf.results?.first) !== null;
}

/** The PRF output of an assertion (32 bytes), or null when the authenticator didn't give one. */
export function readPrfOutput(response: WithExtensions): Uint8Array | null {
  return readPrf(prfOf(response)?.results?.first);
}

function readPrf(value: string | undefined): Uint8Array | null {
  if (!value) return null;
  const bytes = Buffer.from(value, "base64url");
  // PRF (hmac-secret) outputs are 32 bytes.
  return bytes.length === 32 ? new Uint8Array(bytes) : null;
}

/**
 * A copy of an assertion without the PRF output, so nothing downstream (verification, errors)
 * ever holds it longer than needed.
 */
export function withoutPrfOutput<T extends WithExtensions>(response: T): T {
  return { ...response, clientExtensionResults: {} };
}
