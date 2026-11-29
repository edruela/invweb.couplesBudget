import "server-only";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { findFamilyContext } from "./tenant";

export { safeCallbackUrl } from "@/lib/safe-redirect";

export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await auth();
  const user = session?.user;
  if (!user?.id || !user.email) return null;
  return { id: user.id, email: user.email, name: user.name ?? null };
}

/** The signed-in user, or a redirect to sign-in (coming back to `returnTo` afterwards). */
export async function requireSessionUser(returnTo?: string): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect(returnTo ? `/signin?callbackUrl=${encodeURIComponent(returnTo)}` : "/signin");
  return user;
}

/**
 * The signed-in user who belongs to a family; anyone else goes to onboarding (or sign-in).
 * Family pages use this, so they redirect instead of failing while the layout redirects.
 */
export async function requireMemberUser(returnTo?: string): Promise<SessionUser> {
  const user = await requireSessionUser(returnTo);
  if (!(await findFamilyContext(user.id))) redirect("/onboarding");
  return user;
}
