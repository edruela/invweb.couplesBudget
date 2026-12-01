/**
 * The Content-Security-Policy every page is sent with (src/proxy.ts). Scripts only run with
 * this request's nonce, which Next.js reads from the request's CSP header and puts on its own
 * scripts; 'strict-dynamic' lets those load the rest of the app's chunks. Pure: unit-tested in
 * content-security-policy.test.ts.
 */

export interface CspOptions {
  /** A fresh, unguessable value for each request (createNonce). */
  nonce: string;
  /** `next dev`: React uses eval for its debugging information. */
  development: boolean;
  /** The app is served over https (AUTH_URL): tell browsers to upgrade any http requests. */
  https: boolean;
}

export function contentSecurityPolicy({ nonce, development, https }: CspOptions): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}`,
    // React renders `style` props as style attributes (the board's drag transforms, next/image),
    // and attributes can't carry a nonce.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ];
  if (https) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

/** 128 random bits, base64: a new one for every request. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}
