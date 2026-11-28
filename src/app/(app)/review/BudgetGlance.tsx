"use client";

import { useTranslations } from "next-intl";
import { setRolloverAction } from "@/app/actions/review";
import type { Slot } from "@/domain/family";
import type { ReviewTotals } from "@/domain/review";
import { ActionError, coverColors, useMoney, useReviewAction } from "./client-utils";

/**
 * The family's money in one view: regular (per month) → roll-over → special projects (per year),
 * so the couple can see what is left and what moves into special projects.
 */
export function BudgetGlance(props: {
  totals: ReviewTotals;
  names: Record<Slot, string>;
  editable: boolean;
  currency: string;
  language: string;
}) {
  const t = useTranslations("review.glance");
  const tr = useTranslations("review.rollover");
  const tu = useTranslations("review");
  const { money } = useMoney(props.currency, props.language);
  const action = useReviewAction();
  const { regular, special, rollover } = props.totals;
  const on = rollover.enabled;

  const perMonth = (minor: number) => tu("perMonth", { amount: money(minor) });
  const perYear = (minor: number) => tu("perYear", { amount: money(minor) });
  const rolloverTotal = rollover.A.applied + rollover.B.applied;
  const specialLeft = special.family.balance;
  const leftOnceCovered = specialLeft - special.uncovered;

  return (
    <section
      aria-labelledby="glance-h"
      className="flex flex-col gap-5 rounded-2xl border border-line bg-white p-4 sm:p-6"
    >
      <h2 id="glance-h" className="text-lg font-bold">
        {t("title")}
      </h2>

      {/* The three answers first. */}
      <dl className="grid gap-3 sm:grid-cols-3">
        <Tile
          testId="glance-rollover"
          label={on ? t("tiles.rollingOver") : t("tiles.unusedRegular")}
          value={on ? perYear(rolloverTotal) : perMonth(Math.max(0, regular.family.balance))}
          note={on ? undefined : t("tiles.unusedRegularNote")}
          tone="text-partner-a"
        />
        <Tile
          testId="glance-left"
          label={t("tiles.leftSpecial")}
          value={
            specialLeft < 0
              ? tu("summary.short", { amount: perYear(-specialLeft) })
              : perYear(specialLeft)
          }
          tone={specialLeft < 0 ? "text-over" : "text-partner-b"}
        />
        <Tile
          testId="glance-uncovered"
          label={t("tiles.notCovered")}
          value={
            regular.uncovered + special.uncovered === 0
              ? t("tiles.nothing")
              : [
                  regular.uncovered > 0 ? perMonth(regular.uncovered) : null,
                  special.uncovered > 0 ? perYear(special.uncovered) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")
          }
          tone={regular.uncovered + special.uncovered > 0 ? "text-[#9A3F07]" : "text-partner-b"}
        />
      </dl>

      {/* How the numbers come together. */}
      <div className="grid gap-4 lg:grid-cols-[1fr_auto_1fr_auto_1fr] lg:items-stretch">
        <Ledger
          title={t("regular.title")}
          unit={t("regular.unit")}
          note={
            regular.uncovered > 0 && (
              <Note tone="amber">
                {t("uncoveredNote", { amount: perMonth(regular.uncovered) })}
              </Note>
            )
          }
        >
          <LedgerRow label={t("regular.committed")} value={perMonth(regular.family.available)} />
          <LedgerRow
            label={t("regular.covered")}
            value={t("minus", { amount: perMonth(regular.family.covered) })}
          />
          {/* Per partner, because roll-over is worked out per partner: one partner's
              overspend isn't taken from the other's unused budget. */}
          {(["A", "B"] as const).map((slot, i) => {
            const balance = regular[slot].balance;
            const name = props.names[slot];
            return (
              <LedgerRow
                key={slot}
                testId={`glance-regular-${slot}`}
                label={
                  balance < 0
                    ? t("regular.overOf", { name })
                    : on
                      ? t("regular.rollsOverOf", { name })
                      : t("regular.unusedOf", { name })
                }
                value={balance < 0 ? t("minus", { amount: perMonth(-balance) }) : perMonth(balance)}
                total={i === 0}
                strong
                tone={balance < 0 ? "text-over" : on ? "text-partner-a" : undefined}
              />
            );
          })}
        </Ledger>

        <Arrow />

        <div className="flex flex-col gap-3 rounded-xl border border-[#BFD0F7] bg-[#F4F7FE] p-4">
          <div>
            <h3 className="font-bold">{t("rollover.title")}</h3>
            <p className="text-sm text-muted">
              {on ? t("rollover.explain") : t("rollover.offExplain")}
            </p>
          </div>
          <ul className="flex flex-col gap-1.5 text-sm">
            {(["A", "B"] as const).map((slot) => {
              const short = regular[slot].balance < 0;
              return (
                <li key={slot} data-testid={`rollover-${slot}`}>
                  <span className={`font-bold ${coverColors[slot].text}`}>{props.names[slot]}</span>{" "}
                  {short
                    ? tr("shortLine", { amount: perMonth(-regular[slot].balance) })
                    : tr("line", {
                        unused: money(rollover[slot].unusedMonthly),
                        annual: money(rollover[slot].annual),
                      })}
                </li>
              );
            })}
          </ul>
          {on && (
            <p data-testid="rollover-total" className="font-bold text-partner-a">
              {t("rollover.total", { amount: perYear(rolloverTotal) })}
            </p>
          )}
          {props.editable ? (
            <button
              type="button"
              aria-pressed={on}
              disabled={action.pending}
              onClick={() => action.run(() => setRolloverAction({ enabled: !on }))}
              className="mt-auto flex min-h-12 items-center gap-3 self-start rounded-xl border border-[#DCE1E8] bg-white px-4 font-semibold hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-partner-a disabled:opacity-60"
            >
              <span
                aria-hidden="true"
                className={`relative block h-[26px] w-11 rounded-full ${on ? "bg-partner-a" : "bg-[#8B94A3]"}`}
              >
                <span
                  className={`absolute top-[3px] size-5 rounded-full bg-white shadow ${on ? "left-[21px]" : "left-[3px]"}`}
                />
              </span>
              {on ? tr("on") : tr("off")}
            </button>
          ) : (
            <p className="mt-auto font-semibold">{on ? tr("on") : tr("off")}</p>
          )}
          <ActionError state={action.state} />
        </div>

        <Arrow />

        <Ledger
          title={t("special.title")}
          unit={t("special.unit")}
          note={
            special.uncovered > 0 && (
              <Note tone="amber">
                {t("uncoveredNote", { amount: perYear(special.uncovered) })}{" "}
                {leftOnceCovered >= 0
                  ? t("leftIfCovered", { amount: perYear(leftOnceCovered) })
                  : t("shortIfCovered", { amount: perYear(-leftOnceCovered) })}
              </Note>
            )
          }
        >
          <LedgerRow
            label={t("special.committed")}
            value={perYear(special.family.available - special.family.rollover)}
          />
          {on && (
            <LedgerRow
              label={t("special.rollover")}
              value={t("plus", { amount: perYear(special.family.rollover) })}
              tone="text-partner-a"
            />
          )}
          <LedgerRow label={t("special.available")} value={perYear(special.family.available)} />
          <LedgerRow
            label={t("special.covered")}
            value={t("minus", { amount: perYear(special.family.covered) })}
          />
          <LedgerRow
            label={specialLeft < 0 ? t("special.short") : t("special.left")}
            value={perYear(Math.abs(specialLeft))}
            total
            strong
            tone={specialLeft < 0 ? "text-over" : "text-partner-b"}
          />
        </Ledger>
      </div>
    </section>
  );
}

function Tile(props: {
  testId: string;
  label: string;
  value: string;
  note?: string;
  tone: string;
}) {
  return (
    <div data-testid={props.testId} className="flex flex-col gap-1 rounded-xl bg-canvas p-4">
      <dt className="text-sm text-muted">{props.label}</dt>
      <dd className={`text-xl font-bold ${props.tone}`}>{props.value}</dd>
      {props.note && <dd className="text-xs text-muted">{props.note}</dd>}
    </div>
  );
}

function Ledger(props: {
  title: string;
  unit: string;
  note?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-line p-4">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-bold">{props.title}</h3>
        <span className="text-sm text-muted">{props.unit}</span>
      </div>
      <dl className="flex flex-col">{props.children}</dl>
      {props.note}
    </div>
  );
}

function LedgerRow(props: {
  label: string;
  value: string;
  /** Draws the result line above this row. */
  total?: boolean;
  /** Bold result row (without the line). */
  strong?: boolean;
  tone?: string;
  testId?: string;
}) {
  const size = props.total || props.strong ? "font-bold" : "text-sm";
  return (
    <div
      data-testid={props.testId}
      className={`flex flex-wrap justify-between gap-2 py-1.5 ${size} ${
        props.total ? "mt-1 border-t-2 border-ink pt-2" : ""
      }`}
    >
      <dt>{props.label}</dt>
      <dd className={props.tone ?? ""}>{props.value}</dd>
    </div>
  );
}

function Note(props: { tone: "amber"; children: React.ReactNode }) {
  return (
    <p className="mt-2 rounded-lg bg-[#FDF3E7] px-3 py-2 text-sm font-medium text-[#9A3F07]">
      {props.children}
    </p>
  );
}

/** Points from regular → roll-over → special projects; down on narrow screens. */
function Arrow() {
  return (
    <div aria-hidden="true" className="flex items-center justify-center text-muted">
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        className="rotate-90 lg:rotate-0"
      >
        <path d="M5 12h14M13 6l6 6-6 6" />
      </svg>
    </div>
  );
}
