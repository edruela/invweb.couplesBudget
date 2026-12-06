import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { countByLevel, ignoredZapRules, summaryMarkdown, zapToSarif } from "./sarif.mjs";

const cli = fileURLToPath(new URL("./sarif.mjs", import.meta.url));

const semgrepSarif = {
  version: "2.1.0",
  runs: [
    {
      tool: { driver: { name: "Semgrep" } },
      results: [
        { ruleId: "secret-rule-id", level: "error", message: { text: "Leaky message text" } },
        { ruleId: "secret-rule-id", level: "error", message: { text: "Leaky message text" } },
        { ruleId: "other-rule", level: "warning", message: { text: "x" } },
        { ruleId: "no-level-rule", message: { text: "y" } },
      ],
    },
  ],
};

describe("countByLevel", () => {
  it("counts results per level, treating a missing level as warning", () => {
    expect(countByLevel(semgrepSarif)).toEqual({ error: 2, warning: 2, note: 0 });
  });

  it("returns zeros for empty runs", () => {
    expect(countByLevel({ version: "2.1.0", runs: [] })).toEqual({ error: 0, warning: 0, note: 0 });
  });

  it("uses the rule's default level when a result has none", () => {
    const sarif = {
      runs: [
        {
          tool: {
            driver: {
              rules: [
                { id: "warn-rule" },
                { id: "err-rule", defaultConfiguration: { level: "error" } },
              ],
            },
          },
          results: [{ ruleIndex: 1 }, { ruleId: "err-rule" }, { ruleId: "warn-rule" }],
        },
      ],
    };
    expect(countByLevel(sarif)).toEqual({ error: 2, warning: 1, note: 0 });
  });

  it("counts notes and sums across runs", () => {
    const sarif = {
      runs: [{ results: [{ level: "note" }] }, { results: [{ level: "error" }] }, {}],
    };
    expect(countByLevel(sarif)).toEqual({ error: 1, warning: 0, note: 1 });
  });

  it("skips results suppressed in source but counts rejected suppressions", () => {
    const sarif = {
      runs: [
        {
          results: [
            { level: "error", suppressions: [{ kind: "inSource" }] },
            { level: "error", suppressions: [{ kind: "external", status: "accepted" }] },
            { level: "error", suppressions: [{ kind: "external", status: "rejected" }] },
            { level: "error", suppressions: [] },
          ],
        },
      ],
    };
    expect(countByLevel(sarif)).toEqual({ error: 2, warning: 0, note: 0 });
  });
});

describe("summaryMarkdown", () => {
  const url = "https://github.com/owner/repo/security/code-scanning";
  const md = summaryMarkdown([{ tool: "semgrep", counts: countByLevel(semgrepSarif) }], url);

  it("shows a tool × level table and the Security tab link", () => {
    expect(md).toContain("| semgrep | 2 | 2 | 0 |");
    expect(md).toContain(url);
  });

  it("never includes rule IDs or messages", () => {
    expect(md).not.toContain("secret-rule-id");
    expect(md).not.toContain("Leaky message text");
  });
});

const zapReport = {
  site: [
    {
      "@name": "https://couplesbudget-dev.invweb.net",
      alerts: [
        {
          pluginid: "10038",
          alert: "Content Security Policy (CSP) Header Not Set",
          name: "Content Security Policy (CSP) Header Not Set",
          riskcode: "2",
          desc: "<p>CSP is missing.</p>",
          instances: [
            { uri: "https://couplesbudget-dev.invweb.net/", method: "GET" },
            { uri: "https://couplesbudget-dev.invweb.net/signin", method: "GET" },
          ],
        },
      ],
    },
  ],
};

describe("zapToSarif", () => {
  const sarif = zapToSarif(zapReport);
  const run = sarif.runs[0];

  it("produces SARIF 2.1.0 from the ZAP driver", () => {
    expect(sarif.version).toBe("2.1.0");
    expect(run.tool.driver.name).toBe("ZAP");
  });

  it("makes one rule per pluginid and one result per instance", () => {
    expect(run.tool.driver.rules.map((r) => r.id)).toEqual(["10038"]);
    expect(run.results).toHaveLength(2);
    expect(run.results.every((r) => r.ruleId === "10038" && r.level === "warning")).toBe(true);
  });

  it("anchors results at a repo file and keeps the scanned URL in the message and properties", () => {
    for (const result of run.results) {
      expect(result.locations[0].physicalLocation).toEqual({
        artifactLocation: { uri: "next.config.ts" },
        region: { startLine: 1 },
      });
    }
    expect(run.results.map((r) => r.message.text)).toEqual([
      "Content Security Policy (CSP) Header Not Set at GET https://couplesbudget-dev.invweb.net/",
      "Content Security Policy (CSP) Header Not Set at GET https://couplesbudget-dev.invweb.net/signin",
    ]);
    expect(run.results[1].properties).toEqual({
      url: "https://couplesbudget-dev.invweb.net/signin",
      method: "GET",
      param: "",
    });
  });

  it("falls back to the site name when an instance has no uri", () => {
    const report = {
      site: [
        {
          "@name": "https://couplesbudget.invweb.net",
          alerts: [{ pluginid: "10020", name: "a", riskcode: "2", instances: [{}] }],
        },
      ],
    };
    const [result] = zapToSarif(report).runs[0].results;
    expect(result.properties.url).toBe("https://couplesbudget.invweb.net");
    expect(result.message.text).toBe("a at GET https://couplesbudget.invweb.net");
  });

  it("maps riskcode 3 to error and 1/0 to note", () => {
    const report = {
      site: [
        {
          alerts: [
            { pluginid: "1", name: "a", riskcode: "3", instances: [{ uri: "https://x/1" }] },
            { pluginid: "2", name: "b", riskcode: "1", instances: [{ uri: "https://x/2" }] },
            { pluginid: "3", name: "c", riskcode: "0", instances: [{ uri: "https://x/3" }] },
          ],
        },
      ],
    };
    expect(zapToSarif(report).runs[0].results.map((r) => r.level)).toEqual([
      "error",
      "note",
      "note",
    ]);
  });

  it("leaves out the rules it is told to ignore", () => {
    const filtered = zapToSarif(zapReport, new Set(["10038"]));
    expect(filtered.runs[0].tool.driver.rules).toEqual([]);
    expect(filtered.runs[0].results).toEqual([]);
  });

  it("handles a report without sites", () => {
    const empty = zapToSarif({});
    expect(empty.runs[0].results).toEqual([]);
    expect(countByLevel(empty)).toEqual({ error: 0, warning: 0, note: 0 });
  });
});

describe("ignoredZapRules", () => {
  it("reads the IGNORE rule ids from a rules.tsv, skipping comments and other levels", () => {
    const tsv = [
      "# 40025\tIGNORE\tin a comment",
      "6\tFAIL\tPath Traversal",
      "40025\tIGNORE\tProxy Disclosure: the host's load balancer (review 2027-06-01)",
      "10202\tIGNORE\tAnti-CSRF (review 2027-06-01)",
      "10055\tWARN\tCSP",
      "",
    ].join("\n");
    expect([...ignoredZapRules(tsv)].sort()).toEqual(["10202", "40025"]);
  });

  it("covers the accepted findings in the repository's rules file", () => {
    const tsv = readFileSync(
      fileURLToPath(new URL("../../.zap/rules.tsv", import.meta.url)),
      "utf8",
    );
    const ignored = ignoredZapRules(tsv);
    for (const id of ["40025", "10202", "40026", "10049", "10015", "10109", "10104", "90004"])
      expect(ignored.has(id)).toBe(true);
  });
});

describe("CLI", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarif-cli-"));
  writeFileSync(join(dir, "semgrep.sarif"), JSON.stringify(semgrepSarif));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("errors prints the error-level count", () => {
    const out = execFileSync("node", [cli, "errors", join(dir, "semgrep.sarif")], {
      encoding: "utf8",
    });
    expect(out.trim()).toBe("2");
  });

  it("summary prints a table for every .sarif file in a directory", () => {
    const out = execFileSync("node", [cli, "summary", dir], {
      encoding: "utf8",
      env: { ...process.env, GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "o/r" },
    });
    expect(out).toContain("| semgrep | 2 | 2 | 0 |");
    expect(out).toContain("https://github.com/o/r/security/code-scanning");
  });

  it("summary prints one line and exits 0 when there are no reports", () => {
    const empty = mkdtempSync(join(tmpdir(), "sarif-empty-"));
    try {
      writeFileSync(join(empty, "notes.txt"), "not a report");
      expect(execFileSync("node", [cli, "summary", empty], { encoding: "utf8" })).toBe(
        "No reports.\n",
      );
      expect(
        execFileSync("node", [cli, "summary", join(empty, "missing")], { encoding: "utf8" }),
      ).toBe("No reports.\n");
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it("from-zap writes a SARIF file", () => {
    const input = join(dir, "zap.json");
    const output = join(dir, "zap.sarif.out");
    writeFileSync(input, JSON.stringify(zapReport));
    execFileSync("node", [cli, "from-zap", input, output]);
    expect(countByLevel(JSON.parse(readFileSync(output, "utf8")))).toEqual({
      error: 0,
      warning: 2,
      note: 0,
    });
  });

  it("from-zap leaves out the IGNORE rules of a rules.tsv", () => {
    const input = join(dir, "zap.json");
    const rules = join(dir, "rules.tsv");
    const output = join(dir, "zap-ignored.sarif.out");
    writeFileSync(input, JSON.stringify(zapReport));
    writeFileSync(rules, "10038\tIGNORE\taccepted (review 2027-06-01)\n");
    execFileSync("node", [cli, "from-zap", input, output, rules]);
    expect(JSON.parse(readFileSync(output, "utf8")).runs[0].results).toEqual([]);
  });
});
