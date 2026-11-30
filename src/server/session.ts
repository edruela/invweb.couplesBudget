import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import {
  readSessionUnlock,
  storeSessionUnlock,
  UNLOCK_COOKIE,
  type Actor,
  type FamilyKey,
} from "./crypto";
import { REQUEST_PATH_HEADER, returnPathFrom } from "@/lib/request-path";
import { findFamilyContext } from "./tenant";

export { safeCallbackUrl } from "@/lib/safe-redirect";

export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
}

/** The Auth.js database-session cookie (the `__Secure-` name is used over HTTPS). */
const SESSION_COOKIES = ["__Secure-authjs.session-token", "authjs.session-token"] as const;

export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await auth();
  const user = session?.user;
  if (!user?.id || !user.email) return null;
  return { id: user.id, email: user.email, name: user.name ?? null };
}

/** The signed-in user, or a redirect to sign-in (coming back to `returnTo` afterwards). */
export async function requireSessionUser(returnTo?: string): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect(signInPath(returnTo));
  return user;
}

/** The path and query of the family page being rendered, from the header src/proxy.ts sets. */
async function requestedPath(): Promise<string | undefined> {
  return returnPathFrom((await headers()).get(REQUEST_PATH_HEADER));
}

const signInPath = (returnTo?: string) =>
  returnTo ? `/signin?callbackUrl=${encodeURIComponent(returnTo)}` : "/signin";

/** The raw Auth.js session token from the request cookies. */
export async function readSessionToken(): Promise<string | null> {
  const jar = await cookies();
  for (const name of SESSION_COOKIES) {
    const value = jar.get(name)?.value;
    if (value) return value;
  }
  return null;
}

/** The caller of a service: the signed-in user, their family (if any) and the family key. */
export interface SessionActor extends Actor {
  user: SessionUser;
  /** From the user's membership, never from the client. Null before joining a family. */
  familyId: string | null;
}

export interface UnlockedActor extends SessionActor {
  familyId: string;
  familyKey: FamilyKey;
}

/**
 * The signed-in user as an Actor, or null when signed out. The family key is set only when this
 * browser's `cb_unlock` cookie opens the session's unlock wrap for the user's current family.
 */
export async function getActor(): Promise<SessionActor | null> {
  const user = await getSessionUser();
  if (!user) return null;
  const ctx = await findFamilyContext(user.id);
  let familyKey: FamilyKey | null = null;
  if (ctx) {
    const sessionToken = await readSessionToken();
    const cookieValue = (await cookies()).get(UNLOCK_COOKIE)?.value;
    if (sessionToken && cookieValue) {
      const unlocked = await readSessionUnlock({ sessionToken, cookieValue });
      if (unlocked && unlocked.familyId === ctx.familyId) familyKey = unlocked.familyKey;
    }
  }
  return { userId: user.id, user, familyId: ctx?.familyId ?? null, familyKey };
}

/** The signed-in user as an Actor (family key optional), or a redirect to sign-in. */
export async function requireSignedInActor(returnTo?: string): Promise<SessionActor> {
  const actor = await getActor();
  if (!actor) redirect(signInPath(returnTo));
  return actor;
}

/**
 * A signed-in member of a family whose session is unlocked. Otherwise: sign-in, onboarding (no
 * family yet) or `/unlock?next=<returnTo>` (locked on this device). Without `returnTo` it comes
 * back to the page that was asked for (path and query, set by src/proxy.ts), else /dashboard.
 */
export async function requireUnlockedActor(returnTo?: string): Promise<UnlockedActor> {
  const back = returnTo ?? (await requestedPath());
  const actor = await requireSignedInActor(back);
  if (!actor.familyId) redirect("/onboarding");
  if (!actor.familyKey) redirect(`/unlock?next=${encodeURIComponent(back ?? "/dashboard")}`);
  return actor as UnlockedActor;
}

/**
 * Unlocks this browser's session: stores the family key under a fresh unlock key and puts that
 * key in the `cb_unlock` cookie (httpOnly, Secure in production, SameSite=Lax). Only from a
 * server action or route handler, where cookies can be set.
 */
export async function setSessionUnlock(familyId: string, familyKey: FamilyKey): Promise<void> {
  const sessionToken = await readSessionToken();
  if (!sessionToken) throw new Error("No session to unlock");
  const value = await storeSessionUnlock({ sessionToken, familyId, familyKey });
  (await cookies()).set(UNLOCK_COOKIE, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });
}

/** Forgets the unlock cookie (the session row goes with sign-out). */
export async function clearSessionUnlock(): Promise<void> {
  (await cookies()).delete(UNLOCK_COOKIE);
}
