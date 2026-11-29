"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { adjustCommitmentAction } from "@/app/actions/review";
import { Avatar, buttonClass, inputClass } from "@/components/ui";
import type { Slot } from "@/domain/family";
import { minorToInput } from "@/domain/money";
import type { ReviewPartner } from "@/server/review";
import { ActionError, useMoney, useReviewAction } from "./client-utils";

export function CommitmentsSection(props: {
  partners: Record<Slot, ReviewPartner>;
  editable: boolean;
  currency: string;
  language: string;
}) {
  const t = useTranslations("review.commitments");
  return (
    <section
      aria-labelledby="commitments-h"
      className="flex flex-col gap-4 rounded-2xl border border-line bg-white p-4 sm:p-5"
    >
      <div>
        <h2 id="commitments-h" className="text-lg font-bold">
          {t("title")}
        </h2>
        {props.editable && <p className="mt-1 text-sm text-muted">{t("body")}</p>}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {(["A", "B"] as const).map((slot) => (
          <PartnerCommitment
            key={slot}
            partner={props.partners[slot]}
            editable={props.editable}
            currency={props.currency}
            language={props.language}
          />
        ))}
      </div>
    </section>
  );
}

function PartnerCommitment(props: {
  partner: ReviewPartner;
  editable: boolean;
  currency: string;
  language: string;
}) {
  const t = useTranslations("review.commitments");
  const tx = useTranslations("review.expenses");
  const { withUnit } = useMoney(props.currency, props.language);
  const { partner } = props;
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState({ regularMonthly: "", specialAnnual: "" });
  const action = useReviewAction();
  const id = `commitment-${partner.slot}`;

  function startEditing() {
    setValues({
      regularMonthly: minorToInput(partner.commitment.regularMonthly),
      specialAnnual: minorToInput(partner.commitment.specialAnnual),
    });
    action.reset();
    setEditing(true);
  }

  const fieldError = (field: "regularMonthly" | "specialAnnual") =>
    action.fields[field]
      ? t(`fieldErrors.${action.fields[field]}` as "fieldErrors.required")
      : null;

  return (
    <div
      className="flex flex-col gap-3 rounded-xl bg-canvas p-4"
      aria-label={partner.name}
      role="group"
    >
      <div className="flex flex-wrap items-center gap-3">
        <Avatar name={partner.name} slot={partner.slot} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="font-bold">{partner.name}</span>
          <span className="text-sm text-muted" data-testid={`${id}-current`}>
            {t("current", {
              regular: withUnit(partner.commitment.regularMonthly, "regular"),
              special: withUnit(partner.commitment.specialAnnual, "special"),
            })}
          </span>
        </div>
        {props.editable && !editing && (
          <button
            type="button"
            onClick={startEditing}
            aria-label={t("adjustLabel", { name: partner.name })}
            className={buttonClass.secondary}
          >
            {t("adjust")}
          </button>
        )}
      </div>
      {editing && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            action.run(
              () => adjustCommitmentAction({ slot: partner.slot, ...values }),
              () => setEditing(false),
            );
          }}
        >
          {(
            [
              ["regularMonthly", t("regular")],
              ["specialAnnual", t("special")],
            ] as const
          ).map(([field, label]) => {
            const error = fieldError(field);
            return (
              <div key={field} className="flex min-w-36 flex-1 flex-col gap-1.5">
                <label htmlFor={`${id}-${field}`} className="text-sm font-semibold">
                  {label}
                </label>
                <input
                  id={`${id}-${field}`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={values[field]}
                  onChange={(e) => setValues((v) => ({ ...v, [field]: e.target.value }))}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? `${id}-${field}-error` : undefined}
                  className={inputClass}
                />
                {error && (
                  <p id={`${id}-${field}-error`} className="text-sm font-medium text-over">
                    {error}
                  </p>
                )}
              </div>
            );
          })}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={action.pending} className={buttonClass.primary}>
              {t("save")}
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className={buttonClass.secondary}
            >
              {tx("cancel")}
            </button>
          </div>
          {action.fields.form && (
            <p role="alert" className="basis-full text-sm font-medium text-over">
              {t(`fieldErrors.${action.fields.form}` as "fieldErrors.both_zero")}
            </p>
          )}
          <ActionError state={action.state} />
        </form>
      )}
    </div>
  );
}
