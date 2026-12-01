// Picks what the DAST workflow scans from the event that triggered the deploy:
// a push to main deployed dev (full ZAP scan), a release deployed prod (passive baseline).
//
// CLI: node scripts/security/dast.mjs <event>   prints environment=… url=… scan=… for $GITHUB_OUTPUT
import { fileURLToPath } from "node:url";

/** @typedef {{ environment: "dev" | "prod"; url: string; scan: "full" | "baseline" }} DastTarget */

/** @type {Record<string, DastTarget>} */
const TARGETS = {
  push: { environment: "dev", url: "https://couplesbudget-dev.invweb.net", scan: "full" },
  release: { environment: "prod", url: "https://couplesbudget.invweb.net", scan: "baseline" },
};

/**
 * @param {string} event the `event` of the Deploy run (`github.event.workflow_run.event`)
 * @returns {DastTarget}
 */
export function dastTarget(event) {
  const target = Object.hasOwn(TARGETS, event) ? TARGETS[event] : undefined;
  if (!target) throw new Error(`No DAST target for event "${event}" (expected push or release)`);
  return { ...target };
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
