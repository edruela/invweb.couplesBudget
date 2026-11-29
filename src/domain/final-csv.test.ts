import { describe, expect, it } from "vitest";
import { NAMES, caseInput, translator } from "@/test/final-helpers";
import { CASE_COMMITMENTS } from "@/test/review-case";
import { parseCsv } from "./csv";
import { buildFinalBudget } from "./final";
import { buildFinalCsv, csvField, csvText, decimal, toCsv } from "./final-csv";

const budget = (rolloverEnabled = true, expenses = caseInput()) =>
  buildFinalBudget({ commitments: CASE_COMMITMENTS, expenses, rolloverEnabled });

const csvOf = (b = budget(), names: { A: string; B: string } = NAMES) =>
  buildFinalCsv(b, { t: translator("final.export"), names, currency: "USD" });

const rowsOf = (csv: string) => parseCsv(csv).map((r) => r.fields);

describe("csvField and csvText", () => {
  it("leaves plain fields alone", () => {
    expect(csvField("Rent")).toBe("Rent");
    expect(csvField("1800.00")).toBe("1800.00");
    expect(csvField("")).toBe("");
  });

  it("quotes commas, quotes, line breaks and edge spaces", () => {
    expect(csvField("Water, sewer")).toBe('"Water, sewer"');
    expect(csvField('The "big" trip')).toBe('"The ""big"" trip"');
    expect(csvField("two\nlines")).toBe('"two\nlines"');
    expect(csvField("cr\rlf")).toBe('"cr\rlf"');
    expect(csvField(" padded")).toBe('" padded"');
  });

  it("defuses text a spreadsheet would run as a formula", () => {
    expect(csvText("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvText("+1")).toBe("'+1");
    expect(csvText("-sum")).toBe("'-sum");
    expect(csvText("@cmd")).toBe("'@cmd");
    expect(csvText("=1,2")).toBe(`"'=1,2"`);
    expect(csvText("Rent")).toBe("Rent");
  });
});

describe("decimal", () => {
  it("writes hundredths as a plain decimal", () => {
    expect(decimal(180000)).toBe("1800.00");
    expect(decimal(9999)).toBe("99.99");
    expect(decimal(5)).toBe("0.05");
    expect(decimal(0)).toBe("0.00");
    expect(decimal(-6999)).toBe("-69.99");
  });
});

describe("toCsv", () => {
  it("starts with a byte-order mark and ends every row with CRLF", () => {
    expect(toCsv([["a", "b"], ["c"]])).toBe("﻿a,b\r\nc\r\n");
  });
});

describe("buildFinalCsv", () => {
  it("has a header and one row per expense, with shares that add up", () => {
    const rows = rowsOf(csvOf());
    expect(rows[0]).toEqual([
      "Category",
      "Subcategory",
      "Bucket",
      "Amount (USD)",
      "Unit",
      "Covered by",
      "Daniel's share",
      "Maria's share",
      "State",
      "Reason",
    ]);
    const expenseRows = rows.slice(1, 15);
    expect(expenseRows).toHaveLength(14);
    expect(expenseRows).toContainEqual([
      "Utilities",
      "Internet",
      "Regular",
      "99.99",
      "per month",
      "Split 30/70",
      "30.00",
      "69.99",
      "In the budget",
      "",
    ]);
    expect(expenseRows).toContainEqual([
      "Home",
      "Kitchen renovation",
      "Special project",
      "6000.00",
      "per year",
      "Daniel",
      "6000.00",
      "0.00",
      "In the budget",
      "",
    ]);
    expect(expenseRows).toContainEqual([
      "Subscriptions",
      "Magazine",
      "Regular",
      "15.00",
      "per month",
      "Not covered",
      "0.00",
      "0.00",
      "Removed",
      "We read it online",
    ]);
    expect(expenseRows).toContainEqual([
      "Kids",
      "Swimming",
      "Regular",
      "45.00",
      "per month",
      "Daniel",
      "0.00",
      "0.00",
      "Missing from import",
      "",
    ]);
    for (const row of expenseRows) {
      if (row[8] !== "In the budget" || row[5] === "Not covered") continue;
      const cents = (s: string) => Math.round(Number(s) * 100);
      expect(cents(row[6]!) + cents(row[7]!)).toBe(cents(row[3]!));
    }
  });

  it("ends with the summary rows: the same totals as the joint review", () => {
    const b = budget();
    const rows = rowsOf(csvOf(b));
    const summary = rows.filter((r) => r[0] === "Totals");
    const d = (minor: number) => decimal(minor);
    expect(summary).toEqual([
      ["Totals", "Daniel", "Regular", "3000.00", "2280.00", "720.00", "per month"],
      ["Totals", "Maria", "Regular", "800.00", "869.99", "-69.99", "per month"],
      ["Totals", "Family", "Regular", "3800.00", "3149.99", "650.01", "per month"],
      ["Totals", "Daniel", "Special project", "13640.00", "9500.51", "4139.49", "per year"],
      ["Totals", "Maria", "Special project", "4000.00", "5000.50", "-1000.50", "per year"],
      ["Totals", "Family", "Special project", "17640.00", "14501.01", "3138.99", "per year"],
    ]);
    expect(summary[2]!.slice(3, 6)).toEqual([
      d(b.totals.regular.family.available),
      d(b.totals.regular.family.covered),
      d(b.totals.regular.family.balance),
    ]);
    expect(rows.filter((r) => r[0] === "Not covered")).toEqual([
      ["Not covered", "Family", "Regular", "", "120.00", "", "per month"],
      ["Not covered", "Family", "Special project", "", "700.00", "", "per year"],
    ]);
    expect(rows.filter((r) => r[0] === "Roll-over" && r[1] !== "Partner")).toEqual([
      ["Roll-over", "Daniel", "720.00", "8640.00", "8640.00", "On"],
      ["Roll-over", "Maria", "0.00", "0.00", "0.00", "On"],
      ["Roll-over", "Family", "720.00", "8640.00", "8640.00", "On"],
    ]);
  });

  it("shows the roll-over it would have added, but adds nothing, when it is off", () => {
    const rows = rowsOf(csvOf(budget(false)));
    expect(rows.find((r) => r[0] === "Roll-over" && r[1] === "Daniel")).toEqual([
      "Roll-over",
      "Daniel",
      "720.00",
      "8640.00",
      "0.00",
      "Off",
    ]);
    expect(rows.find((r) => r[0] === "Totals" && r[1] === "Daniel" && r[2] !== "Regular")).toEqual([
      "Totals",
      "Daniel",
      "Special project",
      "5000.00",
      "9500.51",
      "-4500.51",
      "per year",
    ]);
  });

  it("quotes and defuses names and categories typed by people", () => {
    const expenses = caseInput().map((e) =>
      e.id === "rent" ? { ...e, category: "=cmd|' /C calc'!A0", subcategory: 'Rent, "flat"' } : e,
    );
    const csv = csvOf(budget(true, expenses), { A: "Dan, Jr.", B: "Maria" });
    expect(csv).toContain(`'=cmd|' /C calc'!A0,"Rent, ""flat""",Regular,1800.00`);
    const rows = rowsOf(csv);
    expect(rows[0]![6]).toBe("Dan, Jr.'s share");
    expect(rows.find((r) => r[1] === 'Rent, "flat"')![5]).toBe("Dan, Jr.");
  });
});
