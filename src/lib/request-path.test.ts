import { describe, expect, it } from "vitest";
import { returnPathFrom } from "./request-path";

describe("returnPathFrom", () => {
  it("keeps a family page with its query", () => {
    expect(returnPathFrom("/board?lane=special")).toBe("/board?lane=special");
  });

  it.each([
    null,
    undefined,
    "",
    "/",
    "https://evil.example/board",
    "//evil.example",
    "/\\evil.example",
  ])("falls back to the default for %s", (value) => {
    expect(returnPathFrom(value)).toBeUndefined();
  });
});
