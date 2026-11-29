"use client";

import { useTranslations } from "next-intl";
import { approveBudgetAction, withdrawApprovalAction } from "@/app/actions/review";
import type { Slot } from "@/domain/family";
import type { ReviewPartner } from "@/server/review";
import { ActionError, useReviewAction } from "./client-utils";

/** Each partner approves for themselves. When both have, the year is approved. */
export function ApprovalSection(props: {
  year: number;
  partners: Record<Slot, ReviewPartner>;
  editable: boolean;
  allCovered: boolean;
}) {
  const t = useTranslations("review.approve");
  const action = useReviewAction();
  const me = props.partners.A.isMe ? props.partners.A : props.partners.B;

  return (
    <section
      aria-labelledby="approve-h"
      className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-ink p-5 text-white sm:p-6"
    >
      <div className="flex min-w-0 flex-[1_1_20rem] flex-col gap-1.5">
        <h2 id="approve-h" className="text-lg font-bold">
          {t("title", { year: props.year })}
        </h2>
        {props.editable && (
          <p className="text-sm text-[#C9D0DA]">
            {props.allCovered ? t("hintCovered") : t("hintOpen")} {t("hintChanges")}
          </p>
        )}
        <ul className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm font-semibold">
          {(["A", "B"] as const).map((slot) => {
            const partner = props.partners[slot];
            return (
              <li key={slot} data-testid={`approval-${slot}`} className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={`size-2.5 rounded-full ${slot === "A" ? "bg-[#7EA0F5]" : "bg-[#6FCF8F]"}`}
                />
                {partner.approved
                  ? t("approved", { name: partner.name })
                  : t("waiting", { name: partner.name })}
                {partner.approved && <span aria-hidden="true">✓</span>}
              </li>
            );
          })}
        </ul>
      </div>
      {props.editable && (
        <div className="flex flex-wrap gap-2">
          {me.approved ? (
            <button
              type="button"
              disabled={action.pending}
              onClick={() => action.run(() => withdrawApprovalAction())}
              className="inline-flex min-h-12 items-center rounded-xl border border-[#8B94A3] px-4 font-semibold text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60"
            >
              {t("withdraw")}
            </button>
          ) : (
            <button
              type="button"
              disabled={action.pending}
              onClick={() => action.run(() => approveBudgetAction())}
              className="inline-flex min-h-12 items-center rounded-xl bg-white px-5 font-bold text-ink hover:bg-[#E3E6EB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60"
            >
              {t("approve", { name: me.name })}
            </button>
          )}
        </div>
      )}
      <div className="basis-full empty:hidden [&_p]:text-[#FCA5A5]">
        <ActionError state={action.state} />
      </div>
    </section>
  );
}
