"use client";

import { useTranslations } from "next-intl";
import { setRolloverAction } from "@/app/actions/review";
import type { Slot } from "@/domain/family";
import type { ReviewTotals } from "@/domain/review";
import { ActionError, coverColors, useMoney, useReviewAction } from "./client-utils";

export function RolloverSection(props: {
  enabled: boolean;
  rollover: ReviewTotals["rollover"];
  names: Record<Slot, string>;
  editable: boolean;
  currency: string;
  language: string;
}) {
  const t = useTranslations("review.rollover");
  const { money } = useMoney(props.currency, props.language);
  const action = useReviewAction();
  const on = props.enabled;

  return (
    <section
      aria-labelledby="rollover-h"
      className="flex flex-wrap items-center justify-between gap-5 rounded-2xl border border-line bg-white p-4 sm:p-5"
    >
      <div className="flex min-w-0 flex-[1_1_20rem] flex-col gap-1.5">
        <h2 id="rollover-h" className="text-lg font-bold">
          {t("title")}
        </h2>
        <p className="text-sm text-muted">{t("body")}</p>
        <ul className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {(["A", "B"] as const).map((slot) => (
            <li key={slot} data-testid={`rollover-${slot}`}>
              <span className={`font-bold ${coverColors[slot].text}`}>{props.names[slot]}</span>{" "}
              {t("line", {
                unused: money(props.rollover[slot].unusedMonthly),
                annual: money(props.rollover[slot].annual),
              })}
            </li>
          ))}
        </ul>
      </div>
      {props.editable ? (
        <button
          type="button"
          aria-pressed={on}
          disabled={action.pending}
          onClick={() => action.run(() => setRolloverAction({ enabled: !on }))}
          className="flex min-h-12 items-center gap-3 rounded-xl border border-[#DCE1E8] bg-white px-4 font-semibold hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-partner-a disabled:opacity-60"
        >
          <span
            aria-hidden="true"
            className={`relative block h-[26px] w-11 rounded-full ${on ? "bg-partner-a" : "bg-[#8B94A3]"}`}
          >
            <span
              className={`absolute top-[3px] size-5 rounded-full bg-white shadow ${on ? "left-[21px]" : "left-[3px]"}`}
            />
          </span>
          {on ? t("on") : t("off")}
        </button>
      ) : (
        <p className="font-semibold">{on ? t("on") : t("off")}</p>
      )}
      <ActionError state={action.state} />
    </section>
  );
}
