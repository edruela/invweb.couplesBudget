import { NextResponse, type NextRequest } from "next/server";
import { REQUEST_PATH_HEADER } from "@/lib/request-path";
import { sessionCookieName, UNLOCK_COOKIE } from "@/server/passkeys/config";

/**
 * A cheap first check for family pages: signed in (session cookie) but no cb_unlock cookie
 * means the session can't be unlocked, so go to /unlock and come back here afterwards. The
 * real check (the cookie actually opens the family key) is requireUnlockedActor() in the
 * (app) layout and pages. They learn which page was asked for from REQUEST_PATH_HEADER, set
 * here, so a cookie that no longer opens the key also comes back to this page. /unlock,
 * /passkeys/*, /signin, /onboarding and /invite/* handle their own states and aren't matched.
 */
export function proxy(request: NextRequest) {
  const { cookies, nextUrl } = request;
  const here = `${nextUrl.pathname}${nextUrl.search}`;
  const signedIn = cookies.has(sessionCookieName(true)) || cookies.has(sessionCookieName(false));
  if (!signedIn || cookies.has(UNLOCK_COOKIE)) {
    const headers = new Headers(request.headers);
    headers.set(REQUEST_PATH_HEADER, here);
    return NextResponse.next({ request: { headers } });
  }
  const unlock = new URL("/unlock", request.url);
  unlock.searchParams.set("next", here);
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
