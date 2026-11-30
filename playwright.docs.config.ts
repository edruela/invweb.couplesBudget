import { defineConfig, devices } from "@playwright/test";
import base, { DEV_LINK_DIR } from "./playwright.config";

/**
 * Captures the README screenshots (`npm run docs:screenshots`): docs/screenshots/capture.spec.ts
 * against a production build on its own port, so it never collides with `npm run dev`.
 */
const PORT = Number(process.env.DOCS_PORT ?? 3100);
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  ...base,
  testDir: "./docs/screenshots",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    {
      name: "docs",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: {
    command: `npm run start -- -p ${PORT}`,
    url: baseURL,
    timeout: 120_000,
    reuseExistingServer: false,
    env: { AUTH_DEV_LINK_DIR: DEV_LINK_DIR, AUTH_URL: baseURL },
  },
});
