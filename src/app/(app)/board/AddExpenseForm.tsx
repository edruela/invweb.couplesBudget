"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { buttonClass, inputClass } from "@/components/ui";
import type { Lane } from "@/domain/board";

export interface AddExpenseValues {
  category: string;
  subcategory: string;
  amount: string;
  bucket: string;
  lane: Lane;
}

export type AddExpenseResult = { ok: true } | { ok: false; fields?: Record<string, string> };

/** "+ Add expense" at the bottom of a lane, opening a small form in place. */
export function AddExpense({
  lane,
  laneTitle,
  disabled,
  onAdd,
}: {
  lane: Lane;
  laneTitle: string;
  disabled: boolean;
  onAdd: (values: AddExpenseValues) => Promise<AddExpenseResult>;
}) {
  const t = useTranslations("board.add");
  const id = useId();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [bucket, setBucket] = useState<"regular" | "special">("regular");

  if (!open) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setFields({});
          setOpen(true);
        }}
        aria-label={t("openLabel", { lane: laneTitle })}
        className="min-h-11 rounded-xl border border-dashed border-[#A9B3C1] bg-transparent text-sm font-semibold text-muted hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-partner-a disabled:opacity-60"
      >
        {t("open")}
      </button>
    );
  }

  const effectiveBucket = lane === "backlog" ? bucket : lane;
  const error = (field: string) =>
    fields[field] ? t(`fieldErrors.${fields[field]}` as "fieldErrors.required") : null;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    const result = await onAdd({
      category: String(form.get("category") ?? ""),
      subcategory: String(form.get("subcategory") ?? ""),
      amount: String(form.get("amount") ?? ""),
      bucket: effectiveBucket,
      lane,
    });
    setPending(false);
    if (result.ok) {
      setOpen(false);
      setFields({});
    } else {
      setFields(result.fields ?? {});
    }
  }

  const input = (name: "category" | "subcategory" | "amount", label: string, extra?: object) => {
    const message = error(name);
    return (
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-${name}`} className="text-sm font-semibold">
          {label}
        </label>
        <input
          id={`${id}-${name}`}
          name={name}
          autoComplete="off"
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? `${id}-${name}-error` : undefined}
          className={inputClass}
          {...extra}
        />
        {message && (
          <p id={`${id}-${name}-error`} className="text-sm font-medium text-over">
            {message}
          </p>
        )}
      </div>
    );
  };

  return (
    <form
      onSubmit={submit}
      aria-label={t("title")}
      className="flex flex-col gap-3 rounded-xl border border-[#C7D3F5] bg-white p-3"
    >
      <span className="text-sm font-bold">{t("title")}</span>
      {input("category", t("category"), { placeholder: t("categoryPlaceholder"), autoFocus: true })}
      {input("subcategory", t("subcategory"), { placeholder: t("subcategoryPlaceholder") })}
      {lane === "backlog" && (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-bucket`} className="text-sm font-semibold">
            {t("bucket")}
          </label>
          <select
            id={`${id}-bucket`}
            value={bucket}
            onChange={(e) => setBucket(e.target.value as "regular" | "special")}
            className={inputClass}
          >
            <option value="regular">{t("bucketRegular")}</option>
            <option value="special">{t("bucketSpecial")}</option>
          </select>
        </div>
      )}
      {input("amount", effectiveBucket === "regular" ? t("amountMonthly") : t("amountYearly"), {
        inputMode: "decimal",
      })}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className={buttonClass.primary}>
          {pending ? t("saving") : t("save")}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={buttonClass.secondary}>
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}
