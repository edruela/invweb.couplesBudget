import { NextResponse, type NextRequest } from "next/server";
import { sessionCookieName, UNLOCK_COOKIE } from "@/server/passkeys/config";

/**
 * A cheap first check for family pages: signed in (session cookie) but no cb_unlock cookie
 * means the session can't be unlocked, so go to /unlock and come back here afterwards. The
 * real check (the cookie actually opens the family key) is requireUnlockedActor() in the
 * (app) layout and pages. /unlock, /passkeys/*, /signin, /onboarding and /invite/* handle
 * their own states and aren't matched.
 */
export function proxy(request: NextRequest) {
  const { cookies, nextUrl } = request;
  const signedIn = cookies.has(sessionCookieName(true)) || cookies.has(sessionCookieName(false));
  if (!signedIn || cookies.has(UNLOCK_COOKIE)) return NextResponse.next();
  const unlock = new URL("/unlock", request.url);
  unlock.searchParams.set("next", `${nextUrl.pathname}${nextUrl.search}`);
  return NextResponse.redirect(unlock);
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/import/:path*",
    "/commit/:path*",
    "/board/:path*",
    "/review/:path*",
    "/final/:path*",
    "/settings/:path*",
  ],
};
