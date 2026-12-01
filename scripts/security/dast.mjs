// Picks what the DAST workflow scans from the event that triggered the deploy:
// a push to main deployed dev (full ZAP scan), a release deployed prod (passive baseline).
// The repository variables DAST_DEV_URL / DAST_PROD_URL override the default addresses, for
// when an environment's custom domain changes (or it has none and serves its run.app URL).
//
// CLI: node scripts/security/dast.mjs <event>   prints environment=… url=… scan=… for $GITHUB_OUTPUT
import { fileURLToPath } from "node:url";

/** @typedef {{ environment: "dev" | "prod"; url: string; scan: "full" | "baseline" }} DastTarget */

/** @type {Record<string, DastTarget & { override: string }>} */
const TARGETS = {
  push: {
    environment: "dev",
    url: "https://couplesbudget-dev.invweb.net",
    scan: "full",
    override: "DAST_DEV_URL",
  },
  release: {
    environment: "prod",
    url: "https://couplesbudget.invweb.net",
    scan: "baseline",
    override: "DAST_PROD_URL",
  },
};

/**
 * An override must be a bare https origin (no path, query or credentials).
 * @param {string} name
 * @param {string} value
 */
function httpsOrigin(name, value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name} is not a URL`);
  }
  const bare = parsed.pathname === "/" && !parsed.search && !parsed.hash && !parsed.username;
  if (parsed.protocol !== "https:" || !bare) {
    throw new Error(`${name} must be an https origin such as https://example.org`);
  }
  return parsed.origin;
}

/**
 * @param {string} event the `event` of the Deploy run (`github.event.workflow_run.event`)
 * @param {Record<string, string | undefined>} [env] where DAST_DEV_URL / DAST_PROD_URL are read
 * @returns {DastTarget}
 */
export function dastTarget(event, env = process.env) {
  const target = Object.hasOwn(TARGETS, event) ? TARGETS[event] : undefined;
  if (!target) throw new Error(`No DAST target for event "${event}" (expected push or release)`);
  const { override, ...rest } = target;
  const value = env[override];
  return value ? { ...rest, url: httpsOrigin(override, value) } : rest;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { environment, url, scan } = dastTarget(process.argv[2] ?? "");
    process.stdout.write(`environment=${environment}\nurl=${url}\nscan=${scan}\n`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
