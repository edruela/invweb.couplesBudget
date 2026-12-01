import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (path: string) => fileURLToPath(new URL(`./src/${path}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "server-only": src("test/server-only-stub.ts"),
      "@": src(""),
    },
  },
  test: {
    environment: "node",
    // *.test.ts are pure unit tests; *.int.test.ts need the database (`npm run db:up`).
    include: ["src/**/*.test.ts", "scripts/**/*.test.mjs"],
    setupFiles: ["src/test/setup.ts"],
  },
});
