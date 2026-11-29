"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  addReviewExpenseAction,
  assignExpenseAction,
  editExpenseAmountAction,
  removeExpenseAction,
  restoreExpenseAction,
} from "@/app/actions/review";
import { buttonClass, inputClass } from "@/components/ui";
import type { Slot } from "@/domain/family";
import { minorToInput } from "@/domain/money";
import {
  DEFAULT_SPLIT_PERCENT,
  MAX_SPLIT_PERCENT,
  MIN_SPLIT_PERCENT,
  type Cover,
  type ReviewGroup,
} from "@/domain/review";
import type { ReviewRow } from "@/server/review";
import { ActionError, coverColors, useMoney, useReviewAction } from "./client-utils";

interface Shared {
  names: Record<Slot, string>;
  year: number;
  editable: boolean;
  currency: string;
  language: string;
}

const GROUP_STYLE: Record<ReviewGroup, { dot: string; head: string; border: string }> = {
  uncovered: { dot: "bg-uncovered", head: "bg-[#FDF3E7]", border: "border-[#F3C892]" },
  A: { dot: "bg-partner-a", head: "bg-[#F4F7FE]", border: "border-line" },
  B: { dot: "bg-partner-b", head: "bg-[#F2F9F4]", border: "border-line" },
  split: { dot: "bg-split", head: "bg-[#F6F3FE]", border: "border-line" },
  removed: { dot: "bg-[#8B94A3]", head: "bg-canvas", border: "border-line" },
  missing: { dot: "bg-over", head: "bg-[#FDF2F2]", border: "border-[#F1C6C6]" },
};

const smallButton =
  "inline-flex min-h-11 items-center justify-center rounded-lg border px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-partner-a disabled:opacity-60";

export function ExpensesSection(
  props: Shared & {
    groups: { key: ReviewGroup; rows: ReviewRow[]; regular: number; special: number }[];
  },
) {
  const t = useTranslations("review.expenses");
  const { withUnit } = useMoney(props.currency, props.language);
  // Nothing missing from the import: no need for an empty group about it.
  const groups = props.groups.filter((g) => g.key !== "missing" || g.rows.length > 0);

  return (
    <section aria-labelledby="expenses-h" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="expenses-h" className="text-xl font-bold">
          {t("title")}
        </h2>
        {props.editable && <p className="text-sm text-muted">{t("intro")}</p>}
      </div>
      {props.editable && <AddExpenseForm {...props} />}
      {groups.map((group) => {
        const style = GROUP_STYLE[group.key];
        const title = t(`groups.${group.key}`, {
          name: group.key === "A" || group.key === "B" ? props.names[group.key] : "",
          year: props.year,
        });
        return (
          <section
            key={group.key}
            aria-label={title}
            className={`overflow-hidden rounded-2xl border bg-white ${style.border}`}
          >
            <div
              className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3 ${style.head}`}
            >
              <h3 className="flex items-center gap-2.5 font-bold">
                <span aria-hidden="true" className={`size-3 flex-none rounded-full ${style.dot}`} />
                {title}
                <span className="text-sm font-medium text-muted">
                  {t("groupCount", { count: group.rows.length })}
                </span>
              </h3>
              <span className="text-sm text-muted">
                {t("subtotal", {
                  regular: withUnit(group.regular, "regular"),
                  special: withUnit(group.special, "special"),
                })}
              </span>
            </div>
            {group.key === "missing" && (
              <p className="border-t border-[#EDF0F3] px-4 py-3 text-sm text-muted">
                {t("missingHint")}
              </p>
            )}
            {group.rows.length === 0 ? (
              <p className="border-t border-[#EDF0F3] px-4 py-3 text-sm text-muted">
                {t(`empty.${group.key}`, {
                  name: group.key === "A" || group.key === "B" ? props.names[group.key] : "",
                })}
              </p>
            ) : (
              <ul>
                {group.rows.map((row) => (
                  <ExpenseRow key={row.id} row={row} {...props} />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </section>
  );
}

function ExpenseRow({ row, ...props }: Shared & { row: ReviewRow }) {
  const t = useTranslations("review.expenses");
  const tr = useTranslations("review");
  const tc = useTranslations("common");
  const { withUnit } = useMoney(props.currency, props.language);
  const action = useReviewAction();
  const [editor, setEditor] = useState<null | "split" | "amount" | "remove">(null);
  const [percent, setPercent] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [percentError, setPercentError] = useState(false);

  const name = tr("expenseName", { category: row.category, subcategory: row.subcategory });
  const active = row.state === "active";
  const idBase = `expense-${row.id}`;

  function open(next: typeof editor) {
    action.reset();
    setPercentError(false);
    if (next === "split") {
      setPercent(String(row.cover.kind === "split" ? row.cover.percentA : DEFAULT_SPLIT_PERCENT));
    }
    if (next === "amount") setAmount(minorToInput(row.amount));
    if (next === "remove") setReason("");
    setEditor(next);
  }

  const assign = (cover: Cover) =>
    action.run(
      () => assignExpenseAction({ expenseId: row.id, cover }),
      () => setEditor(null),
    );

  function saveSplit() {
    const value = Number(percent);
    if (!Number.isInteger(value) || value < MIN_SPLIT_PERCENT || value > MAX_SPLIT_PERCENT) {
      setPercentError(true);
      return;
    }
    setPercentError(false);
    assign({ kind: "split", percentA: value });
  }

  const coverOptions: { key: "A" | "B" | "split" | "none"; label: string; pressed: boolean }[] = [
    {
      key: "A",
      label: props.names.A,
      pressed: row.cover.kind === "single" && row.cover.slot === "A",
    },
    {
      key: "B",
      label: props.names.B,
      pressed: row.cover.kind === "single" && row.cover.slot === "B",
    },
    { key: "split", label: t("coverSplit"), pressed: row.cover.kind === "split" },
    { key: "none", label: t("coverNone"), pressed: row.cover.kind === "none" },
  ];

  let detail: string | null = null;
  if (row.cover.kind === "split" && active) {
    detail = t("splitNote", {
      nameA: props.names.A,
      percentA: row.cover.percentA,
      shareA: withUnit(row.shares.A, row.bucket),
      nameB: props.names.B,
      percentB: 100 - row.cover.percentA,
      shareB: withUnit(row.shares.B, row.bucket),
    });
  } else if (row.state === "missing_from_import" && row.cover.kind !== "none") {
    detail =
      row.cover.kind === "split"
        ? t("wasSplit")
        : t("wasCovered", { name: props.names[row.cover.slot] });
  } else if (row.state === "removed" && row.removedReason) {
    detail = t("reason", { reason: row.removedReason });
  }

  return (
    <li
      aria-label={name}
      className="flex flex-col gap-3 border-t border-[#EDF0F3] px-4 py-3"
      data-testid={`row-${row.subcategory}`}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-[1_1_14rem] flex-col gap-0.5">
          <span
            className={`flex flex-wrap items-center gap-2 font-semibold break-words ${active ? "" : "text-muted"}`}
          >
            {name}
            {row.source === "manual" && (
              <span className="rounded-full bg-[#FDF3E7] px-2 py-0.5 text-xs font-bold tracking-wide text-[#9A3F07] uppercase">
                {t("new")}
              </span>
            )}
          </span>
          <span className="text-xs text-muted">{t(`bucket.${row.bucket}`)}</span>
          {detail && <span className="text-sm text-muted">{detail}</span>}
        </div>
        <span className={`text-base font-semibold ${active ? "" : "text-muted line-through"}`}>
          {withUnit(row.amount, row.bucket)}
        </span>
      </div>

      {props.editable && (
        <div className="flex flex-wrap gap-2">
          {active && (
            <div
              role="group"
              aria-label={t("whoCovers", { name })}
              className="flex flex-wrap gap-1.5"
            >
              {coverOptions.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  aria-pressed={option.pressed}
                  disabled={action.pending}
                  onClick={() => {
                    if (option.key === "split") open("split");
                    else if (!option.pressed) {
                      assign(
                        option.key === "none"
                          ? { kind: "none" }
                          : { kind: "single", slot: option.key },
                      );
                    }
                  }}
                  className={`${smallButton} ${
                    option.pressed
                      ? coverColors[option.key].on
                      : "border-[#DCE1E8] bg-white text-muted hover:bg-canvas"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            {active && (
              <button
                type="button"
                onClick={() => open("amount")}
                aria-label={t("editAmountLabel", { name })}
                className={`${smallButton} border-[#DCE1E8] bg-white text-ink hover:bg-canvas`}
              >
                {t("editAmount")}
              </button>
            )}
            {row.state !== "removed" && (
              <button
                type="button"
                onClick={() => open("remove")}
                aria-label={t("removeLabel", { name, year: props.year })}
                className={`${smallButton} border-[#F1C6C6] bg-white text-over hover:bg-[#FDF2F2]`}
              >
                {t("remove")}
              </button>
            )}
            {!active && (
              <button
                type="button"
                disabled={action.pending}
                onClick={() => action.run(() => restoreExpenseAction({ expenseId: row.id }))}
                aria-label={t("restoreLabel", { name })}
                className={`${smallButton} border-[#DCE1E8] bg-white text-ink hover:bg-canvas`}
              >
                {t("restore")}
              </button>
            )}
          </div>
        </div>
      )}

      {props.editable && editor === "split" && (
        <form
          className="flex flex-wrap items-end gap-3 rounded-xl bg-[#F6F3FE] p-3"
          onSubmit={(event) => {
            event.preventDefault();
            saveSplit();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${idBase}-split`} className="text-sm font-semibold">
              {t("splitPercentLabel", { name: props.names.A })}
            </label>
            <input
              id={`${idBase}-split`}
              autoFocus
              type="number"
              inputMode="numeric"
              min={MIN_SPLIT_PERCENT}
              max={MAX_SPLIT_PERCENT}
              step={1}
              value={percent}
              onChange={(e) => setPercent(e.target.value)}
              aria-invalid={percentError ? true : undefined}
              aria-describedby={`${idBase}-split-other`}
              className={`${inputClass} w-28`}
            />
          </div>
          <p id={`${idBase}-split-other`} className="pb-2.5 text-sm text-muted">
            {t("splitOther", {
              name: props.names.B,
              percent: Number.isInteger(Number(percent)) ? 100 - Number(percent) : "–",
            })}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={action.pending} className={buttonClass.primary}>
              {t("splitSave")}
            </button>
            <button type="button" onClick={() => setEditor(null)} className={buttonClass.secondary}>
              {t("cancel")}
            </button>
          </div>
          {percentError && (
            <p role="alert" className="basis-full text-sm font-medium text-over">
              {t("splitInvalid")}
            </p>
          )}
        </form>
      )}

      {props.editable && editor === "amount" && (
        <form
          className="flex flex-wrap items-end gap-3 rounded-xl bg-canvas p-3"
          onSubmit={(event) => {
            event.preventDefault();
            action.run(
              () => editExpenseAmountAction({ expenseId: row.id, amount }),
              () => setEditor(null),
            );
          }}
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${idBase}-amount`} className="text-sm font-semibold">
              {t("amountLabel", { name })}
            </label>
            <div className="flex items-center gap-2">
              <input
                id={`${idBase}-amount`}
                autoFocus
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                aria-invalid={action.fields.amount ? true : undefined}
                aria-describedby={action.fields.amount ? `${idBase}-amount-error` : undefined}
                className={`${inputClass} w-36`}
              />
              <span className="text-sm text-muted">
                {tc(row.bucket === "regular" ? "perMonth" : "perYear")}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={action.pending} className={buttonClass.primary}>
              {t("save")}
            </button>
            <button type="button" onClick={() => setEditor(null)} className={buttonClass.secondary}>
              {t("cancel")}
            </button>
          </div>
          {action.fields.amount && (
            <p
              id={`${idBase}-amount-error`}
              role="alert"
              className="basis-full text-sm font-medium text-over"
            >
              {t(`fieldErrors.${action.fields.amount}` as "fieldErrors.required")}
            </p>
          )}
        </form>
      )}

      {props.editable && editor === "remove" && (
        <form
          className="flex flex-wrap items-end gap-3 rounded-xl bg-[#FDF2F2] p-3"
          onSubmit={(event) => {
            event.preventDefault();
            action.run(
              () => removeExpenseAction({ expenseId: row.id, reason }),
              () => setEditor(null),
            );
          }}
        >
          <div className="flex min-w-48 flex-1 flex-col gap-1.5">
            <label htmlFor={`${idBase}-reason`} className="text-sm font-semibold">
              {t("removeReason")}
            </label>
            <input
              id={`${idBase}-reason`}
              autoFocus
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={inputClass}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={action.pending}
              className={`${buttonClass.primary} bg-over hover:bg-[#991B1B]`}
            >
              {t("removeConfirm", { year: props.year })}
            </button>
            <button type="button" onClick={() => setEditor(null)} className={buttonClass.secondary}>
              {t("cancel")}
            </button>
          </div>
        </form>
      )}
      <ActionError state={action.state} />
    </li>
  );
}

function AddExpenseForm(props: Shared) {
  const t = useTranslations("review.add");
  const tx = useTranslations("review.expenses");
  const action = useReviewAction();
  const empty = { category: "", subcategory: "", bucket: "regular", amount: "", cover: "none" };
  const [values, setValues] = useState(empty);
  const [added, setAdded] = useState(false);

  const coverFor = (value: string): Cover =>
    value === "A" || value === "B"
      ? { kind: "single", slot: value }
      : value === "split"
        ? { kind: "split", percentA: DEFAULT_SPLIT_PERCENT }
        : { kind: "none" };

  const set = (field: keyof typeof empty) => (event: { target: { value: string } }) => {
    setAdded(false);
    setValues((v) => ({ ...v, [field]: event.target.value }));
  };
  const error = (field: string) =>
    action.fields[field]
      ? tx(`fieldErrors.${action.fields[field]}` as "fieldErrors.required")
      : null;

  const textField = (field: "category" | "subcategory" | "amount", label: string, extra = {}) => {
    const message = error(field);
    return (
      <div className="flex min-w-36 flex-1 flex-col gap-1.5">
        <label htmlFor={`add-${field}`} className="text-sm font-semibold">
          {label}
        </label>
        <input
          id={`add-${field}`}
          autoComplete="off"
          value={values[field]}
          onChange={set(field)}
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? `add-${field}-error` : undefined}
          className={inputClass}
          {...extra}
        />
        {message && (
          <p id={`add-${field}-error`} className="text-sm font-medium text-over">
            {message}
          </p>
        )}
      </div>
    );
  };

  return (
    <form
      aria-labelledby="add-h"
      className="flex flex-col gap-3 rounded-2xl border border-line bg-white p-4"
      onSubmit={(event) => {
        event.preventDefault();
        setAdded(false);
        action.run(
          () =>
            addReviewExpenseAction({
              category: values.category,
              subcategory: values.subcategory,
              bucket: values.bucket,
              amount: values.amount,
              cover: coverFor(values.cover),
            }),
          () => {
            setValues(empty);
            setAdded(true);
          },
        );
      }}
    >
      <h3 id="add-h" className="font-bold">
        {t("title")}
      </h3>
      <div className="flex flex-wrap items-start gap-3">
        {textField("category", t("category"), {
          placeholder: t("categoryPlaceholder"),
          maxLength: 80,
        })}
        {textField("subcategory", t("subcategory"), {
          placeholder: t("subcategoryPlaceholder"),
          maxLength: 80,
        })}
        <div className="flex min-w-44 flex-1 flex-col gap-1.5">
          <label htmlFor="add-bucket" className="text-sm font-semibold">
            {t("bucket")}
          </label>
          <select
            id="add-bucket"
            value={values.bucket}
            onChange={set("bucket")}
            className={inputClass}
          >
            <option value="regular">{t("bucketRegular")}</option>
            <option value="special">{t("bucketSpecial")}</option>
          </select>
        </div>
        {textField("amount", t("amount"), { inputMode: "decimal" })}
        <div className="flex min-w-40 flex-1 flex-col gap-1.5">
          <label htmlFor="add-cover" className="text-sm font-semibold">
            {t("cover")}
          </label>
          <select
            id="add-cover"
            value={values.cover}
            onChange={set("cover")}
            className={inputClass}
          >
            <option value="none">{t("coverNone")}</option>
            <option value="A">{props.names.A}</option>
            <option value="B">{props.names.B}</option>
            <option value="split">{t("coverSplit")}</option>
          </select>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={action.pending} className={buttonClass.primary}>
          {t("submit")}
        </button>
        <p role="status" className="text-sm font-medium text-partner-b">
          {added ? t("added") : ""}
        </p>
        <ActionError state={action.state} />
      </div>
    </form>
  );
}
