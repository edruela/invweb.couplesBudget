import { describe, expect, it } from "vitest";
import {
  checkPassphrase,
  newPassphraseFieldProblems,
  newPassphraseInput,
  passphraseProblem,
  passphraseStrength,
} from "./passphrase";

describe("newPassphraseFieldProblems", () => {
  it("reports each field's problem", () => {
    expect(
      newPassphraseFieldProblems({ passphrase: "short", confirm: "short", understood: false }),
    ).toEqual({ passphrase: "too_short", understood: "required" });
    expect(
      newPassphraseFieldProblems({
        passphrase: "blue river morning",
        confirm: "blue river",
        understood: true,
      }),
    ).toEqual({ passphraseConfirm: "mismatch" });
  });

  it("is null when everything is fine", () => {
    const form = new FormData();
    form.set("passphrase", "blue river morning");
    form.set("passphraseConfirm", "blue river morning");
    form.set("understood", "on");
    expect(newPassphraseFieldProblems(newPassphraseInput(form))).toBeNull();
  });
});

describe("passphraseProblem", () => {
  it("requires a value", () => {
    expect(passphraseProblem("")).toBe("required");
  });

  it("needs at least 12 characters, counting emoji once", () => {
    expect(passphraseProblem("short phrase")).toBeNull(); // exactly 12
    expect(passphraseProblem("short phras")).toBe("too_short");
    expect(passphraseProblem("🙂".repeat(11) + "a")).toBeNull();
    expect(passphraseProblem("🙂".repeat(6))).toBe("too_short");
  });

  it("refuses a passphrase of one repeated character", () => {
    expect(passphraseProblem("aaaaaaaaaaaaaaaa")).toBe("one_character");
  });

  it("checks the confirmation when given", () => {
    expect(passphraseProblem("blue river morning", "blue river mornin")).toBe("mismatch");
    expect(passphraseProblem("blue river morning", "blue river morning")).toBeNull();
  });
});

describe("passphraseStrength", () => {
  it("is weak under the minimum or with few distinct characters", () => {
    expect(passphraseStrength("abc")).toBe("weak");
    expect(passphraseStrength("abababababababab")).toBe("weak");
  });

  it("is fair for a valid but plain phrase", () => {
    expect(passphraseStrength("blue river morning")).toBe("fair");
  });

  it("is strong for long multi-word or mixed phrases", () => {
    expect(passphraseStrength("blue river morning coffee")).toBe("strong");
    expect(passphraseStrength("Rivera-Budget-2027!")).toBe("strong");
  });
});

describe("checkPassphrase (server rules)", () => {
  it("accepts 12 or more characters", () => {
    expect(checkPassphrase("correct horse")).toBeNull();
    expect(checkPassphrase("abcdefghijkl")).toBeNull();
  });

  it("rejects fewer than 12 characters, counting characters not code units", () => {
    expect(checkPassphrase("abcdefghijk")).toBe("too_short");
    expect(checkPassphrase("")).toBe("too_short");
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
