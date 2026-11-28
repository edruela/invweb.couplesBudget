"use client";

import Link from "next/link";
import { useId, useRef, useState, useTransition } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { confirmImportAction, previewImportAction } from "@/app/actions/imports";
import { buttonClass, Card } from "@/components/ui";
import { decodeUtf8, type RowProblem, type SkippedRow } from "@/domain/import";
import { formatMoney } from "@/domain/money";
import type { ImportPreview, ImportResult, PreviewRow } from "@/server/imports";

type Stage =
  | { name: "empty"; error?: string }
  | { name: "preview"; file: { fileName: string; text: string }; preview: ImportPreview }
  | { name: "done"; result: ImportResult };

const COLUMNS = ["category", "subcategory", "bucket", "amount", "previous_amount"] as const;
const BUCKET_CHIP = {
  regular: "bg-[#E8EEFC] text-partner-a",
  special: "bg-[#F6F3FE] text-[#5B21B6]",
};

export function ImportFlow(props: {
  currency: string;
  currencyName: string;
  language: string;
  maxBytes: number;
}) {
  const t = useTranslations("import");
  const te = useTranslations("errors");
  const [stage, setStage] = useState<Stage>({ name: "empty" });
  const [pending, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();

  const money = (minor: number) =>
    formatMoney(minor, { currency: props.currency, language: props.language, compact: true });

  async function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > props.maxBytes) {
      setStage({
        name: "empty",
        error: t("tooLarge", { size: Math.round(props.maxBytes / 1024) }),
      });
      return;
    }
    let text: string | null;
    try {
      text = decodeUtf8(new Uint8Array(await file.arrayBuffer()));
    } catch {
      setStage({ name: "empty", error: t("readError") });
      return;
    }
    if (text === null) {
      setStage({ name: "empty", error: t("fileProblems.unsupported_encoding") });
      return;
    }
    const csvText = text;
    startTransition(async () => {
      const input = { fileName: file.name, text: csvText };
      const result = await previewImportAction(input);
      setStage(
        result.ok
          ? { name: "preview", file: input, preview: result.data }
          : { name: "empty", error: te(result.error) },
      );
    });
  }

  function confirm(file: { fileName: string; text: string }) {
    startTransition(async () => {
      const result = await confirmImportAction(file);
      if (result.ok) setStage({ name: "done", result: result.data });
      else setStage({ name: "empty", error: te(result.error) });
    });
  }

  const chooseFile = () => inputRef.current?.click();
  const fileInput = (
    <input
      ref={inputRef}
      id={inputId}
      type="file"
      accept=".csv,text/csv"
      onChange={onFile}
      className="sr-only"
      aria-label={t("chooseFile")}
      tabIndex={-1}
    />
  );

  if (stage.name === "done") {
    const { result } = stage;
    return (
      <Card className="flex flex-col gap-3" role="status">
        <h2 className="text-xl font-bold">{t("doneTitle", { count: result.imported })}</h2>
        <p className="text-muted">
          {t("doneBody", {
            regular: money(result.regularMonthly),
            special: money(result.specialAnnual),
          })}
        </p>
        <p className="text-sm text-muted">
          {t("doneChanges", {
            added: result.added,
            updated: result.updated,
            missing: result.missing,
            skipped: result.skipped,
          })}
        </p>
        <div className="mt-2 flex flex-wrap gap-3">
          <Link href="/board" className={buttonClass.primary}>
            {t("toBoard")}
          </Link>
          <Link href="/dashboard" className={buttonClass.secondary}>
            {t("toDashboard")}
          </Link>
          <button
            type="button"
            onClick={() => setStage({ name: "empty" })}
            className={buttonClass.secondary}
          >
            {t("uploadCorrected")}
          </button>
        </div>
      </Card>
    );
  }

  if (stage.name === "preview") {
    return (
      <Preview
        stage={stage}
        money={money}
        currencyName={props.currencyName}
        pending={pending}
        onConfirm={() => confirm(stage.file)}
        onChooseAnother={chooseFile}
        fileInput={fileInput}
      />
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card className="flex flex-col items-start gap-3">
        <h2 className="text-lg font-bold">{t("uploadTitle")}</h2>
        <p className="text-muted">{t("uploadBody")}</p>
        {fileInput}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={chooseFile}
            disabled={pending}
            className={buttonClass.primary}
          >
            {pending ? t("reading") : t("chooseFile")}
          </button>
          <a href="/import-template" download className={buttonClass.link}>
            {t("downloadTemplate")}
          </a>
        </div>
        {stage.error && (
          <p role="alert" className="font-medium text-over">
            {stage.error}
          </p>
        )}
      </Card>
      <FormatHelp />
    </div>
  );
}

function FormatHelp() {
  const t = useTranslations("import");
  return (
    <Card aria-labelledby="format-h">
      <h2 id="format-h" className="text-lg font-bold">
        {t("formatTitle")}
      </h2>
      <dl className="mt-3 flex flex-col divide-y divide-line">
        {COLUMNS.map((column) => (
          <div key={column} className="flex flex-col gap-0.5 py-2.5">
            <dt className="flex items-baseline gap-2">
              <code className="font-mono text-sm font-semibold">{column}</code>
              <span
                className={`text-xs ${column === "previous_amount" ? "text-muted" : "font-semibold"}`}
              >
                {column === "previous_amount" ? t("optional") : t("required")}
              </span>
            </dt>
            <dd className="text-sm text-muted">{t(`columns.${column}`)}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-sm text-muted">{t("formatNotes")}</p>
      <p className="mt-3 text-sm text-muted">
        {t("exampleRow")}{" "}
        <code className="rounded bg-canvas px-1.5 py-0.5 font-mono text-ink">
          {t("exampleRowValue")}
        </code>
      </p>
    </Card>
  );
}

function Preview({
  stage,
  money,
  currencyName,
  pending,
  onConfirm,
  onChooseAnother,
  fileInput,
}: {
  stage: Extract<Stage, { name: "preview" }>;
  money: (minor: number) => string;
  currencyName: string;
  pending: boolean;
  onConfirm: () => void;
  onChooseAnother: () => void;
  fileInput: React.ReactNode;
}) {
  const t = useTranslations("import");
  const tc = useTranslations("common");
  const format = useFormatter();
  const { preview } = stage;

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="font-semibold break-all">{preview.fileName}</p>
      {fileInput}
      <button
        type="button"
        onClick={onChooseAnother}
        disabled={pending}
        className={buttonClass.secondary}
      >
        {t("chooseAnother")}
      </button>
    </div>
  );

  if (preview.fileProblems.length > 0) {
    return (
      <Card className="flex flex-col gap-3">
        {header}
        {preview.fileProblems.map((problem) => (
          <p key={problem.code} role="alert" className="font-medium text-over">
            {problem.code === "missing_columns"
              ? t("fileProblems.missing_columns", {
                  columns: format.list(problem.columns, { type: "conjunction" }),
                })
              : t(`fileProblems.${problem.code}`)}
          </p>
        ))}
      </Card>
    );
  }

  const tiles = [
    { label: t("tiles.ready"), value: String(preview.ready), tone: "text-ink" },
    {
      label: t("tiles.regular"),
      value: `${money(preview.regularMonthly)}${tc("perMonth")}`,
      tone: "text-partner-a",
    },
    {
      label: t("tiles.special"),
      value: `${money(preview.specialAnnual)}${tc("perYear")}`,
      tone: "text-[#5B21B6]",
    },
    {
      label: t("tiles.needsFixing"),
      value: String(preview.skipped.length),
      tone: preview.skipped.length ? "text-over" : "text-partner-b",
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <Card className="flex flex-col gap-4">
        {header}
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {tiles.map((tile) => (
            <div
              key={tile.label}
              className="flex flex-col gap-1 rounded-xl border border-line p-3.5"
            >
              <dt className="text-sm text-muted">{tile.label}</dt>
              <dd className={`text-xl font-bold ${tile.tone}`}>{tile.value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      {preview.skipped.length > 0 && <SkippedList skipped={preview.skipped} />}

      {!preview.merge.isFirstImport && (
        <Card aria-labelledby="merge-h" className="flex flex-col gap-2">
          <h2 id="merge-h" className="text-lg font-bold">
            {t("mergeTitle")}
          </h2>
          <p>
            {t("mergeSummary", {
              added: preview.merge.added,
              updated: preview.merge.updated,
              unchanged: preview.merge.unchanged,
            })}
          </p>
          <p className="text-sm text-muted">{t("mergeKeep")}</p>
          {preview.merge.missing.length > 0 && (
            <div className="mt-2 rounded-xl border border-[#F3C892] bg-[#FDF3E7] p-4">
              <h3 className="font-semibold text-[#9A3F07]">
                {t("missingTitle", { count: preview.merge.missing.length })}
              </h3>
              <ul className="mt-1 list-disc pl-5 text-sm">
                {preview.merge.missing.map((m) => (
                  <li key={`${m.category}|${m.subcategory}`}>
                    {m.category} › {m.subcategory}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-sm text-[#9A3F07]">{t("missingBody")}</p>
            </div>
          )}
        </Card>
      )}

      {preview.groups.length > 0 && (
        // Scrolls sideways on narrow screens, so keyboard users must be able to focus it.
        <Card
          tabIndex={0}
          aria-label={t("table.caption")}
          className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-partner-a"
        >
          <table className="w-full min-w-[640px] border-collapse text-left text-sm">
            <caption className="sr-only">{t("table.caption")}</caption>
            <thead>
              <tr className="border-b border-line text-muted">
                <th scope="col" className="px-4 py-3 font-semibold">
                  {t("table.name")}
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  {t("table.bucket")}
                </th>
                <th scope="col" className="px-4 py-3 text-right font-semibold">
                  {t("table.amount")}
                </th>
                <th scope="col" className="px-4 py-3 text-right font-semibold">
                  {t("table.previous")}
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  {t("table.trend")}
                </th>
                {!preview.merge.isFirstImport && (
                  <th scope="col" className="px-4 py-3 font-semibold">
                    {t("table.change")}
                  </th>
                )}
              </tr>
            </thead>
            {preview.groups.map((group) => (
              <tbody key={group.category}>
                <tr className="bg-canvas">
                  <th
                    scope="rowgroup"
                    colSpan={preview.merge.isFirstImport ? 5 : 6}
                    className="px-4 py-2 text-left"
                  >
                    <span className="font-semibold">{group.category}</span>{" "}
                    <span className="font-normal text-muted">
                      {t("groupCount", { count: group.rows.length })}
                    </span>
                    <span className="float-right font-normal text-muted">
                      {[
                        group.regularMonthly
                          ? `${money(group.regularMonthly)}${tc("perMonth")}`
                          : null,
                        group.specialAnnual
                          ? `${money(group.specialAnnual)}${tc("perYear")}`
                          : null,
                      ]
                        .filter(Boolean)
                        .map((part) => (
                          <span key={part} className="ml-3">
                            {part}
                          </span>
                        ))}
                    </span>
                  </th>
                </tr>
                {group.rows.map((row) => (
                  <PreviewTableRow
                    key={row.line}
                    category={group.category}
                    row={row}
                    money={money}
                    showChange={!preview.merge.isFirstImport}
                  />
                ))}
              </tbody>
            ))}
          </table>
        </Card>
      )}

      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">{t("currencyNote", { currency: currencyName })}</p>
        {preview.ready === 0 ? (
          <p role="alert" className="font-medium text-over">
            {t("nothingToImport")}
          </p>
        ) : (
          <button
            type="button"
            onClick={onConfirm}
            disabled={pending}
            className={`${buttonClass.primary} self-start`}
          >
            {pending ? t("confirming") : t("confirm", { count: preview.ready })}
          </button>
        )}
      </div>
    </div>
  );
}

function PreviewTableRow({
  category,
  row,
  money,
  showChange,
}: {
  category: string;
  row: PreviewRow;
  money: (minor: number) => string;
  showChange: boolean;
}) {
  const t = useTranslations("import");
  const tc = useTranslations("common");
  const unit = row.bucket === "regular" ? tc("perMonth") : tc("perYear");

  let trend: React.ReactNode = <span className="text-muted">{t("trendNone")}</span>;
  if (row.trend !== null) {
    if (row.trend > 0) {
      trend = (
        <span
          className="font-medium text-uncovered"
          title={t("trendUpLabel", { percent: row.trend })}
        >
          <span aria-hidden="true">{t("trendUp", { percent: row.trend })}</span>
          <span className="sr-only">{t("trendUpLabel", { percent: row.trend })}</span>
        </span>
      );
    } else if (row.trend < 0) {
      const percent = Math.abs(row.trend);
      trend = (
        <span className="font-medium text-partner-b" title={t("trendDownLabel", { percent })}>
          <span aria-hidden="true">{t("trendDown", { percent })}</span>
          <span className="sr-only">{t("trendDownLabel", { percent })}</span>
        </span>
      );
    } else trend = <span className="text-muted">{t("trendSame")}</span>;
  }

  return (
    <tr className="border-t border-line">
      <th scope="row" className="px-4 py-2.5 text-left font-normal">
        <span className="text-muted">{category} › </span>
        <span className="font-medium">{row.subcategory}</span>
      </th>
      <td className="px-4 py-2.5">
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${BUCKET_CHIP[row.bucket]}`}
        >
          {t(`bucket.${row.bucket}`)}
        </span>
      </td>
      <td className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">
        {money(row.amount)}
        <span className="font-normal text-muted">{unit}</span>
      </td>
      <td className="px-4 py-2.5 text-right whitespace-nowrap text-muted">
        {row.previousAmount !== null ? `${money(row.previousAmount)}${unit}` : ""}
      </td>
      <td className="px-4 py-2.5 whitespace-nowrap">{trend}</td>
      {showChange && <td className="px-4 py-2.5">{t(`change.${row.change}`)}</td>}
    </tr>
  );
}

function SkippedList({ skipped }: { skipped: SkippedRow[] }) {
  const t = useTranslations("import");
  const problemText = (p: RowProblem) => {
    switch (p.code) {
      case "missing_value":
        return t("problems.missing_value", { column: p.column });
      case "unknown_bucket":
        return t("problems.unknown_bucket", { value: p.value });
      case "amount_not_above_zero":
        return t("problems.amount_not_above_zero", { value: p.value });
      case "previous_amount_not_a_number":
        return t("problems.previous_amount_not_a_number", { value: p.value });
      case "duplicate":
        return t("problems.duplicate", { line: p.firstLine });
      case "matches_manual_expense":
        return t("problems.matches_manual_expense");
    }
  };

  return (
    <Card aria-labelledby="skipped-h" className="border-[#F1C6C6]">
      <h2 id="skipped-h" className="text-lg font-bold text-over">
        {t("skippedTitle", { count: skipped.length })}
      </h2>
      <ul className="mt-3 flex flex-col gap-2">
        {skipped.map((row) => (
          <li key={row.line} className="rounded-lg bg-[#FDF2F2] px-3 py-2 text-sm">
            <span className="font-semibold">
              {t("skippedLine", {
                line: row.line,
                label: `${row.raw.category || t("unknownName")} › ${row.raw.subcategory || t("unknownName")}`,
              })}
            </span>
            <ul className="mt-0.5 list-disc pl-5">
              {row.problems.map((p, i) => (
                <li key={i}>{problemText(p)}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm text-muted">{t("skippedHint")}</p>
    </Card>
  );
}
