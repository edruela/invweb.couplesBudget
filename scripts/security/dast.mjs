// Picks how the DAST job scans an environment that was just deployed: dev gets a full ZAP scan,
// prod a passive baseline. The URL comes from the deploy: the environment's DAST_URL variable
// if set, otherwise the URL the deploy served the app at.
//
// CLI: node scripts/security/dast.mjs <environment> <url>
//      prints environment=… url=… scan=… for $GITHUB_OUTPUT
import { fileURLToPath } from "node:url";

/** @typedef {{ environment: "dev" | "prod"; url: string; scan: "full" | "baseline" }} DastTarget */

/** @type {Record<string, "full" | "baseline">} */
const SCANS = { dev: "full", prod: "baseline" };

/**
 * The URL must be a bare https origin (no path, query or credentials).
 * @param {string} value
 */
function httpsOrigin(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("The DAST URL is not a URL");
  }
  const bare = parsed.pathname === "/" && !parsed.search && !parsed.hash && !parsed.username;
  if (parsed.protocol !== "https:" || !bare) {
    throw new Error("The DAST URL must be an https origin such as https://example.org");
  }
  return parsed.origin;
}

/**
 * @param {string} environment the deployed environment, dev or prod
 * @param {string} url the environment's DAST_URL, or the URL the deploy served the app at
 * @returns {DastTarget}
 */
export function dastTarget(environment, url) {
  const scan = Object.hasOwn(SCANS, environment) ? SCANS[environment] : undefined;
  if (!scan)
    throw new Error(`No DAST scan for environment "${environment}" (expected dev or prod)`);
  return { environment: /** @type {"dev" | "prod"} */ (environment), url: httpsOrigin(url), scan };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { environment, url, scan } = dastTarget(process.argv[2] ?? "", process.argv[3] ?? "");
    process.stdout.write(`environment=${environment}\nurl=${url}\nscan=${scan}\n`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
