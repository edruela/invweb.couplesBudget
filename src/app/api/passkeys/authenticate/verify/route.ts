import { passkeySignIn } from "@/server/passkeys/flows";
import { passkeyRoute, readJsonBody } from "@/server/passkeys/http";

/**
 * Sign in (or unlock) with a passkey: verifies the assertion, creates the Auth.js session when
 * needed, and unlocks it with the credential's family key wrap (cb_unlock cookie).
 */
export async function POST(request: Request) {
  const body = await readJsonBody(request);
  return passkeyRoute(request, () =>
    passkeySignIn({ response: body.response, next: body.next, autofill: body.autofill === true }),
  );
}
