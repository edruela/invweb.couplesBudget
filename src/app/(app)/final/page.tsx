import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { StepNav } from "@/components/StepNav";
import { Avatar, buttonClass, Card } from "@/components/ui";
import { describeEvents, formatDecisionDate } from "@/domain/decisions";
import type { Slot } from "@/domain/family";
import { SLOTS, type FinalExpense, type PartnerLine } from "@/domain/final";
import { finalFormatters, type FinalFormatters } from "@/domain/final-report";
import type { Bucket } from "@/domain/import";
import { formatMoney } from "@/domain/money";
import { getFinalPage, type FinalData } from "@/server/final";
import { requireUnlockedActor } from "@/server/session";
import { ReopenControl } from "./ReopenControl";

type T = Awaited<ReturnType<typeof getTranslations<"final">>>;

const dot = { A: "bg-partner-a", B: "bg-partner-b", family: "bg-ink" } as const;
const text = { A: "text-partner-a", B: "text-partner-b" } as const;

export default async function FinalPage() {
  const actor = await requireUnlockedActor("/final");
  const page = await getFinalPage(actor);
  const t = await getTranslations("final");

  if (!page.open) {
    const inReview = page.status === "review";
    return (
      <>
        <StepNav current={4} />
        <Card className="flex flex-col items-start gap-3">
          <h1 className="text-2xl font-bold">{t("closedTitle")}</h1>
          <p className="text-muted">{inReview ? t("closedBodyReview") : t("closedBody")}</p>
          <Link href={inReview ? "/review" : "/dashboard"} className={buttonClass.primary}>
            {inReview ? t("toReview") : t("toDashboard")}
          </Link>
        </Card>
      </>
    );
  }

  const names = { A: page.partners.A.name, B: page.partners.B.name };
  const translate = (key: string, values?: Record<string, string | number>) =>
    t(key as never, values as never);
  const f = finalFormatters(translate, names, (minor) =>
    formatMoney(minor, { currency: page.currency, language: page.language, compact: true }),
  );

  return (
    <>
      <StepNav current={4} />
      <div className="flex flex-col gap-3">
        <div>
          <p className="text-sm font-semibold text-muted">{t("kicker")}</p>
          <h1 className="mt-1 text-2xl font-bold sm:text-3xl">{t("title", { year: page.year })}</h1>
          <p className="mt-2 max-w-prose text-muted">{t("intro")}</p>
        </div>
        <ul aria-label={t("statusLabel")} className="flex flex-wrap gap-2 text-sm font-semibold">
          {SLOTS.map((slot) => (
            <li
              key={slot}
              data-testid={`approved-${slot}`}
              className="flex items-center gap-2 rounded-full border border-line bg-white px-3 py-1.5"
            >
              <span aria-hidden="true" className={`size-2.5 rounded-full ${dot[slot]}`} />
              {t("approvedBy", { name: names[slot] })}
              <span aria-hidden="true">✓</span>
            </li>
          ))}
          <li className="flex items-center gap-2 rounded-full bg-ink px-3 py-1.5 text-white">
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <path
                d="M3.5 5V3.75a2.5 2.5 0 0 1 5 0V5M2.5 5h7v5.5h-7z"
                stroke="currentColor"
                strokeWidth="1.4"
                fill="none"
              />
            </svg>
            {t("locked")}
          </li>
        </ul>
      </div>

      <section
        aria-label={t("actions.label")}
        className="flex flex-wrap items-start gap-2 print:hidden"
      >
        <a href="/api/final/export.pdf" download className={buttonClass.primary}>
          {t("actions.exportPdf")}
        </a>
        <a href="/api/final/export.csv" download className={buttonClass.secondary}>
          {t("actions.exportCsv")}
        </a>
        <ReopenControl year={page.year} />
      </section>

      <Tiles page={page} t={t} f={f} />
      <Totals page={page} t={t} f={f} names={names} />

      <section aria-labelledby="monthly-h" className="flex flex-col gap-3">
        <h2 id="monthly-h" className="text-lg font-bold">
          {t("partner.sectionTitle")}
        </h2>
        <div className="grid gap-4 lg:grid-cols-2">
          {SLOTS.map((slot) => (
            <PartnerCard key={slot} slot={slot} page={page} t={t} f={f} name={names[slot]} />
          ))}
        </div>
      </section>

      <SpecialProjects page={page} t={t} f={f} />
      <ExpenseList
        id="uncovered"
        title={t("uncovered.title")}
        intro={t("uncovered.intro")}
        list={page.budget.uncovered}
        f={f}
        note={(e) => t(`bucket.${e.bucket}`)}
        tone="uncovered"
      />
      <ExpenseList
        id="removed"
        title={t("removed.title", { year: page.year })}
        intro={t("removed.intro")}
        list={page.budget.removed}
        f={f}
        note={(e) =>
          e.removedReason ? t("removed.reason", { reason: e.removedReason }) : t("removed.noReason")
        }
      />
      <ExpenseList
        id="missing"
        title={t("missing.title")}
        intro={t("missing.intro")}
        list={page.budget.missing}
        f={f}
        note={() => t("missing.note")}
      />
      <Decisions page={page} t={t} f={f} names={names} />
    </>
  );
}

interface SectionProps {
  page: FinalData;
  t: T;
  f: FinalFormatters;
}

function Tiles({ page, t, f }: SectionProps) {
  const { totals } = page.budget;
  const unusedMonthly = totals.rollover.A.unusedMonthly + totals.rollover.B.unusedMonthly;
  const special = totals.special.family;
  const tiles: { key: string; label: string; value: string; note: string; over?: boolean }[] = [
    {
      key: "regular",
      label: t("tiles.regular"),
      value: f.withUnit(totals.regular.family.covered, "regular"),
      note: t("tiles.regularNote", {
        amount: f.withUnit(totals.regular.family.available, "regular"),
      }),
    },
    {
      key: "rollover",
      label: t("tiles.rollover"),
      value: f.withUnit(special.rollover, "special"),
      note: totals.rollover.enabled
        ? t("tiles.rolloverNote", { amount: f.money(unusedMonthly) })
        : t("tiles.rolloverOffNote"),
    },
    {
      key: "special",
      label: t("tiles.special"),
      value: f.withUnit(special.covered, "special"),
      note: t("tiles.specialNote", { amount: f.withUnit(special.available, "special") }),
    },
    special.balance >= 0
      ? {
          key: "unallocated",
          label: t("tiles.unallocated", { year: page.year }),
          value: f.withUnit(special.balance, "special"),
          note: t("tiles.unallocatedNote"),
        }
      : {
          key: "unallocated",
          label: t("tiles.overallocated", { year: page.year }),
          value: f.withUnit(-special.balance, "special"),
          note: t("tiles.overallocatedNote"),
          over: true,
        },
  ];
  return (
    <section aria-label={t("tiles.label")}>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((tile) => (
          <div
            key={tile.key}
            data-testid={`tile-${tile.key}`}
            className="flex flex-col gap-1 rounded-2xl border border-line bg-white p-4"
          >
            <dt className="text-sm font-semibold text-muted">{tile.label}</dt>
            <dd className={`text-2xl font-bold ${tile.over ? "text-over" : ""}`}>{tile.value}</dd>
            <dd className="text-sm text-muted">{tile.note}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Totals({ page, t, f, names }: SectionProps & { names: Record<Slot, string> }) {
  const { totals } = page.budget;
  const who = [...SLOTS, "family"] as const;
  return (
    <section aria-labelledby="totals-h" className="flex flex-col gap-3">
      <h2 id="totals-h" className="text-lg font-bold">
        {t("totals.title")}
      </h2>
      <div className="grid gap-4 lg:grid-cols-2">
        {(["regular", "special"] as const).map((bucket) => {
          const b = totals[bucket];
          const title = t(`totals.${bucket}Title`);
          const unit = (minor: number) => f.withUnit(minor, bucket);
          const rollover = (w: Slot | "family") =>
            bucket === "special" ? totals.special[w].rollover : 0;
          const lines: {
            key: string;
            label: string;
            cell: (w: Slot | "family") => ReactNode;
            bold?: boolean;
          }[] = [
            {
              key: "committed",
              label: t("totals.committed"),
              cell: (w) => unit(b[w].available - rollover(w)),
            },
            ...(bucket === "special" && totals.rollover.enabled
              ? [
                  {
                    key: "rollover",
                    label: t("totals.rollover"),
                    cell: (w: Slot | "family") => unit(rollover(w)),
                  },
                ]
              : []),
            {
              key: "available",
              label: t("totals.available"),
              cell: (w) => unit(b[w].available),
              bold: true,
            },
            { key: "covered", label: t("totals.covered"), cell: (w) => unit(b[w].covered) },
            {
              key: "balance",
              label: t("totals.balance"),
              cell: (w) =>
                b[w].balance < 0 ? (
                  <span className="text-over">
                    {t("totals.short", { amount: unit(-b[w].balance) })}
                  </span>
                ) : (
                  <span className="text-partner-b">
                    {t("totals.left", { amount: unit(b[w].balance) })}
                  </span>
                ),
            },
          ];
          return (
            <div
              key={bucket}
              className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-white p-4 sm:p-5"
            >
              <h3 className="font-bold">{title}</h3>
              <div className="relative overflow-x-auto">
                <table
                  className="w-full table-fixed border-collapse text-xs [overflow-wrap:anywhere] sm:text-sm"
                  aria-label={t("totals.tableLabel", { bucket: title })}
                >
                  <thead>
                    <tr className="text-xs font-semibold text-muted">
                      <th scope="col" className="w-[22%] py-2 pr-1 text-left">
                        <span className="sr-only">{t("totals.line")}</span>
                      </th>
                      {who.map((w) => (
                        <th key={w} scope="col" className="px-1 py-2 text-right">
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              aria-hidden="true"
                              className={`size-2.5 flex-none rounded-full ${dot[w]}`}
                            />
                            {w === "family" ? t("totals.family") : names[w]}
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line) => (
                      <tr
                        key={line.key}
                        className={`border-t border-[#EDF0F3] align-top ${line.bold ? "font-bold" : ""}`}
                      >
                        <th scope="row" className="py-2.5 pr-1 text-left font-[inherit]">
                          {line.label}
                        </th>
                        {who.map((w) => (
                          <td
                            key={w}
                            data-testid={`totals-${bucket}-${line.key}-${w}`}
                            className="px-1 py-2.5 text-right"
                          >
                            {line.cell(w)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {b.uncovered > 0 && (
                <p
                  data-testid={`totals-${bucket}-uncovered`}
                  className="flex flex-wrap justify-between gap-2 rounded-lg bg-[#FDF3E7] px-3 py-2.5 text-sm font-semibold text-[#9A3F07]"
                >
                  <span>{t("totals.uncovered")}</span>
                  <span>{unit(b.uncovered)}</span>
                </p>
              )}
            </div>
          );
        })}
      </div>
      {!totals.rollover.enabled && (
        <p className="text-sm text-muted">{t("totals.rolloverOff", { year: page.year })}</p>
      )}
    </section>
  );
}

function PartnerCard({ slot, page, t, f, name }: SectionProps & { slot: Slot; name: string }) {
  const p = page.budget.partners[slot];
  const { totals } = page.budget;
  const roll = totals.rollover[slot];
  return (
    <section
      aria-labelledby={`partner-${slot}-h`}
      data-testid={`partner-${slot}`}
      className="flex min-w-0 flex-col gap-4 rounded-2xl border border-line bg-white p-4 sm:p-5"
    >
      <div className="flex items-center gap-3">
        <Avatar name={name} slot={slot} />
        <div className="flex min-w-0 flex-col">
          <h3 id={`partner-${slot}-h`} className={`text-lg font-bold ${text[slot]}`}>
            {name}
          </h3>
          <p data-testid={`pays-${slot}`} className="text-sm font-semibold">
            {t("partner.pays", { amount: f.withUnit(p.regularTotal, "regular") })}
          </p>
        </div>
      </div>
      <PartnerList
        title={t("partner.regularTitle")}
        summary={t("partner.summary", {
          covered: f.withUnit(totals.regular[slot].covered, "regular"),
          available: f.withUnit(totals.regular[slot].available, "regular"),
        })}
        lines={p.regular}
        bucket="regular"
        total={p.regularTotal}
        t={t}
        f={f}
        testId={`regular-${slot}`}
      />
      <PartnerList
        title={t("partner.specialTitle", { year: page.year })}
        summary={t("partner.summary", {
          covered: f.withUnit(totals.special[slot].covered, "special"),
          available: f.withUnit(totals.special[slot].available, "special"),
        })}
        lines={p.special}
        bucket="special"
        total={p.specialTotal}
        t={t}
        f={f}
        testId={`special-${slot}`}
      />
      {totals.rollover.enabled && (
        <p
          data-testid={`rollover-${slot}`}
          className="flex flex-wrap justify-between gap-2 rounded-lg bg-[#E7F4EC] px-3 py-2.5 text-sm font-semibold text-[#14532D]"
        >
          <span>{t("partner.rolloverLabel")}</span>
          <span>
            {t("partner.rolloverValue", {
              unused: f.money(roll.unusedMonthly),
              annual: f.withUnit(roll.annual, "special"),
            })}
          </span>
        </p>
      )}
    </section>
  );
}

function PartnerList(props: {
  title: string;
  summary: string;
  lines: PartnerLine[];
  bucket: Bucket;
  total: number;
  t: T;
  f: FinalFormatters;
  testId: string;
}) {
  const { t, f } = props;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-sm font-semibold tracking-[0.04em] text-muted uppercase">
          {props.title}
        </h4>
        <span className="text-sm text-muted">{props.summary}</span>
      </div>
      {props.lines.length === 0 ? (
        <p className="text-sm text-muted">{t("partner.empty")}</p>
      ) : (
        <ul className="flex flex-col" data-testid={props.testId}>
          {props.lines.map((line) => (
            <li
              key={line.expense.id}
              className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-[#EDF0F3] py-2 text-sm first:border-t-0"
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {f.expenseName(line.expense)}
                {line.splitPercent !== null && (
                  <span className="block text-xs text-muted">
                    {t("partner.splitShare", {
                      percent: line.splitPercent,
                      amount: f.withUnit(line.expense.amount, props.bucket),
                    })}
                  </span>
                )}
              </span>
              <span className="font-semibold whitespace-nowrap">
                {f.withUnit(line.share, props.bucket)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="flex justify-between gap-2 border-t border-line pt-2 text-sm font-bold">
        <span>{t("partner.total")}</span>
        <span data-testid={`${props.testId}-total`}>{f.withUnit(props.total, props.bucket)}</span>
      </p>
    </div>
  );
}

function SpecialProjects({ page, t, f }: SectionProps) {
  const list = page.budget.specialProjects;
  return (
    <Card aria-labelledby="special-h" className="flex flex-col gap-3 p-4 sm:p-6">
      <div>
        <h2 id="special-h" className="text-lg font-bold">
          {t("special.title")}
        </h2>
        <p className="text-sm text-muted">{t("special.intro")}</p>
      </div>
      {list.length === 0 ? (
        <p className="text-sm text-muted">{t("special.empty")}</p>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full table-fixed border-collapse text-sm [overflow-wrap:anywhere]">
            <thead>
              <tr className="text-xs font-semibold text-muted">
                <th scope="col" className="w-[38%] py-2 pr-2 text-left">
                  {t("special.project")}
                </th>
                <th scope="col" className="px-1 py-2 text-left">
                  {t("special.owner")}
                </th>
                <th scope="col" className="w-[26%] py-2 pl-1 text-right">
                  {t("special.amount")}
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((e) => (
                <tr key={e.id} className="border-t border-[#EDF0F3] align-top">
                  <th scope="row" className="py-2.5 pr-2 text-left font-normal">
                    {f.expenseName(e)}
                  </th>
                  <td className="px-1 py-2.5">
                    <Owner expense={e} f={f} />
                  </td>
                  <td className="py-2.5 pl-1 text-right font-semibold">
                    {f.withUnit(e.amount, e.bucket)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function Owner({ expense, f }: { expense: FinalExpense; f: FinalFormatters }) {
  const { cover } = expense;
  if (cover.kind === "single") {
    return (
      <span className={`inline-flex items-center gap-1.5 font-semibold ${text[cover.slot]}`}>
        <span aria-hidden="true" className={`size-2.5 rounded-full ${dot[cover.slot]}`} />
        {f.cover(cover)}
      </span>
    );
  }
  return (
    <span className="flex flex-col">
      <span className="font-semibold text-split">{f.cover(cover)}</span>
      <span className="text-xs text-muted">{f.splitNote(expense)}</span>
    </span>
  );
}

function ExpenseList(props: {
  id: string;
  title: string;
  intro: string;
  list: FinalExpense[];
  f: FinalFormatters;
  note: (e: FinalExpense) => string;
  tone?: "uncovered";
}) {
  if (props.list.length === 0) return null;
  const { f } = props;
  return (
    <Card
      aria-labelledby={`${props.id}-h`}
      data-testid={`list-${props.id}`}
      className={`flex flex-col gap-3 p-4 sm:p-6 ${props.tone === "uncovered" ? "border-[#F3C892]" : ""}`}
    >
      <div>
        <h2
          id={`${props.id}-h`}
          className={`text-lg font-bold ${props.tone === "uncovered" ? "text-[#9A3F07]" : ""}`}
        >
          {props.title}
        </h2>
        <p className="text-sm text-muted">{props.intro}</p>
      </div>
      <ul className="flex flex-col">
        {props.list.map((e) => (
          <li
            key={e.id}
            className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-[#EDF0F3] py-2 text-sm first:border-t-0"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {f.expenseName(e)}
              <span className="block text-xs text-muted">{props.note(e)}</span>
            </span>
            <span className="font-semibold whitespace-nowrap">
              {f.withUnit(e.amount, e.bucket)}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const kindStyle: Record<string, string> = {
  assigned: "bg-[#E8EEFC] text-[#1E3A8A]",
  edited: "bg-[#F6F3FE] text-[#5B21B6]",
  removed: "bg-[#FBEBEB] text-[#991B1B]",
  restored: "bg-[#E7F4EC] text-[#14532D]",
  added: "bg-[#E8EEFC] text-[#1E3A8A]",
  rollover: "bg-[#E7F4EC] text-[#14532D]",
  commitment: "bg-[#EAEDF2] text-ink",
  reopened: "bg-[#FDF3E7] text-[#7C2D12]",
};

function Decisions({ page, t, f, names }: SectionProps & { names: Record<Slot, string> }) {
  const decisions = describeEvents(page.events, f.decisions);
  return (
    <Card aria-labelledby="decisions-h" className="flex flex-col gap-3 p-4 sm:p-6">
      <h2 id="decisions-h" className="text-lg font-bold">
        {t("decisions.title")}
      </h2>
      {decisions.length === 0 ? (
        <p className="text-sm text-muted">{t("decisions.empty")}</p>
      ) : (
        <ol className="flex flex-col" data-testid="decisions">
          {decisions.map((d) => (
            <li
              key={d.id}
              className="flex flex-wrap items-start gap-x-3 gap-y-1 border-t border-[#EDF0F3] py-3 first:border-t-0"
            >
              <span
                className={`rounded-md px-2 py-0.5 text-xs font-bold ${kindStyle[d.kind] ?? ""}`}
              >
                {t(`decisions.kinds.${d.kind}`)}
              </span>
              <span className="flex min-w-0 flex-[1_1_16rem] flex-col">
                <span className="font-semibold [overflow-wrap:anywhere]">
                  {t(`decisions.${d.title.key}` as never, d.title.values as never)}
                </span>
                <span className="text-sm [overflow-wrap:anywhere]">
                  {t(`decisions.${d.detail.key}` as never, d.detail.values as never)}
                </span>
              </span>
              <span className="text-xs text-muted">
                {t("decisions.by", {
                  name: d.actor ? names[d.actor] : t("decisions.someone"),
                  date: formatDecisionDate(d.at, page.language),
                })}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
