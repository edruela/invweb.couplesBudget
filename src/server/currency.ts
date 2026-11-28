import { SUPPORTED_CURRENCIES } from "@/domain/family";

export interface CurrencyOption {
  code: string;
  name: string;
  symbol: string;
}

/** Currency names and symbols in the family language, straight from Intl (no hard-coded text). */
export function currencyOptions(language: string): CurrencyOption[] {
  const names = new Intl.DisplayNames([language], { type: "currency" });
  return SUPPORTED_CURRENCIES.map((code) => {
    const symbol =
      new Intl.NumberFormat(language, { style: "currency", currency: code })
        .formatToParts(0)
        .find((p) => p.type === "currency")?.value ?? code;
    return { code, name: names.of(code) ?? code, symbol };
  });
}
