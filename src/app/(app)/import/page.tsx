import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { buttonClass, Card } from "@/components/ui";
import { getImportPage, MAX_IMPORT_BYTES } from "@/server/imports";
import { requireUnlockedActor } from "@/server/session";
import { ImportFlow } from "./ImportFlow";

export default async function ImportPage() {
  const actor = await requireUnlockedActor("/import");
  const page = await getImportPage(actor);
  const t = await getTranslations("import");
  const te = await getTranslations("errors");
  const format = await getFormatter();
  const currencyName =
    new Intl.DisplayNames([page.language], { type: "currency" }).of(page.currency) ?? page.currency;

  return (
    <>
      <div>
        <p className="text-sm font-semibold text-muted">{t("kicker")}</p>
        <h1 className="mt-1 text-2xl font-bold sm:text-3xl">
          {t("title", { year: page.year ?? "" })}
        </h1>
        <p className="mt-2 max-w-prose text-muted">{t("intro")}</p>
        {page.lastImport && (
          <p className="mt-2 text-sm text-muted">
            {t("history", {
              file: page.lastImport.fileName,
              date: format.dateTime(page.lastImport.createdAt, {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            })}
          </p>
        )}
      </div>
      {page.open ? (
        <ImportFlow
          currency={page.currency}
          currencyName={currencyName}
          language={page.language}
          maxBytes={MAX_IMPORT_BYTES}
        />
      ) : (
        <Card>
          <h2 className="text-lg font-bold">{t("closedTitle")}</h2>
          <p className="mt-1 text-muted">{te("import_closed")}</p>
          <Link href="/dashboard" className={`${buttonClass.secondary} mt-4`}>
            {t("toDashboard")}
          </Link>
        </Card>
      )}
    </>
  );
}
