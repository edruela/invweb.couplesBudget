import { getTranslations } from "next-intl/server";
import type { Slot } from "@/domain/family";
import { formatMoney } from "@/domain/money";
import type { Balance, ReviewTotals, SpecialBalance } from "@/domain/review";

/** Available, covered and balance per bucket, for each partner and the family. */
export async function Summary(props: {
  totals: ReviewTotals;
  rolloverEnabled: boolean;
  names: Record<Slot, string>;
  currency: string;
  language: string;
}) {
  const t = await getTranslations("review");
  /**
   * What an unused regular balance means: with roll-over on, each partner's unused budget moves
   * to special projects; the family line is the plain difference (shortfalls aren't netted).
   */
  const surplusKey = (bucket: "regular" | "special", row: string) =>
    bucket === "special"
      ? "summary.surplus"
      : row === "family"
        ? "summary.unused"
        : props.rolloverEnabled
          ? "summary.rollsOver"
          : "summary.surplus";
  const money = (minor: number) =>
    formatMoney(minor, { currency: props.currency, language: props.language, compact: true });

  return (
    <section aria-labelledby="by-partner-h" className="flex flex-col gap-3">
      <h2
        id="by-partner-h"
        className="text-sm font-semibold tracking-[0.06em] text-muted uppercase"
      >
        {t("summary.byPartner")}
      </h2>
      <div className="grid gap-4 lg:grid-cols-2">
        {(["regular", "special"] as const).map((bucket) => {
          const totals = props.totals[bucket];
          const unit = (minor: number) =>
            t(bucket === "regular" ? "perMonth" : "perYear", { amount: money(minor) });
          const title = t(bucket === "regular" ? "summary.regularTitle" : "summary.specialTitle");
          const rows: {
            key: string;
            name: string;
            dot: string;
            values: Balance;
            bold?: boolean;
          }[] = [
            { key: "A", name: props.names.A, dot: "bg-partner-a", values: totals.A },
            { key: "B", name: props.names.B, dot: "bg-partner-b", values: totals.B },
            {
              key: "family",
              name: t("summary.family"),
              dot: "bg-ink",
              values: totals.family,
              bold: true,
            },
          ];
          return (
            <section
              key={bucket}
              aria-labelledby={`summary-${bucket}`}
              className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-white p-4 sm:p-5"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id={`summary-${bucket}`} className="text-lg font-bold">
                  {title}
                </h2>
                <span className="text-sm text-muted">
                  {t(bucket === "regular" ? "summary.regularUnit" : "summary.specialUnit")}
                </span>
              </div>
              <div className="relative overflow-x-auto">
                <table
                  className="w-full table-fixed border-collapse text-xs [overflow-wrap:anywhere] sm:text-sm"
                  aria-label={t("summary.tableLabel", { bucket: title })}
                >
                  <thead>
                    <tr className="text-[11px] font-semibold tracking-wide text-muted uppercase sm:text-xs">
                      <th scope="col" className="w-[21%] py-2 pr-1 text-left">
                        {t("summary.partner")}
                      </th>
                      <th scope="col" className="px-1 py-2 text-right">
                        {t("summary.available")}
                      </th>
                      <th scope="col" className="px-1 py-2 text-right">
                        {t("summary.covered")}
                      </th>
                      <th scope="col" className="py-2 pl-1 text-right">
                        {t("summary.balance")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const rollover = (row.values as SpecialBalance).rollover ?? 0;
                      const short = row.values.balance < 0;
                      return (
                        <tr
                          key={row.key}
                          data-testid={`${bucket}-${row.key}`}
                          className={`border-t border-[#EDF0F3] align-top ${row.bold ? "font-bold" : ""}`}
                        >
                          <th scope="row" className="py-2.5 pr-2 text-left font-[inherit]">
                            <span className="flex items-center gap-2">
                              <span
                                aria-hidden="true"
                                className={`size-2.5 flex-none rounded-full ${row.dot}`}
                              />
                              {row.name}
                            </span>
                          </th>
                          <td className="px-1 py-2.5 text-right">
                            {unit(row.values.available)}
                            {rollover > 0 && (
                              <span className="block text-xs font-normal text-muted">
                                {t("summary.rolloverIncluded", { amount: money(rollover) })}
                              </span>
                            )}
                          </td>
                          <td className="px-1 py-2.5 text-right">{unit(row.values.covered)}</td>
                          <td
                            className={`py-2.5 pl-1 text-right ${short ? "text-over" : "text-partner-b"}`}
                          >
                            {short
                              ? t("summary.short", { amount: unit(-row.values.balance) })
                              : t(surplusKey(bucket, row.key), {
                                  amount: unit(row.values.balance),
                                })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {totals.uncovered > 0 ? (
                <p
                  data-testid={`${bucket}-uncovered`}
                  className="flex flex-wrap justify-between gap-2 rounded-lg bg-[#FDF3E7] px-3 py-2.5 text-sm font-semibold text-[#9A3F07]"
                >
                  <span>{t("summary.uncovered")}</span>
                  <span>{unit(totals.uncovered)}</span>
                </p>
              ) : (
                <p className="text-sm text-muted">{t("summary.allCovered")}</p>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}
