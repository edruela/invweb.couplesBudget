import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { StepNav } from "@/components/StepNav";
import { buttonClass, Card } from "@/components/ui";
import { getReviewPage } from "@/server/review";
import { requireSessionUser } from "@/server/session";
import { ApprovalSection } from "./ApprovalSection";
import { AutoRefresh } from "./client-utils";
import { CommitmentsSection } from "./CommitmentsSection";
import { ExpensesSection } from "./ExpensesSection";
import { RolloverSection } from "./RolloverSection";
import { Summary } from "./Summary";

export default async function ReviewPage() {
  const user = await requireSessionUser("/review");
  const page = await getReviewPage(user.id);
  const t = await getTranslations("review");

  if (!page.open) {
    return (
      <>
        <StepNav current={3} />
        <Card className="flex flex-col items-start gap-3">
          <h1 className="text-2xl font-bold">{t("closedTitle")}</h1>
          <p className="text-muted">{t("closedBody")}</p>
          <Link href="/dashboard" className={buttonClass.primary}>
            {t("toDashboard")}
          </Link>
        </Card>
      </>
    );
  }

  const format = { currency: page.currency, language: page.language };
  const names = { A: page.partners.A.name, B: page.partners.B.name };

  return (
    <>
      <StepNav current={3} />
      {page.editable && <AutoRefresh />}
      <div>
        <p className="text-sm font-semibold text-muted">{t("kicker")}</p>
        <h1 className="mt-1 text-2xl font-bold sm:text-3xl">{t("title")}</h1>
        <p className="mt-2 max-w-prose text-muted">{t("intro")}</p>
        {page.editable && <p className="mt-1 text-sm text-muted">{t("liveNote")}</p>}
      </div>

      {!page.editable && (
        <Card role="status" className="border-[#B7DEC5] bg-[#F2F9F4]">
          <h2 className="text-lg font-bold">{t("approvedTitle", { year: page.year })}</h2>
          <p className="mt-1 text-muted">{t("approvedBody")}</p>
          <Link href="/final" className={`${buttonClass.primary} mt-3`}>
            {t("approvedLink")}
          </Link>
        </Card>
      )}

      <Summary totals={page.totals} names={names} {...format} />
      <RolloverSection
        enabled={page.rolloverEnabled}
        rollover={page.totals.rollover}
        names={names}
        editable={page.editable}
        {...format}
      />
      <CommitmentsSection partners={page.partners} editable={page.editable} {...format} />
      <ExpensesSection
        groups={page.groups}
        names={names}
        year={page.year}
        editable={page.editable}
        {...format}
      />
      <ApprovalSection
        year={page.year}
        partners={page.partners}
        editable={page.editable}
        allCovered={page.totals.regular.uncovered + page.totals.special.uncovered === 0}
      />
    </>
  );
}
