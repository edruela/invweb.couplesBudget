import { finishRegistration } from "@/server/passkeys/flows";
import { passkeyRoute, readJsonBody } from "@/server/passkeys/http";

/**
 * Verifies and stores a new passkey. 422 `prf_unsupported` (nothing stored) when the
 * credential can't evaluate PRF; the client then shows /passkeys/unsupported.
 */
export async function POST(request: Request) {
  const body = await readJsonBody(request);
  return passkeyRoute(request, async () => {
    await finishRegistration(body.response);
    return { ok: true };
  });
}
