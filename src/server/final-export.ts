import "server-only";
import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { formatDecisionDate } from "@/domain/decisions";
import { buildFinalCsv } from "@/domain/final-csv";
import { buildFinalReport } from "@/domain/final-report";
import { formatMoney } from "@/domain/money";
import { DEFAULT_LOCALE, isSupportedLocale } from "@/i18n/config";
import type { Actor } from "./crypto";
import { ServiceError } from "./errors";
import { requireFinalData, type FinalData } from "./final";
import { renderReportPdf } from "./final-pdf";
import { httpStatusFor, type ApiError } from "./http";
import { getActor } from "./session";

const NO_STORE = { "Cache-Control": "no-store" };

const localeOf = (data: FinalData) =>
  isSupportedLocale(data.language) ? data.language : DEFAULT_LOCALE;

const namesOf = (data: FinalData) => ({ A: data.partners.A.name, B: data.partners.B.name });

export interface ExportFile {
  body: string | Uint8Array;
  contentType: string;
  fileName: string;
}

/** The approved budget as CSV: one row per expense, then the summary rows. */
export async function finalCsv(actor: Actor): Promise<ExportFile> {
  const data = await requireFinalData(actor);
  const t = await getTranslations({ locale: localeOf(data), namespace: "final.export" });
  return {
    body: buildFinalCsv(data.budget, {
      t: (key, values) => t(key as never, values as never),
      names: namesOf(data),
      currency: data.currency,
    }),
    contentType: "text/csv; charset=utf-8",
    fileName: t("fileName", { year: data.year }),
  };
}

/** The approved budget as a PDF, built from the same view model as the page and the CSV. */
export async function finalPdf(actor: Actor): Promise<ExportFile> {
  const data = await requireFinalData(actor);
  const t = await getTranslations({ locale: localeOf(data), namespace: "final" });
  const translate = (key: string, values?: Record<string, string | number>) =>
    t(key as never, values as never);
  const blocks = buildFinalReport({
    year: data.year,
    familyName: data.familyName,
    names: namesOf(data),
    budget: data.budget,
    events: data.events,
    t: translate,
    money: (minor) =>
      formatMoney(minor, { currency: data.currency, language: data.language, compact: true }),
    dateTime: (date) => formatDecisionDate(date, data.language),
  });
  const bytes = await renderReportPdf(blocks, {
    title: t("title", { year: data.year }),
    language: data.language,
    footer: (page, pages) => t("pdf.footer", { page, pages }),
  });
  return {
    body: bytes,
    contentType: "application/pdf",
    fileName: t("pdf.fileName", { year: data.year }),
  };
}

/**
 * A file download for the signed-in user: 401 without a session, the service error's status
 * (403 outsider, 409 not approved) as JSON, otherwise the file as an attachment.
 */
export async function fileRoute(run: (actor: Actor) => Promise<ExportFile>) {
  const actor = await getActor();
  if (!actor) {
    return NextResponse.json<ApiError>(
      { error: "unauthorized" },
      { status: 401, headers: NO_STORE },
    );
  }
  try {
    const file = await run(actor);
    const body = typeof file.body === "string" ? file.body : Buffer.from(file.body);
    return new Response(body, {
      headers: {
        ...NO_STORE,
        "Content-Type": file.contentType,
        "Content-Disposition": `attachment; filename="${file.fileName.replace(/[^\w.-]/g, "_")}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof ServiceError) {
      return NextResponse.json<ApiError>(
        { error: error.code, fields: error.fields },
        { status: httpStatusFor(error.code), headers: NO_STORE },
      );
    }
    console.error(error);
    return NextResponse.json<ApiError>({ error: "unexpected" }, { status: 500, headers: NO_STORE });
  }
}
