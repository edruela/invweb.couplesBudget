"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { Bucket } from "@/domain/import";
import { formatMoney } from "@/domain/money";
import { idle, type ActionState } from "@/server/action-state";

/** Family currency formatting with the unit of each bucket: "$120/mo", "$700/yr". */
export function useMoney(currency: string, language: string) {
  const t = useTranslations("review");
  const money = (minor: number) => formatMoney(minor, { currency, language, compact: true });
  const withUnit = (minor: number, bucket: Bucket) =>
    t(bucket === "regular" ? "perMonth" : "perYear", { amount: money(minor) });
  return { money, withUnit };
}

/** Runs a review server action in a transition and keeps its result for messages. */
export function useReviewAction() {
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<ActionState>(idle);
  function run(action: () => Promise<ActionState>, onOk?: () => void) {
    startTransition(async () => {
      const result = await action();
      setState(result);
      if (result.status === "ok") onOk?.();
    });
  }
  const fields = state.status === "error" ? (state.fields ?? {}) : {};
  return { pending, state, fields, run, reset: () => setState(idle) };
}

/** Shows a failed action's message (not its field errors, which sit next to the fields). */
export function ActionError({ state }: { state: ActionState }) {
  const te = useTranslations("errors");
  if (state.status !== "error") return null;
  if (state.error === "invalid_input" && state.fields && Object.keys(state.fields).length > 0) {
    return null;
  }
  return (
    <p role="alert" className="basis-full text-sm font-medium text-over">
      {te(state.error)}
    </p>
  );
}

/**
 * Keeps the review in step with the other partner's changes: refreshes the server data every
 * few seconds while the page is visible. Typed values and open editors are kept.
 */
export function AutoRefresh({ seconds = 5 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return null;
}

export const coverColors = {
  A: {
    on: "bg-partner-a text-white border-partner-a",
    text: "text-partner-a",
    dot: "bg-partner-a",
  },
  B: {
    on: "bg-partner-b text-white border-partner-b",
    text: "text-partner-b",
    dot: "bg-partner-b",
  },
  split: { on: "bg-split text-white border-split", text: "text-split", dot: "bg-split" },
  none: {
    on: "bg-[#FDF3E7] text-[#9A3F07] border-[#F3C892]",
    text: "text-uncovered",
    dot: "bg-uncovered",
  },
} as const;
