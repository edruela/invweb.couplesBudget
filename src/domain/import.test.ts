import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeUtf8, expenseKey, totalsByBucket, validateImport } from "./import";

const usd = { currency: "USD" };
const fixture = readFileSync(
  new URL("../../fixtures/budget-import-template.csv", import.meta.url),
  "utf8",
);

describe("validateImport with the fixture", () => {
  it("imports all 25 rows with the expected totals", () => {
    const result = validateImport(fixture, usd);
    expect(result.fileProblems).toEqual([]);
    expect(result.skipped).toEqual([]);
    expect(result.rows).toHaveLength(25);
    expect(totalsByBucket(result.rows)).toEqual({ regular: 691100, special: 1990000 });
    expect(result.rows[0]).toMatchObject({
      line: 2,
      category: "Housing",
      subcategory: "Mortgage",
      bucket: "regular",
      amount: 215000,
      previousAmount: 215000,
    });
  });
});

describe("validateImport", () => {
  const header = "category,subcategory,bucket,amount,previous_amount";

  it("accepts case-insensitive column names, a BOM and CRLF line endings", () => {
    const text = '﻿Category,SUBCATEGORY,Bucket,Amount\r\nFood,Groceries,Regular,"$1,920.50"\r\n';
    const result = validateImport(text, usd);
    expect(result.skipped).toEqual([]);
    expect(result.rows).toEqual([
      expect.objectContaining({ bucket: "regular", amount: 192050, previousAmount: null }),
    ]);
  });

  it("reports missing required columns", () => {
    expect(validateImport("category,amount\nx,1", usd).fileProblems).toEqual([
      { code: "missing_columns", columns: ["subcategory", "bucket"] },
    ]);
  });

  it("reports an empty file", () => {
    expect(validateImport("", usd).fileProblems).toEqual([{ code: "empty_file" }]);
  });

  it("rejects a row with a missing value", () => {
    const result = validateImport(`${header}\nFood,,regular,10,\n`, usd);
    expect(result.rows).toEqual([]);
    expect(result.skipped).toEqual([
      expect.objectContaining({
        line: 2,
        problems: [{ code: "missing_value", column: "subcategory" }],
      }),
    ]);
  });

  it("rejects a row with too few fields as missing values", () => {
    const result = validateImport(`${header}\nFood,Groceries\n`, usd);
    expect(result.skipped[0]?.problems).toEqual([
      { code: "missing_value", column: "bucket" },
      { code: "missing_value", column: "amount" },
    ]);
  });

  it("rejects an unknown bucket", () => {
    const result = validateImport(`${header}\nFood,Groceries,monthly,10,\n`, usd);
    expect(result.skipped[0]?.problems).toEqual([{ code: "unknown_bucket", value: "monthly" }]);
  });

  it.each(["0", "-5", "abc", "$0.00"])("rejects amount %j", (amount) => {
    const result = validateImport(`${header}\nFood,Groceries,regular,"${amount}",\n`, usd);
    expect(result.skipped[0]?.problems).toEqual([{ code: "amount_not_above_zero", value: amount }]);
  });

  it("rejects a previous_amount that isn't a number but accepts an empty one", () => {
    const result = validateImport(
      `${header}\nFood,Groceries,regular,10,n/a\nFood,Dining,regular,10,\n`,
      usd,
    );
    expect(result.skipped).toEqual([
      expect.objectContaining({
        line: 2,
        problems: [{ code: "previous_amount_not_a_number", value: "n/a" }],
      }),
    ]);
    expect(result.rows.map((r) => r.subcategory)).toEqual(["Dining"]);
  });

  it("rejects a repeated category and subcategory, case-insensitively", () => {
    const text = `${header}\nFood,Groceries,regular,10,\nfood, GROCERIES ,regular,20,\n`;
    const result = validateImport(text, usd);
    expect(result.rows).toHaveLength(1);
    expect(result.skipped).toEqual([
      expect.objectContaining({ line: 3, problems: [{ code: "duplicate", firstLine: 2 }] }),
    ]);
  });

  it("imports the valid rows when some rows fail, and lists every problem of a row", () => {
    const text = `${header}\nFood,Groceries,regular,10,\n,Bad,weekly,0,x\nTravel,Holiday,special,6500,\n`;
    const result = validateImport(text, usd);
    expect(result.rows.map((r) => r.line)).toEqual([2, 4]);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]?.problems.map((p) => p.code)).toEqual([
      "missing_value",
      "unknown_bucket",
      "amount_not_above_zero",
      "previous_amount_not_a_number",
    ]);
  });

  it("handles quoted fields with commas", () => {
    const text = `${header}\n"Utilities","Water, sewer",regular,62,58\n`;
    expect(validateImport(text, usd).rows[0]?.subcategory).toBe("Water, sewer");
  });
});

describe("expenseKey", () => {
  it("is case- and whitespace-insensitive", () => {
    expect(expenseKey(" Food ", "Dining  out")).toBe(expenseKey("food", "dining out"));
    expect(expenseKey("Food", "Dining")).not.toBe(expenseKey("Food", "Dining out"));
  });
});

describe("UTF-8 only", () => {
  it("decodes valid UTF-8 with accents, dropping a byte-order mark", () => {
    const bytes = new TextEncoder().encode("\uFEFFcategory\nCafé,Crème");
    expect(decodeUtf8(bytes)).toBe("category\nCafé,Crème");
  });

  it("rejects bytes that aren't UTF-8, such as a Windows-1252 export", () => {
    // "Café" in Windows-1252: é is the single byte 0xE9.
    expect(decodeUtf8(new Uint8Array([0x43, 0x61, 0x66, 0xe9]))).toBeNull();
  });

  it("reports text that was decoded from another encoding", () => {
    const text = "category,subcategory,bucket,amount\nCaf\uFFFD,Bar,regular,10\n";
    expect(validateImport(text, usd).fileProblems).toEqual([{ code: "unsupported_encoding" }]);
  });
});
