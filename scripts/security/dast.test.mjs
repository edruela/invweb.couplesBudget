import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { dastTarget } from "./dast.mjs";

const cli = fileURLToPath(new URL("./dast.mjs", import.meta.url));

describe("dastTarget", () => {
  it("scans dev fully", () => {
    expect(dastTarget("dev", "https://couplesbudget-dev.invweb.net")).toEqual({
      environment: "dev",
      url: "https://couplesbudget-dev.invweb.net",
      scan: "full",
    });
  });

  it("scans prod with a baseline only", () => {
    expect(dastTarget("prod", "https://couplesbudget.invweb.net/")).toEqual({
      environment: "prod",
      url: "https://couplesbudget.invweb.net",
      scan: "baseline",
    });
  });

  it("accepts a run.app URL when an environment has no custom domain", () => {
    expect(dastTarget("dev", "https://app-dev-abc-ue.a.run.app").url).toBe(
      "https://app-dev-abc-ue.a.run.app",
    );
  });

  it("refuses any other environment", () => {
    expect(() => dastTarget("staging", "https://example.org")).toThrow();
    expect(() => dastTarget("constructor", "https://example.org")).toThrow();
  });

  it("refuses a URL that isn't an https origin", () => {
    expect(() => dastTarget("dev", "")).toThrow();
    expect(() => dastTarget("dev", "not a url")).toThrow();
    expect(() => dastTarget("dev", "http://dev.example.org")).toThrow();
    expect(() => dastTarget("dev", "https://dev.example.org/path")).toThrow();
    expect(() => dastTarget("dev", "https://user@dev.example.org")).toThrow();
  });
});

describe("CLI", () => {
  it("prints GITHUB_OUTPUT lines", () => {
    const out = execFileSync("node", [cli, "dev", "https://couplesbudget-dev.invweb.net/"], {
      encoding: "utf8",
    });
    expect(out).toBe("environment=dev\nurl=https://couplesbudget-dev.invweb.net\nscan=full\n");
  });

  it("exits non-zero for an unknown environment or a missing URL", () => {
    expect(() =>
      execFileSync("node", [cli, "staging", "https://x.org"], { stdio: "pipe" }),
    ).toThrow();
    expect(() => execFileSync("node", [cli, "dev"], { stdio: "pipe" })).toThrow();
  });
});
