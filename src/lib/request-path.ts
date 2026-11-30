import { safeCallbackUrl } from "./safe-redirect";

/**
 * The proxy (src/proxy.ts) copies the requested path and query into this request header for
 * family pages, so the (app) layout, which Next doesn't give the URL, can send a locked or
 * signed-out person back to the page they opened. The proxy always overwrites it, so a value
 * sent by the browser never reaches the layout.
 */
export const REQUEST_PATH_HEADER = "x-cb-request-path";

/** The header's path when it is a safe same-site destination, otherwise undefined. */
export function returnPathFrom(header: string | null | undefined): string | undefined {
  if (!header) return undefined;
  const path = safeCallbackUrl(header);
  return path === "/" ? undefined : path;
}
