/**
 * CSV export of the approved budget. Pure: the caller passes a translator for `final.export`, the
 * partner names and the family currency. One row per expense, then the summary rows.
 */
import type { Slot } from "./family";
import { coverLabel, type FinalBudget, type FinalExpense, SLOTS } from "./final";
import type { Bucket } from "./import";
import type { MinorUnits } from "./money";
import type { Balance } from "./review";

export type Translate = (key: string, values?: Record<string, string | number>) => string;

const BOM = "﻿";
const NEEDS_QUOTES = /[",\r\n]|^\s|\s$/;
/** Text a spreadsheet would run as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;

/** Quotes a field when it holds a comma, a quote, a line break or edge spaces (RFC 4180). */
export function csvField(value: string): string {
  return NEEDS_QUOTES.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * A free-text field (names, categories, reasons): also defused so a spreadsheet never runs it as
 * a formula. Numbers are written with `decimal` and never go through this.
 */
export function csvText(value: string): string {
  return csvField(FORMULA_START.test(value) ? `'${value}` : value);
}

/** Rows to CSV text: CRLF line endings and a byte-order mark so Excel reads it as UTF-8. */
export function toCsv(rows: readonly (readonly string[])[]): string {
  return BOM + rows.map((row) => row.join(",")).join("\r\n") + "\r\n";
}

/** Stored hundredths as a plain decimal for spreadsheets: 180000 → "1800.00", -6999 → "-69.99". */
export function decimal(minor: MinorUnits): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export interface FinalCsvOptions {
  t: Translate;
  names: Record<Slot, string>;
  currency: string;
}

export function buildFinalCsv(model: FinalBudget, options: FinalCsvOptions): string {
  const { t, names, currency } = options;
  const text = (value: string) => csvText(value);
  const label = (key: string, values?: Record<string, string | number>) => text(t(key, values));
  const unit = (bucket: Bucket) => label(bucket === "regular" ? "unit.month" : "unit.year");
  const bucketName = (bucket: Bucket) => label(`bucket.${bucket}`);
  const partnerName = (slot: Slot | "family") =>
    slot === "family" ? label("family") : text(names[slot]);

  const coveredBy = (e: FinalExpense) => {
    const kind = coverLabel(e.cover);
    if (kind === "A" || kind === "B") return text(names[kind]);
    if (e.cover.kind === "split") {
      return label("cover.split", { percentA: e.cover.percentA, percentB: 100 - e.cover.percentA });
    }
    return label("cover.none");
  };

  const rows: string[][] = [
    [
      label("columns.category"),
      label("columns.subcategory"),
      label("columns.bucket"),
      label("columns.amount", { currency }),
      label("columns.unit"),
      label("columns.coveredBy"),
      label("columns.share", { name: names.A }),
      label("columns.share", { name: names.B }),
      label("columns.state"),
      label("columns.reason"),
    ],
    ...model.expenses.map((e) => [
      text(e.category),
      text(e.subcategory),
      bucketName(e.bucket),
      decimal(e.amount),
      unit(e.bucket),
      coveredBy(e),
      decimal(e.shares.A),
      decimal(e.shares.B),
      label(`state.${e.state}`),
      e.removedReason ? text(e.removedReason) : "",
    ]),
    [],
    [
      label("columns.summary"),
      label("columns.partner"),
      label("columns.bucket"),
      label("columns.available", { currency }),
      label("columns.covered", { currency }),
      label("columns.balance", { currency }),
      label("columns.unit"),
    ],
  ];

  for (const bucket of ["regular", "special"] as const) {
    const totals = model.totals[bucket];
    for (const who of [...SLOTS, "family"] as const) {
      const values: Balance = totals[who];
      rows.push([
        label("totals"),
        partnerName(who),
        bucketName(bucket),
        decimal(values.available),
        decimal(values.covered),
        decimal(values.balance),
        unit(bucket),
      ]);
    }
    rows.push([
      label("uncovered"),
      partnerName("family"),
      bucketName(bucket),
      "",
      decimal(totals.uncovered),
      "",
      unit(bucket),
    ]);
  }

  const { rollover } = model.totals;
  rows.push(
    [],
    [
      label("columns.rollover"),
      label("columns.partner"),
      label("columns.unusedMonthly", { currency }),
      label("columns.rolloverAnnual", { currency }),
      label("columns.rolloverApplied", { currency }),
      label("columns.rolloverStatus"),
    ],
  );
  const family = {
    unusedMonthly: rollover.A.unusedMonthly + rollover.B.unusedMonthly,
    annual: rollover.A.annual + rollover.B.annual,
    applied: rollover.A.applied + rollover.B.applied,
  };
  for (const who of [...SLOTS, "family"] as const) {
    const values = who === "family" ? family : rollover[who];
    rows.push([
      label("rollover"),
      partnerName(who),
      decimal(values.unusedMonthly),
      decimal(values.annual),
      decimal(values.applied),
      label(rollover.enabled ? "rolloverOn" : "rolloverOff"),
    ]);
  }

  return toCsv(rows);
}
