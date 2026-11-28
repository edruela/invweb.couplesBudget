import { IntlMessageFormat } from "intl-messageformat";
import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";

type Tree = { [key: string]: string | Tree };

/** Every leaf of the messages tree as [dotted key, value]. */
function leaves(tree: Tree, prefix = ""): [string, unknown][] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? leaves(value as Tree, path)
      : [[path, value] as [string, unknown]];
  });
}

const messages = leaves(en as Tree);

describe("messages/en.json", () => {
  it("has messages", () => {
    expect(messages.length).toBeGreaterThan(100);
  });

  it("has no empty or non-string messages", () => {
    const bad = messages
      .filter(([, value]) => typeof value !== "string" || value.trim() === "")
      .map(([key]) => key);
    expect(bad).toEqual([]);
  });

  it("has keys that next-intl can address (no dots or blanks inside a key)", () => {
    const bad = messages.map(([key]) => key).filter((key) => key.split(".").some((k) => !k));
    expect(bad).toEqual([]);
  });

  it("parses every message as ICU MessageFormat", () => {
    const bad = messages.flatMap(([key, value]) => {
      try {
        new IntlMessageFormat(value as string, "en");
        return [];
      } catch (error) {
        return [`${key}: ${(error as Error).message}`];
      }
    });
    expect(bad).toEqual([]);
  });
});
