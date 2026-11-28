import { describe, expect, it } from "vitest";
import { safeCallbackUrl } from "./safe-redirect";

describe("safeCallbackUrl", () => {
  it.each([
    ["/invite/abc", "/invite/abc"],
    ["/dashboard?x=1#top", "/dashboard?x=1#top"],
    ["/", "/"],
    ["/a/../dashboard", "/dashboard"],
  ])("keeps the same-site path %j", (value, expected) => {
    expect(safeCallbackUrl(value)).toBe(expected);
  });

  it.each([
    "//evil.com",
    "/\\evil.com",
    "/\\/evil.com",
    "/\t/evil.com",
    "/\n/evil.com",
    "/\r\n/evil.com",
    "/.//evil.com",
    "/..//evil.com",
    "/%2e//evil.com",
    "/a/..//evil.com",
    "/./\\evil.com",
    "https://evil.com",
    "javascript:alert(1)",
    "evil.com",
    "",
    undefined,
    42,
  ])("falls back to / for %j", (value) => {
    expect(safeCallbackUrl(value)).toBe("/");
  });
});
