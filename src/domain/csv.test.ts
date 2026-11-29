import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";

describe("parseCsv", () => {
  it("reads simple rows with line numbers", () => {
    expect(parseCsv("a,b\n1,2\n")).toEqual([
      { line: 1, fields: ["a", "b"] },
      { line: 2, fields: ["1", "2"] },
    ]);
  });

  it("handles Windows and old Mac line endings", () => {
    expect(parseCsv("a,b\r\n1,2\r\n3,4").map((r) => r.fields)).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ]);
    expect(parseCsv("a\r1\r").map((r) => r.fields)).toEqual([["a"], ["1"]]);
  });

  it("ignores a byte-order mark", () => {
    expect(parseCsv("﻿category,amount\nx,1")[0]?.fields).toEqual(["category", "amount"]);
  });

  it("supports quoted fields with separators, quotes and line breaks", () => {
    const records = parseCsv('a,b\n"Water, sewer","He said ""hi"""\n"multi\nline",x\nlast,y');
    expect(records).toEqual([
      { line: 1, fields: ["a", "b"] },
      { line: 2, fields: ["Water, sewer", 'He said "hi"'] },
      { line: 3, fields: ["multi\nline", "x"] },
      { line: 5, fields: ["last", "y"] },
    ]);
  });

  it("skips blank lines but keeps their line numbers", () => {
    expect(parseCsv("a\n\n1\n\n")).toEqual([
      { line: 1, fields: ["a"] },
      { line: 3, fields: ["1"] },
    ]);
  });

  it("keeps empty fields", () => {
    expect(parseCsv('a,,""\n,')).toEqual([
      { line: 1, fields: ["a", "", ""] },
      { line: 2, fields: ["", ""] },
    ]);
  });
});
