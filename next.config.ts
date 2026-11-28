import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  // Native (Argon2id) and gRPC/SDK packages for the key providers stay as Node.js requires.
  serverExternalPackages: ["@node-rs/argon2", "@google-cloud/kms", "@aws-sdk/client-kms"],
};

export default withNextIntl(nextConfig);
