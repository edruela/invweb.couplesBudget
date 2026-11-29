import { getTranslations } from "next-intl/server";
import { StepNav } from "@/components/StepNav";
import { getBoard } from "@/server/board";
import { requireUnlockedActor } from "@/server/session";
import { BoardClient } from "./BoardClient";

export const dynamic = "force-dynamic";

export default async function BoardPage() {
  const actor = await requireUnlockedActor("/board");
  const board = await getBoard(actor);
  const t = await getTranslations("board");
  const partner = board.partner?.name;

  return (
    <>
      <StepNav current={2} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-[1_1_480px] flex-col gap-1.5">
          <p className="text-sm font-semibold text-muted">{t("kicker")}</p>
          <h1 className="text-2xl font-bold sm:text-3xl">{t("title")}</h1>
          <p className="max-w-prose text-muted">
            {partner ? t("intro", { partner }) : t("introNoPartner")}
          </p>
        </div>
        <p className="flex items-center gap-2.5 rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm text-muted">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect
              x="3"
              y="7"
              width="10"
              height="7"
              rx="1.5"
              stroke="currentColor"
              strokeWidth="1.6"
            />
            <path d="M5.5 7V5a2.5 2.5 0 015 0v2" stroke="currentColor" strokeWidth="1.6" />
          </svg>
          {partner ? t("privacy", { partner }) : t("privacyNoPartner")}
        </p>
      </div>
      <BoardClient initial={board} />
    </>
  );
}
