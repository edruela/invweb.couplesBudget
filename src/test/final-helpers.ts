/**
 * Helpers for the final budget tests: the review test case as final-budget input, and the real
 * English messages as translators (so the tests also catch missing keys).
 */
import { createTranslator } from "next-intl";
import messages from "../../messages/en.json";
import type { FinalExpenseInput } from "../domain/final";
import { formatMoney } from "../domain/money";
import { CASE_EXPENSES } from "./review-case";

export type Translate = (key: string, values?: Record<string, string | number>) => string;

export function translator(namespace: "final" | "final.export" | "final.decisions"): Translate {
  const t = createTranslator({
    locale: "en",
    messages,
    namespace,
    onError: (error) => {
      throw error;
    },
  });
  return (key, values) => t(key as never, values as never);
}

export const NAMES = { A: "Daniel", B: "Maria" } as const;

export const usd = (minor: number) =>
  formatMoney(minor, { currency: "USD", language: "en", compact: true });

export const caseInput = (): FinalExpenseInput[] =>
  CASE_EXPENSES.map((x) => ({
    id: x.key,
    category: x.category,
    subcategory: x.subcategory,
    bucket: x.bucket,
    amount: x.amount,
    source: x.source,
    state: x.state,
    removedReason: x.state === "removed" ? "We read it online" : null,
    cover: x.cover,
  }));
