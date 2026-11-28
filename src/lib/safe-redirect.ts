const BASE = "http://app.invalid";

/**
 * Only allow same-site relative paths as post-sign-in destinations. The value is resolved as a
 * URL exactly like a browser would (which strips tabs and newlines and treats "\" as "/"), so
 * tricks such as "/\t/evil.com" or "/\\evil.com" can't turn into another origin.
 */
export function safeCallbackUrl(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/")) return "/";
  // Control characters have no business in a path and are how parser differentials start.
  if (/[\u0000-\u001F\u007F]/.test(value)) return "/";
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return "/";
  }
  if (url.origin !== BASE) return "/";
  return `${url.pathname}${url.search}${url.hash}`;
}
