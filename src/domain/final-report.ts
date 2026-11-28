/**
 * The approved budget as a list of printable blocks (title, headings, tables), used for the PDF.
 * Pure: every text comes from the `final` translator passed in, every number from the final
 * budget view model, so the PDF shows the same totals as the screen and the CSV.
 */
import { describeEvents, type DecisionFormat, type ReviewEventInput } from "./decisions";
import type { Slot } from "./family";
import { SLOTS, type FinalBudget, type FinalExpense, type PartnerLine } from "./final";
import type { Bucket } from "./import";
import type { MinorUnits } from "./money";
import type { Cover } from "./review";

export type Translate = (key: string, values?: Record<string, string | number>) => string;

export interface FinalFormatters {
  /** "$1,800" (no unit). */
  money: (minor: MinorUnits) => string;
  /** "$1,800/mo" or "$700/yr", by bucket. */
  withUnit: (minor: MinorUnits, bucket: Bucket) => string;
  cover: (cover: Cover) => string;
  expenseName: (e: { category: string; subcategory: string }) => string;
  /** "Daniel 50%: $450/mo · Maria 50%: $450/mo" for a split expense; null otherwise. */
  splitNote: (e: FinalExpense) => string | null;
  decisions: DecisionFormat;
}

/** Text helpers shared by the final page and the PDF, all from the `final` translator. */
export function finalFormatters(
  t: Translate,
  names: Record<Slot, string>,
  money: (minor: MinorUnits) => string,
): FinalFormatters {
  const withUnit = (minor: MinorUnits, bucket: Bucket) =>
    t(bucket === "regular" ? "perMonth" : "perYear", { amount: money(minor) });
  const cover = (c: Cover) => {
    if (c.kind === "single") return names[c.slot];
    if (c.kind === "split") {
      return t("cover.split", { percentA: c.percentA, percentB: 100 - c.percentA });
    }
    return t("cover.none");
  };
  return {
    money,
    withUnit,
    cover,
    expenseName: (e) => t("expenseName", { category: e.category, subcategory: e.subcategory }),
    splitNote: (e) =>
      e.cover.kind === "split"
        ? t("splitNote", {
            nameA: names.A,
            percentA: e.cover.percentA,
            shareA: withUnit(e.shares.A, e.bucket),
            nameB: names.B,
            percentB: 100 - e.cover.percentA,
            shareB: withUnit(e.shares.B, e.bucket),
          })
        : null,
    decisions: { money: withUnit, cover, name: (slot) => names[slot] },
  };
}

export type Align = "left" | "right";

export interface ReportColumn {
  header: string;
  /** Share of the page width. */
  width: number;
  align: Align;
}

export type ReportBlock =
  | { kind: "title"; text: string }
  | { kind: "subtitle"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "text"; text: string }
  | {
      kind: "table";
      columns: ReportColumn[];
      rows: { cells: string[]; bold?: boolean }[];
    };

export interface FinalReportInput {
  year: number;
  familyName: string;
  names: Record<Slot, string>;
  budget: FinalBudget;
  events: readonly ReviewEventInput[];
  t: Translate;
  money: (minor: MinorUnits) => string;
  dateTime: (date: Date) => string;
}

const col = (header: string, width: number, align: Align = "left"): ReportColumn => ({
  header,
  width,
  align,
});

export function buildFinalReport(input: FinalReportInput): ReportBlock[] {
  const { t, names, budget, year } = input;
  const f = finalFormatters(t, names, input.money);
  const { totals } = budget;
  const blocks: ReportBlock[] = [
    { kind: "title", text: t("title", { year }) },
    { kind: "subtitle", text: t("pdf.subtitle", { family: input.familyName }) },
    { kind: "subtitle", text: t("pdf.approvedBy", { nameA: names.A, nameB: names.B }) },
  ];

  // Totals per bucket: committed, roll-over, available, covered, balance.
  blocks.push({ kind: "heading", text: t("totals.title") });
  for (const bucket of ["regular", "special"] as const) {
    const b = totals[bucket];
    const unit = (minor: MinorUnits) => f.withUnit(minor, bucket);
    const who = [...SLOTS, "family"] as const;
    const rollover = (w: Slot | "family") =>
      bucket === "special" ? totals.special[w].rollover : 0;
    const committed = (w: Slot | "family") => b[w].available - rollover(w);
    const rows: { cells: string[]; bold?: boolean }[] = [
      { cells: [t("totals.committed"), ...who.map((w) => unit(committed(w)))] },
    ];
    if (bucket === "special" && totals.rollover.enabled) {
      rows.push({ cells: [t("totals.rollover"), ...who.map((w) => unit(rollover(w)))] });
    }
    rows.push(
      { cells: [t("totals.available"), ...who.map((w) => unit(b[w].available))], bold: true },
      { cells: [t("totals.covered"), ...who.map((w) => unit(b[w].covered))] },
      { cells: [t("totals.balance"), ...who.map((w) => balanceText(t, unit, b[w].balance))] },
    );
    if (b.uncovered > 0) {
      rows.push({ cells: [t("totals.uncovered"), "", "", unit(b.uncovered)] });
    }
    blocks.push({ kind: "text", text: t(`totals.${bucket}Title`) });
    blocks.push({
      kind: "table",
      columns: [
        col("", 0.25),
        col(names.A, 0.25, "right"),
        col(names.B, 0.25, "right"),
        col(t("totals.family"), 0.25, "right"),
      ],
      rows,
    });
  }
  if (!totals.rollover.enabled) {
    blocks.push({ kind: "text", text: t("totals.rolloverOff", { year }) });
  }

  // Monthly view and each partner's special projects.
  for (const slot of SLOTS) {
    const p = budget.partners[slot];
    blocks.push({ kind: "heading", text: t("partner.title", { name: names[slot] }) });
    blocks.push({
      kind: "text",
      text: t("partner.pays", { amount: f.withUnit(p.regularTotal, "regular") }),
    });
    blocks.push(partnerTable(t, f, p.regular, "regular", t("partner.regularTitle")));
    blocks.push(partnerTable(t, f, p.special, "special", t("partner.specialTitle", { year })));
    const roll = totals.rollover[slot];
    if (totals.rollover.enabled) {
      blocks.push({
        kind: "text",
        text: t("partner.rolloverLine", {
          unused: f.money(roll.unusedMonthly),
          annual: f.withUnit(roll.annual, "special"),
        }),
      });
    }
  }

  // Every special project with its owner.
  blocks.push({ kind: "heading", text: t("special.title") });
  blocks.push(
    budget.specialProjects.length === 0
      ? { kind: "text", text: t("special.empty") }
      : {
          kind: "table",
          columns: [
            col(t("special.project"), 0.4),
            col(t("special.owner"), 0.4),
            col(t("special.amount"), 0.2, "right"),
          ],
          rows: budget.specialProjects.map((e) => ({
            cells: [
              f.expenseName(e),
              f.splitNote(e) ?? f.cover(e.cover),
              f.withUnit(e.amount, e.bucket),
            ],
          })),
        },
  );

  const simpleList = (title: string, list: FinalExpense[], note: (e: FinalExpense) => string) => {
    if (list.length === 0) return;
    blocks.push({ kind: "heading", text: title });
    blocks.push({
      kind: "table",
      columns: [
        col(t("list.expense"), 0.4),
        col(t("list.note"), 0.4),
        col(t("list.amount"), 0.2, "right"),
      ],
      rows: list.map((e) => ({
        cells: [f.expenseName(e), note(e), f.withUnit(e.amount, e.bucket)],
      })),
    });
  };
  simpleList(t("uncovered.title"), budget.uncovered, (e) => t(`bucket.${e.bucket}`));
  simpleList(t("removed.title", { year }), budget.removed, (e) =>
    e.removedReason ? t("removed.reason", { reason: e.removedReason }) : t("removed.noReason"),
  );
  simpleList(t("missing.title"), budget.missing, () => t("missing.note"));

  // Decided at the joint review.
  blocks.push({ kind: "heading", text: t("decisions.title") });
  const decisions = describeEvents(input.events, f.decisions);
  blocks.push(
    decisions.length === 0
      ? { kind: "text", text: t("decisions.empty") }
      : {
          kind: "table",
          columns: [
            col(t("decisions.what"), 0.4),
            col(t("decisions.change"), 0.35),
            col(t("decisions.who"), 0.25),
          ],
          rows: decisions.map((d) => ({
            cells: [
              t("decisions.titleWithKind", {
                kind: t(`decisions.kinds.${d.kind}`),
                title: t(`decisions.${d.title.key}`, d.title.values),
              }),
              t(`decisions.${d.detail.key}`, d.detail.values),
              t("decisions.by", {
                name: d.actor ? names[d.actor] : t("decisions.someone"),
                date: input.dateTime(d.at),
              }),
            ],
          })),
        },
  );

  return blocks;
}

function balanceText(t: Translate, unit: (minor: MinorUnits) => string, balance: MinorUnits) {
  return balance < 0
    ? t("totals.short", { amount: unit(-balance) })
    : t("totals.left", { amount: unit(balance) });
}

function partnerTable(
  t: Translate,
  f: FinalFormatters,
  lines: PartnerLine[],
  bucket: Bucket,
  title: string,
): ReportBlock {
  const total = lines.reduce((s, l) => s + l.share, 0);
  return {
    kind: "table",
    columns: [col(title, 0.55), col(t("partner.share"), 0.25), col("", 0.2, "right")],
    rows: [
      ...lines.map((l) => ({
        cells: [
          f.expenseName(l.expense),
          l.splitPercent === null
            ? ""
            : t("partner.splitShare", {
                percent: l.splitPercent,
                amount: f.withUnit(l.expense.amount, bucket),
              }),
          f.withUnit(l.share, bucket),
        ],
      })),
      ...(lines.length === 0 ? [{ cells: [t("partner.empty"), "", ""] }] : []),
      { cells: [t("partner.total"), "", f.withUnit(total, bucket)], bold: true },
    ],
  };
}
