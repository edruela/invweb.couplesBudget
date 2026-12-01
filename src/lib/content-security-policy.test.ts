import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, createNonce } from "./content-security-policy";

const directive = (csp: string, name: string) =>
  csp
    .split("; ")
    .find((d) => d === name || d.startsWith(`${name} `))
    ?.trim();

describe("contentSecurityPolicy", () => {
  const production = contentSecurityPolicy({ nonce: "abc123", development: false, https: true });

  it("only runs scripts carrying the request's nonce", () => {
    expect(directive(production, "script-src")).toBe(
      "script-src 'self' 'nonce-abc123' 'strict-dynamic'",
    );
  });

  it("never allows inline scripts or eval in production", () => {
    expect(directive(production, "script-src")).not.toContain("'unsafe-inline'");
    expect(production).not.toContain("'unsafe-eval'");
  });

  it("allows eval for scripts only in development", () => {
    const dev = contentSecurityPolicy({ nonce: "n", development: true, https: false });
    expect(directive(dev, "script-src")).toBe(
      "script-src 'self' 'nonce-n' 'strict-dynamic' 'unsafe-eval'",
    );
  });

  it("only allows style elements carrying the request's nonce, and no style attributes, in production", () => {
    expect(directive(production, "style-src")).toBe("style-src 'self' 'nonce-abc123'");
  });

  it("allows inline styles only in development, where Next injects them for hot reload", () => {
    const dev = contentSecurityPolicy({ nonce: "n", development: true, https: false });
    // No nonce here: a nonce makes browsers ignore 'unsafe-inline'.
    expect(directive(dev, "style-src")).toBe("style-src 'self' 'unsafe-inline'");
  });

  it("locks down framing, plugins, base and form targets", () => {
    expect(directive(production, "default-src")).toBe("default-src 'self'");
    expect(directive(production, "frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(directive(production, "object-src")).toBe("object-src 'none'");
    expect(directive(production, "base-uri")).toBe("base-uri 'self'");
    expect(directive(production, "form-action")).toBe("form-action 'self'");
    expect(directive(production, "connect-src")).toBe("connect-src 'self'");
  });

  it("upgrades insecure requests only when the app is served over https", () => {
    expect(directive(production, "upgrade-insecure-requests")).toBeDefined();
    const http = contentSecurityPolicy({ nonce: "n", development: false, https: false });
    expect(directive(http, "upgrade-insecure-requests")).toBeUndefined();
  });
});

describe("createNonce", () => {
  it("is base64 of 16 random bytes and different every time", () => {
    const a = createNonce();
    const b = createNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(a).not.toBe(b);
  });
});
