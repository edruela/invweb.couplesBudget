import { describe, expect, it } from "vitest";
import { checkPassphrase } from "./passphrase";

describe("checkPassphrase", () => {
  it("accepts 12 or more characters", () => {
    expect(checkPassphrase("correct horse")).toBeNull();
    expect(checkPassphrase("abcdefghijkl")).toBeNull();
  });

  it("rejects fewer than 12 characters", () => {
    expect(checkPassphrase("abcdefghijk")).toBe("too_short");
    expect(checkPassphrase("")).toBe("too_short");
  });

  it("counts characters, not code units", () => {
    expect(checkPassphrase("🔑🔑🔑🔑🔑🔑a")).toBe("too_short");
  });

  it("rejects one character repeated", () => {
    expect(checkPassphrase("aaaaaaaaaaaaaaaa")).toBe("one_character");
    expect(checkPassphrase("            ")).toBe("one_character");
  });

  it("rejects absurdly long input", () => {
    expect(checkPassphrase("ab".repeat(600))).toBe("too_long");
  });
});
