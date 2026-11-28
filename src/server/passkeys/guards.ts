import "server-only";
import { redirect } from "next/navigation";
import { requireSessionUser, type SessionUser } from "@/server/session";
import { hasPasskey } from "./webauthn";

/** `/passkeys/setup?next=…`: create a passkey first, then come back. */
export function passkeySetupPath(next: string): string {
  return `/passkeys/setup?next=${encodeURIComponent(next)}`;
}

/**
 * The signed-in user, who must have a passkey (they're required): anyone without one goes to
 * /passkeys/setup first and comes back to `returnTo` afterwards.
 */
export async function requirePasskeyUser(returnTo: string): Promise<SessionUser> {
  const user = await requireSessionUser(returnTo);
  if (!(await hasPasskey(user.id))) redirect(passkeySetupPath(returnTo));
  return user;
}
