"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { saveCommitmentAction } from "@/app/actions/commitments";
import { buttonClass, Card, inputClass } from "@/components/ui";
import { commitmentTotals } from "@/domain/commitment";
import { formatMoney, minorToInput, parseAmount } from "@/domain/money";
import { idle } from "@/server/action-state";

type Field = "regularMonthly" | "specialAnnual";

export function CommitForm(props: {
  year: number;
  currency: string;
  language: string;
  regularMonthly: number | null;
  specialAnnual: number | null;
  editable: boolean;
  lockReason: "commitment_submitted" | "commitment_closed" | null;
}) {
  const t = useTranslations("commit");
  const te = useTranslations("errors");
  const [state, action, pending] = useActionState(saveCommitmentAction, idle);
  const [values, setValues] = useState<Record<Field, string>>({
    regularMonthly: props.regularMonthly === null ? "" : minorToInput(props.regularMonthly),
    specialAnnual: props.specialAnnual === null ? "" : minorToInput(props.specialAnnual),
  });

  const money = (minor: number) =>
    formatMoney(minor, { currency: props.currency, language: props.language, compact: true });
  const amountOf = (field: Field) => {
    const parsed = parseAmount(values[field], { currency: props.currency });
    return parsed.ok && parsed.minor > 0 ? parsed.minor : 0;
  };
  const totals = commitmentTotals({
    regularMonthly: amountOf("regularMonthly"),
    specialAnnual: amountOf("specialAnnual"),
  });

  const fields = state.status === "error" ? (state.fields ?? {}) : {};
  const fieldError = (field: Field) =>
    fields[field] ? t(`fieldErrors.${fields[field]}` as "fieldErrors.required") : null;
  const symbol =
    new Intl.NumberFormat(props.language, { style: "currency", currency: props.currency })
      .formatToParts(0)
      .find((p) => p.type === "currency")?.value ?? props.currency;

  function AmountInput({ field, label, unit }: { field: Field; label: string; unit: string }) {
    const error = fieldError(field);
    const id = `commit-${field}`;
    if (!props.editable) {
      return (
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold">{label}</span>
          <span className="text-2xl font-bold">
            {money(
              field === "regularMonthly" ? (props.regularMonthly ?? 0) : (props.specialAnnual ?? 0),
            )}
            <span className="ml-1 text-base font-medium text-muted">{unit}</span>
          </span>
        </div>
      );
    }
    return (
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
        </label>
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="text-lg font-semibold text-muted">
            {symbol}
          </span>
          <input
            id={id}
            name={field}
            inputMode="decimal"
            autoComplete="off"
            value={values[field]}
            onChange={(e) => setValues((v) => ({ ...v, [field]: e.target.value }))}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            className={`${inputClass} max-w-48 text-lg font-semibold`}
          />
          <span className="text-muted">{unit}</span>
        </div>
        {error && (
          <p id={`${id}-error`} className="text-sm font-medium text-over">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="flex flex-col gap-4">
          <div>
            <h2 className="text-lg font-bold">{t("regularTitle")}</h2>
            <p className="mt-1 text-sm text-muted">{t("regularBody")}</p>
          </div>
          {AmountInput({ field: "regularMonthly", label: t("monthlyLabel"), unit: t("perMonth") })}
          <p className="text-sm text-muted" aria-live="polite">
            {t("regularYear", { amount: money(totals.regularAnnual) })}
          </p>
        </Card>
        <Card className="flex flex-col gap-4">
          <div>
            <h2 className="text-lg font-bold">{t("specialTitle")}</h2>
            <p className="mt-1 text-sm text-muted">{t("specialBody")}</p>
          </div>
          {AmountInput({ field: "specialAnnual", label: t("annualLabel"), unit: t("perYear") })}
          <p className="text-sm text-muted">{t("rolloverNote")}</p>
        </Card>
      </div>

      <Card className="flex flex-col gap-1 border-[#BFD0F7] bg-[#F4F7FE]" aria-live="polite">
        <h2 className="font-semibold">{t("totalTitle", { year: props.year })}</h2>
        <p className="text-3xl font-bold">
          {money(totals.totalAnnual)}
          <span className="ml-1 text-base font-medium text-muted">{t("perYear")}</span>
        </p>
        <p className="text-sm text-muted">
          {t("totalBreakdown", {
            regular: money(totals.regularAnnual),
            special: money(amountOf("specialAnnual")),
          })}
        </p>
      </Card>

      {props.editable ? (
        <div className="flex flex-col gap-3">
          {state.status === "error" && (
            <p role="alert" className="font-medium text-over">
              {fields.form
                ? t(`fieldErrors.${fields.form}` as "fieldErrors.both_zero")
                : te(state.error)}
            </p>
          )}
          {state.status === "ok" && state.message === "draft" && (
            <p role="status" className="font-medium text-partner-b">
              {t("draftSaved")}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button
              type="submit"
              name="intent"
              value="submit"
              disabled={pending}
              className={buttonClass.primary}
            >
              {t("submit")}
            </button>
            <button
              type="submit"
              name="intent"
              value="draft"
              disabled={pending}
              className={buttonClass.secondary}
            >
              {t("saveDraft")}
            </button>
          </div>
          <p className="text-sm text-muted">{t("submitNote")}</p>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3">
          <p role="status" className="font-medium text-partner-b">
            {props.lockReason === "commitment_closed" ? te("commitment_closed") : t("submitted")}
          </p>
          <Link href="/dashboard" className={buttonClass.primary}>
            {t("next")}
          </Link>
        </div>
      )}
    </form>
  );
}
