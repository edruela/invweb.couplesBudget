import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy, createNonce } from "@/lib/content-security-policy";
import { REQUEST_PATH_HEADER } from "@/lib/request-path";
import { relyingParty, sessionCookieName, UNLOCK_COOKIE } from "@/server/passkeys/config";

/** Family pages: the unlock check below applies to these and everything under them. */
const FAMILY_PAGES = [
  "/dashboard",
  "/import",
  "/commit",
  "/board",
  "/review",
  "/final",
  "/settings",
];

const isFamilyPage = (pathname: string) =>
  FAMILY_PAGES.some((page) => pathname === page || pathname.startsWith(`${page}/`));

/**
 * Runs on every page (see `config.matcher`).
 *
 * Content-Security-Policy: a fresh nonce per request. Next.js reads it from the request's CSP
 * header and puts it on its scripts while rendering, so every page renders dynamically (the
 * root layout already does: the language comes from the session).
 *
 * Family pages also get a cheap first unlock check: signed in (session cookie) but no
 * cb_unlock cookie means the session can't be unlocked, so go to /unlock and come back here
 * afterwards. The real check (the cookie actually opens the family key) is
 * requireUnlockedActor() in the (app) layout and pages. They learn which page was asked for
 * from REQUEST_PATH_HEADER, set here, so a cookie that no longer opens the key also comes back
 * to this page. /unlock, /passkeys/*, /signin, /onboarding and /invite/* handle their own
 * states and don't get the check.
 */
export function proxy(request: NextRequest) {
  const { cookies, nextUrl } = request;
  const csp = contentSecurityPolicy({
    nonce: createNonce(),
    development: process.env.NODE_ENV === "development",
    https: relyingParty().secure,
  });
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", csp);

  let response: NextResponse;
  if (!isFamilyPage(nextUrl.pathname)) {
    response = NextResponse.next({ request: { headers } });
  } else {
    const here = `${nextUrl.pathname}${nextUrl.search}`;
    const signedIn = cookies.has(sessionCookieName(true)) || cookies.has(sessionCookieName(false));
    if (!signedIn || cookies.has(UNLOCK_COOKIE)) {
      headers.set(REQUEST_PATH_HEADER, here);
      response = NextResponse.next({ request: { headers } });
    } else {
      const unlock = new URL("/unlock", request.url);
      unlock.searchParams.set("next", here);
      response = NextResponse.redirect(unlock);
    }
  }
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    // Every page; not API routes, build assets, image optimisation or the favicon.
    "/((?!api/|_next/static/|_next/image|favicon\\.ico).*)",
  ],
};
