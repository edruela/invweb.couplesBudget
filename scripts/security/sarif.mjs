// SARIF helpers for the security scans: count findings, summarize them without details
// (the repository is public; details live only in the Security tab), and convert ZAP's
// JSON report to SARIF so it can go to code scanning like every other tool.
//
// CLI:
//   node scripts/security/sarif.mjs summary <dir>              Markdown table for every *.sarif in dir
//                                                              ("No reports." when there are none)
//   node scripts/security/sarif.mjs errors <file.sarif>        number of error-level results
//   node scripts/security/sarif.mjs from-zap <in.json> <out.sarif> [rules.tsv]
//                                                              leaves out the rules.tsv IGNORE rules
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

/** @typedef {{ error: number; warning: number; note: number }} Counts */

const LEVELS = /** @type {const} */ (["error", "warning", "note"]);

/**
 * The rule a result points at, by `ruleIndex` first, then by `ruleId`.
 * @param {any} run
 * @param {any} result
 */
function ruleOf(run, result) {
  const rules = run?.tool?.driver?.rules ?? [];
  if (Number.isInteger(result?.ruleIndex) && rules[result.ruleIndex]) {
    return rules[result.ruleIndex];
  }
  return rules.find((/** @type {any} */ rule) => rule?.id === result?.ruleId);
}

/**
 * True when a result was suppressed and the suppression stands, for example a Semgrep
 * in-source suppression comment (Semgrep keeps those results with `suppressions: [{ kind: "inSource" }]`). Per SARIF,
 * a suppression without a status is accepted; `underReview` and `rejected` ones don't count.
 * @param {any} result
 */
function isSuppressed(result) {
  const list = Array.isArray(result?.suppressions) ? result.suppressions : [];
  return list.some((/** @type {any} */ s) => !s?.status || s.status === "accepted");
}

/**
 * Counts a SARIF log's results per level. A result without `level` takes its rule's
 * `defaultConfiguration.level`, then the SARIF default `warning`; `none` and unknown levels are
 * not counted, and neither are suppressed results.
 * @param {any} sarif
 * @returns {Counts}
 */
export function countByLevel(sarif) {
  /** @type {Counts} */
  const counts = { error: 0, warning: 0, note: 0 };
  for (const run of sarif?.runs ?? []) {
    for (const result of run?.results ?? []) {
      if (isSuppressed(result)) continue;
      const level = result?.level ?? ruleOf(run, result)?.defaultConfiguration?.level ?? "warning";
      if (LEVELS.includes(level)) counts[/** @type {keyof Counts} */ (level)] += 1;
    }
  }
  return counts;
}

/**
 * A Markdown table of counts per tool and level, plus a link to the Security tab. It never
 * includes rule IDs, messages or paths.
 * @param {Array<{ tool: string; counts: Counts }>} reports
 * @param {string} securityTabUrl
 * @returns {string}
 */
export function summaryMarkdown(reports, securityTabUrl) {
  const rows = reports.map(
    ({ tool, counts }) => `| ${tool} | ${counts.error} | ${counts.warning} | ${counts.note} |`,
  );
  return [
    "### Security scan findings",
    "",
    "| Tool | Error | Warning | Note |",
    "| --- | ---: | ---: | ---: |",
    ...rows,
    "",
    `Details (write access only): ${securityTabUrl}`,
    "",
  ].join("\n");
}

/** @param {unknown} riskcode */
function zapLevel(riskcode) {
  const risk = Number(riskcode);
  if (risk >= 3) return "error";
  if (risk === 2) return "warning";
  return "note";
}

/** @param {unknown} html */
function plainText(html) {
  return String(html ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Code scanning only shows results located in a repository file, and ZAP findings are about
 * URLs, so every ZAP result is anchored at the app's config (where security headers are set);
 * the scanned URL is in the message and `properties`.
 */
const anchor = () => ({
  physicalLocation: { artifactLocation: { uri: "next.config.ts" }, region: { startLine: 1 } },
});

/**
 * The rule ids a ZAP rules file (.zap/rules.tsv) sets to IGNORE: accepted findings, each with
 * its reason and review date in the file.
 * @param {string} tsv
 * @returns {Set<string>}
 */
export function ignoredZapRules(tsv) {
  const ignored = new Set();
  for (const line of tsv.split(/\r?\n/)) {
    if (line.startsWith("#")) continue;
    const [id, level] = line.split("\t");
    if (id && level?.trim() === "IGNORE") ignored.add(id.trim());
  }
  return ignored;
}

/**
 * Converts a ZAP JSON report (`-J`) to SARIF 2.1.0: one rule per `pluginid`, one result per
 * alert instance (the instance's URL, or the site's when it has none). Rules in `ignore` are
 * left out: ZAP's report still lists alerts of IGNORE rules, but they are accepted findings.
 * @param {any} zapReport
 * @param {Set<string>} [ignore] rule ids to leave out (ignoredZapRules)
 * @returns {any}
 */
export function zapToSarif(zapReport, ignore = new Set()) {
  /** @type {any[]} */
  const rules = [];
  /** @type {Map<string, number>} */
  const ruleIndex = new Map();
  /** @type {any[]} */
  const results = [];

  for (const site of zapReport?.site ?? []) {
    for (const alert of site?.alerts ?? []) {
      const id = String(alert.pluginid);
      if (ignore.has(id)) continue;
      const name = alert.name ?? alert.alert ?? id;
      if (!ruleIndex.has(id)) {
        ruleIndex.set(id, rules.length);
        rules.push({
          id,
          name,
          shortDescription: { text: name },
          fullDescription: { text: plainText(alert.desc) || name },
          help: { text: plainText(alert.solution) || name },
          defaultConfiguration: { level: zapLevel(alert.riskcode) },
        });
      }
      for (const instance of alert.instances ?? []) {
        const url = instance.uri ?? site["@name"] ?? "";
        const method = instance.method ?? "GET";
        const param = instance.param ?? "";
        results.push({
          ruleId: id,
          ruleIndex: ruleIndex.get(id),
          level: zapLevel(alert.riskcode),
          message: { text: `${name} at ${method} ${url}` },
          locations: [anchor()],
          properties: { url, method, param },
          partialFingerprints: { "zap/v1": `${id}|${method}|${url}|${param}` },
        });
      }
    }
  }

  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: { driver: { name: "ZAP", informationUri: "https://www.zaproxy.org/", rules } },
        results,
      },
    ],
  };
}

/** @param {string} path */
function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "summary" && args.length === 1) {
    const dir = args[0];
    // A scan that failed before writing any report leaves no folder or an empty one.
    const files = existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith(".sarif")) : [];
    if (files.length === 0) {
      process.stdout.write("No reports.\n");
      return;
    }
    const reports = files.sort().map((file) => ({
      tool: basename(file, ".sarif"),
      counts: countByLevel(readJson(join(dir, file))),
    }));
    const server = process.env.GITHUB_SERVER_URL ?? "https://github.com";
    const repo = process.env.GITHUB_REPOSITORY ?? "";
    process.stdout.write(summaryMarkdown(reports, `${server}/${repo}/security/code-scanning`));
  } else if (command === "errors" && args.length === 1) {
    process.stdout.write(`${countByLevel(readJson(args[0])).error}\n`);
  } else if (command === "from-zap" && (args.length === 2 || args.length === 3)) {
    const ignore = args[2] ? ignoredZapRules(readFileSync(args[2], "utf8")) : new Set();
    writeFileSync(args[1], `${JSON.stringify(zapToSarif(readJson(args[0]), ignore), null, 2)}\n`);
  } else {
    console.error(
      "Usage: sarif.mjs summary <dir> | errors <file.sarif> | from-zap <in.json> <out.sarif> [rules.tsv]",
    );
    process.exit(2);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
