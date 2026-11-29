import { describe, expect, it } from "vitest";
import { currencyFractionDigits, formatMoney, minorToInput, parseAmount } from "./money";

const usd = { currency: "USD" };

describe("parseAmount", () => {
  it.each([
    ["2150", 215000],
    ["2150.5", 215050],
    ["2,150.55", 215055],
    ["$2,150", 215000],
    ["USD 1,234.56", 123456],
    ["1 234.56 USD", 123456],
    [" 0.1 ", 10],
    [".5", 50],
    ["-12", -1200],
    ["0", 0],
    ["10.005", 1001],
    ["10.004", 1000],
  ])("parses %j as %i minor units", (raw, minor) => {
    expect(parseAmount(raw, usd)).toEqual({ ok: true, minor });
  });

  it("avoids floating point errors", () => {
    expect(parseAmount("0.29", usd)).toEqual({ ok: true, minor: 29 });
    expect(parseAmount("1.15", usd)).toEqual({ ok: true, minor: 115 });
  });

  it.each(["abc", "12abc", "EUR 12", "1.2.3", "$", "--1", "1e5"])("rejects %j", (raw) => {
    expect(parseAmount(raw, usd)).toEqual({ ok: false, reason: "not_a_number" });
  });

  it("reports empty input", () => {
    expect(parseAmount("   ", usd)).toEqual({ ok: false, reason: "empty" });
  });

  it("stores two fixed decimals whatever the currency", () => {
    expect(parseAmount("1,500", { currency: "JPY" })).toEqual({ ok: true, minor: 150000 });
    expect(parseAmount("¥12.5", { currency: "JPY" })).toEqual({ ok: true, minor: 1250 });
  });

  it("supports a comma decimal separator", () => {
    expect(parseAmount("€1.234,56", { currency: "EUR", decimalSeparator: "," })).toEqual({
      ok: true,
      minor: 123456,
    });
  });
});

describe("currencyFractionDigits", () => {
  it("knows common currencies", () => {
    expect(currencyFractionDigits("USD")).toBe(2);
    expect(currencyFractionDigits("BRL")).toBe(2);
    expect(currencyFractionDigits("JPY")).toBe(0);
  });
});

describe("formatMoney", () => {
  it("formats with the family currency and language", () => {
    expect(formatMoney(691100, { currency: "USD", language: "en" })).toBe("$6,911.00");
    expect(formatMoney(691100, { currency: "USD", language: "en", compact: true })).toBe("$6,911");
    expect(formatMoney(691150, { currency: "USD", language: "en", compact: true })).toBe(
      "$6,911.50",
    );
  });

  it("treats currency as display only: switching never converts the stored amount", () => {
    expect(formatMoney(691100, { currency: "EUR", language: "en", compact: true })).toBe("€6,911");
    expect(formatMoney(691100, { currency: "JPY", language: "en" })).toBe("¥6,911");
    expect(formatMoney(691150, { currency: "BRL", language: "en" })).toBe("R$6,911.50");
  });
});

describe("minorToInput", () => {
  it("writes stored amounts back as plain input text that parses to the same value", () => {
    for (const [minor, text] of [
      [450000, "4500"],
      [450050, "4500.50"],
      [5, "0.05"],
      [0, "0"],
    ] as const) {
      expect(minorToInput(minor)).toBe(text);
      expect(parseAmount(text, usd)).toEqual({ ok: true, minor });
    }
  });
});
