import { getTranslations } from "next-intl/server";
import { StepNav } from "@/components/StepNav";
import { getCommitmentPage } from "@/server/commitments";
import { requireUnlockedActor } from "@/server/session";
import { CommitForm } from "./CommitForm";

export default async function CommitPage() {
  const actor = await requireUnlockedActor("/commit");
  const page = await getCommitmentPage(actor);
  const t = await getTranslations("commit");
  const status = page.mine?.status ?? "none";

  return (
    <>
      <StepNav current={1} />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-muted">{t("kicker")}</p>
          <h1 className="mt-1 text-2xl font-bold sm:text-3xl">{t("title", { year: page.year })}</h1>
          <p className="mt-2 max-w-prose text-muted">{t("intro")}</p>
        </div>
        <span
          className={`rounded-full px-3 py-1 text-sm font-semibold ${
            status === "submitted" ? "bg-[#E7F4EC] text-[#166534]" : "bg-[#EAEDF2] text-muted"
          }`}
        >
          {t(`status.${status}`)}
        </span>
      </div>
      <p className="-mt-4 flex flex-col text-sm text-muted">
        <span>
          {page.partner ? t("privacy", { partner: page.partner.name }) : t("privacyNoPartner")}
        </span>
        {page.partner && (
          <span>{t(`partnerStatus.${page.partner.status}`, { partner: page.partner.name })}</span>
        )}
      </p>
      <CommitForm
        year={page.year}
        currency={page.currency}
        language={page.language}
        regularMonthly={page.mine?.regularMonthly ?? null}
        specialAnnual={page.mine?.specialAnnual ?? null}
        editable={page.editable}
        lockReason={page.lockReason}
      />
    </>
  );
}
