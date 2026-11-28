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
  // Normalising can itself produce "//host" (for example "/.//evil.com"), which a browser
  // reads as another origin. The result must start with exactly one slash.
  const out = `${url.pathname}${url.search}${url.hash}`;
  if (!out.startsWith("/") || out.startsWith("//") || out.startsWith("/\\")) return "/";
  return out;
}
