import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { dastTarget } from "./dast.mjs";

const cli = fileURLToPath(new URL("./dast.mjs", import.meta.url));

describe("dastTarget", () => {
  it("scans dev fully after a push to main", () => {
    expect(dastTarget("push")).toEqual({
      environment: "dev",
      url: "https://couplesbudget-dev.invweb.net",
      scan: "full",
    });
  });

  it("scans prod with a baseline after a release", () => {
    expect(dastTarget("release")).toEqual({
      environment: "prod",
      url: "https://couplesbudget.invweb.net",
      scan: "baseline",
    });
  });

  it("refuses any other event", () => {
    expect(() => dastTarget("pull_request")).toThrow();
  });
});

describe("CLI", () => {
  it("prints GITHUB_OUTPUT lines", () => {
    const out = execFileSync("node", [cli, "push"], { encoding: "utf8" });
    expect(out).toBe("environment=dev\nurl=https://couplesbudget-dev.invweb.net\nscan=full\n");
  });

  it("exits non-zero for an unknown event", () => {
    expect(() => execFileSync("node", [cli, "pull_request"], { stdio: "pipe" })).toThrow();
  });
});
