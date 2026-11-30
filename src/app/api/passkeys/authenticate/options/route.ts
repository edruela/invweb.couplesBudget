import { beginAuthentication } from "@/server/passkeys/flows";
import { passkeyRoute, readJsonBody } from "@/server/passkeys/http";

/**
 * Options for a passkey assertion with PRF. Signed out: any discoverable passkey (sign-in,
 * autofill). Signed in: only this user's passkeys, optionally narrowed to `credentialId`.
 */
export async function POST(request: Request) {
  const body = await readJsonBody(request);
  return passkeyRoute(request, async () => ({
    options: await beginAuthentication({
      credentialId: typeof body.credentialId === "string" ? body.credentialId : undefined,
      autofill: body.autofill === true,
    }),
  }));
}
