import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatMoney } from "@/domain/money";
import type { Step } from "@/domain/progress";
import { Avatar, buttonClass, Card, SectionTitle } from "@/components/ui";
import { getDashboard, type DashboardPartner } from "@/server/dashboard";
import { requireUnlockedActor } from "@/server/session";

export default async function DashboardPage() {
  const actor = await requireUnlockedActor("/dashboard");
  const dashboard = await getDashboard(actor);
  const t = await getTranslations("dashboard");
  const tc = await getTranslations("common");
  const money = (minor: number) =>
    formatMoney(minor, {
      currency: dashboard.family.currency,
      language: dashboard.family.language,
      compact: true,
    });

  const me = dashboard.partners.find((p) => p?.isMe) ?? null;
  const other = dashboard.partners.find((p) => p && !p.isMe) ?? null;
  const { expenses } = dashboard;
  const stepOneOpen = dashboard.status === "setup" || dashboard.status === "planning";
  const reviewOpen = dashboard.status === "review" || dashboard.status === "approved";
  const myStageIsEarly = me && ["notStarted", "committing"].includes(me.stage);

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold sm:text-3xl">
          {dashboard.year ? t("title", { year: dashboard.year }) : t("noYear")}
        </h1>
        <p className="mt-2 text-muted">{t("intro")}</p>
      </div>

      {!other && me?.slot === "A" && (
        <Card className="flex flex-wrap items-center justify-between gap-4 border-[#BFD0F7] bg-[#F4F7FE]">
          <div>
            <h2 className="font-semibold">{t("invitePartnerTitle")}</h2>
            <p className="mt-1 text-sm text-muted">{t("invitePartnerBody")}</p>
          </div>
          <Link href="/settings#partners" className={buttonClass.primary}>
            {t("invitePartnerLink")}
          </Link>
        </Card>
      )}

      <Card
        aria-labelledby="expenses-h"
        className="flex flex-wrap items-center justify-between gap-4"
      >
        <div>
          <h2 id="expenses-h" className="font-semibold">
            {expenses.count > 0 ? t("expensesTitle") : t("noExpensesTitle")}
          </h2>
          <p className="mt-1 text-sm text-muted">
            {expenses.count === 0
              ? t("noExpensesBody")
              : t(expenses.lastFileName ? "expensesSummary" : "expensesSummaryNoFile", {
                  count: expenses.count,
                  file: expenses.lastFileName ?? "",
                  regular: money(expenses.regularMonthly),
                  special: money(expenses.specialAnnual),
                })}
          </p>
        </div>
        {(dashboard.status === "setup" || dashboard.status === "planning") && (
          <Link
            href="/import"
            className={expenses.count > 0 ? buttonClass.secondary : buttonClass.primary}
          >
            {expenses.count > 0 ? t("importAgainLink") : t("importLink")}
          </Link>
        )}
      </Card>

      <section aria-labelledby="steps-h" className="flex flex-col gap-3">
        <SectionTitle id="steps-h">{t("progress")}</SectionTitle>
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {dashboard.steps.map((step) => (
            <StepItem
              key={step.number}
              step={step}
              href={
                step.number === 1 && stepOneOpen
                  ? "/commit"
                  : step.number === 2 && dashboard.status === "planning"
                    ? "/board"
                    : step.number === 3 && reviewOpen
                      ? "/review"
                      : step.number === 4 && dashboard.status === "approved"
                        ? "/final"
                        : undefined
              }
            />
          ))}
        </ol>
      </section>

      <section aria-labelledby="partners-h" className="flex flex-col gap-3">
        <SectionTitle id="partners-h">{t("partners")}</SectionTitle>
        <div className="grid gap-4 md:grid-cols-2">
          {me && (
            <PartnerCard partner={me} label={tc("you", { name: me.name })}>
              {me.amounts ? (
                <div className="grid grid-cols-2 gap-3">
                  <Amount
                    label={t("regularBucket")}
                    value={money(me.amounts.regularMonthly)}
                    unit={tc("perMonth")}
                  />
                  <Amount
                    label={t("specialBucket")}
                    value={money(me.amounts.specialAnnual)}
                    unit={tc("perYear")}
                  />
                </div>
              ) : (
                <p className="text-sm text-muted">{t("noAmountsYet")}</p>
              )}
              {stepOneOpen && myStageIsEarly && (
                <Link href="/commit" className={`${buttonClass.primary} self-start`}>
                  {me.stage === "committing" ? t("continueCommitCta") : t("commitCta")}
                </Link>
              )}
            </PartnerCard>
          )}
          {other ? (
            <PartnerCard partner={other} label={other.name}>
              {other.amounts ? (
                <div className="grid grid-cols-2 gap-3">
                  <Amount
                    label={t("regularBucket")}
                    value={money(other.amounts.regularMonthly)}
                    unit={tc("perMonth")}
                  />
                  <Amount
                    label={t("specialBucket")}
                    value={money(other.amounts.specialAnnual)}
                    unit={tc("perYear")}
                  />
                </div>
              ) : (
                <>
                  <p className="text-sm text-muted">{t("partnerPrivate", { name: other.name })}</p>
                  {dashboard.status === "planning" && (
                    <p className="text-sm font-medium">
                      {t("takenCount", { count: other.takenCount })}
                    </p>
                  )}
                </>
              )}
            </PartnerCard>
          ) : (
            <Card className="flex flex-col gap-2 border-dashed">
              <h3 className="text-lg font-bold">{t("waitingForPartner")}</h3>
              <p className="text-sm text-muted">{t("waitingForPartnerBody")}</p>
            </Card>
          )}
        </div>
      </section>
    </>
  );
}

async function StepItem({ step, href }: { step: Step; href?: string }) {
  const t = await getTranslations("dashboard");
  const styles = {
    done: { box: "border border-line", dot: "bg-[#E7F4EC] text-partner-b", note: "text-partner-b" },
    current: {
      box: "border-2 border-partner-a",
      dot: "bg-partner-a text-white",
      note: "text-partner-a",
    },
    upcoming: { box: "border border-line", dot: "bg-[#EAEDF2] text-muted", note: "text-muted" },
  }[step.state];

  const content = (
    <>
      <span
        className={`flex size-8 flex-none items-center justify-center rounded-full text-sm font-bold ${styles.dot}`}
      >
        {step.state === "done" ? (
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 8.5l3 3 7-7" stroke="currentColor" strokeWidth="2" fill="none" />
          </svg>
        ) : (
          step.number
        )}
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="text-xs font-semibold text-muted">{t(`steps.${step.number}.kicker`)}</span>
        <span className="font-semibold">{t(`steps.${step.number}.title`)}</span>
        <span className={`text-sm ${styles.note}`}>
          <span className="sr-only">{t(`stepState.${step.state}`)}: </span>
          {t(`stepNote.${step.note}`, { count: step.count ?? 0 })}
        </span>
      </span>
    </>
  );

  return (
    <li
      aria-current={step.state === "current" ? "step" : undefined}
      className={`relative rounded-xl bg-white ${styles.box}`}
    >
      {href ? (
        <Link
          href={href}
          className="flex h-full items-center gap-3 rounded-xl p-4 hover:bg-canvas focus-visible:outline-2 focus-visible:outline-partner-a"
        >
          {content}
        </Link>
      ) : (
        <div className="flex h-full items-center gap-3 p-4">{content}</div>
      )}
    </li>
  );
}

async function PartnerCard({
  partner,
  label,
  children,
}: {
  partner: DashboardPartner;
  label: string;
  children: React.ReactNode;
}) {
  const t = await getTranslations("dashboard");
  return (
    <Card className="flex flex-col gap-4" aria-label={label}>
      <div className="flex items-center gap-3">
        <Avatar name={partner.name} slot={partner.slot} />
        <div className="flex flex-col">
          <h3 className="text-lg font-bold">{label}</h3>
          <span className="text-sm text-muted">{t(`stage.${partner.stage}`)}</span>
        </div>
      </div>
      {children}
    </Card>
  );
}

function Amount({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-canvas p-3.5">
      <span className="text-sm text-muted">{label}</span>
      <span className="text-xl font-bold">
        {value}
        <span className="text-sm font-medium text-muted">{unit}</span>
      </span>
    </div>
  );
}
