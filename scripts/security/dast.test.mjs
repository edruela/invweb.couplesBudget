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

  it("scans the URL set in DAST_DEV_URL / DAST_PROD_URL when a domain changes", () => {
    const env = {
      DAST_DEV_URL: "https://dev-app-abc.a.run.app/",
      DAST_PROD_URL: "https://budget.example.org",
    };
    expect(dastTarget("push", env)).toEqual({
      environment: "dev",
      url: "https://dev-app-abc.a.run.app",
      scan: "full",
    });
    expect(dastTarget("release", env)).toEqual({
      environment: "prod",
      url: "https://budget.example.org",
      scan: "baseline",
    });
  });

  it("ignores an empty override and refuses one that isn't an https origin", () => {
    expect(dastTarget("push", { DAST_DEV_URL: "" }).url).toBe(
      "https://couplesbudget-dev.invweb.net",
    );
    expect(() => dastTarget("push", { DAST_DEV_URL: "http://dev.example.org" })).toThrow();
    expect(() => dastTarget("push", { DAST_DEV_URL: "https://dev.example.org/path" })).toThrow();
    expect(() => dastTarget("release", { DAST_PROD_URL: "not a url" })).toThrow();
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
