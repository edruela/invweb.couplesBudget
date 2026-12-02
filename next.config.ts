import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const securityHeaders = [
  // Browsers ignore HSTS over plain http, so this is harmless in local development.
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // Site isolation (ZAP rule 90004): other sites can't load our responses or keep a handle to
  // our windows. Cross-Origin-Embedder-Policy is left off: it would block cross-origin
  // resources and nothing here needs it.
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  // Self-contained server for the container image (Dockerfile, infra/README.md).
  output: "standalone",
  poweredByHeader: false,
  // Native (Argon2id) and gRPC/SDK packages for the key providers stay as Node.js requires.
  serverExternalPackages: ["@node-rs/argon2", "@google-cloud/kms", "@aws-sdk/client-kms"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default withNextIntl(nextConfig);
