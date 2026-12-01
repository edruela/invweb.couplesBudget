import { describe, expect, it } from "vitest";
import { normalizeSignInEmail } from "./sign-in-email";

describe("normalizeSignInEmail", () => {
  it("trims and lowercases a valid address", () => {
    expect(normalizeSignInEmail("  Maria.Rivera@Example.COM ")).toBe("maria.rivera@example.com");
  });

  it("turns a full-width at sign into a real one before checking", () => {
    expect(normalizeSignInEmail("maria＠example.com")).toBe("maria@example.com");
  });

  it.each([
    ["two at signs", "maria@evil.com@example.com"],
    ["a comma-separated list", "maria@example.com,daniel@example.com"],
    ["free text", "Maria Rivera <maria@example.com>"],
    ["a quoted local part", '"attacker@evil.com"@example.com'],
    ["a 300-character address", `${"a".repeat(288)}@example.com`],
    ["an empty value", ""],
    ["a non-string value", undefined],
  ])("rejects %s", (_, value) => {
    expect(() => normalizeSignInEmail(value)).toThrow();
  });
});
