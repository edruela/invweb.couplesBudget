"use client";

import { useDraggable } from "@dnd-kit/core";
import { useTranslations } from "next-intl";
import type { BoardCard as Card, Lane } from "@/domain/board";
import type { Slot } from "@/domain/family";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-partner-a";
const smallButton = `inline-flex min-h-11 items-center justify-center rounded-lg border px-3 text-sm font-semibold disabled:opacity-60 ${focus}`;

export interface CardActions {
  money: (minor: number) => string;
  onTake: (card: Card) => void;
  onRelease: (card: Card) => void;
}

function useCardText() {
  const t = useTranslations("board");
  return {
    t,
    name: (card: Card) =>
      t("card.name", { category: card.category, subcategory: card.subcategory }),
    amount: (card: Card, money: (minor: number) => string) =>
      t(card.bucket === "regular" ? "card.perMonth" : "card.perYear", {
        amount: money(card.amount),
      }),
  };
}

function Trend({ card }: { card: Card }) {
  const t = useTranslations("board");
  if (card.trend === null) return null;
  // Arrow and words, so the colour is never the only signal.
  if (card.trend > 0) {
    return (
      <span className="text-xs font-medium text-uncovered">
        {t("card.trendUp", { percent: card.trend })}
      </span>
    );
  }
  if (card.trend < 0) {
    return (
      <span className="text-xs font-medium text-partner-b">
        {t("card.trendDown", { percent: Math.abs(card.trend) })}
      </span>
    );
  }
  return <span className="text-xs text-muted">{t("card.trendSame")}</span>;
}

function NewTag() {
  const t = useTranslations("board");
  return (
    <span className="rounded-full bg-[#FDF3E7] px-2 py-0.5 text-[11px] font-bold tracking-[0.04em] text-[#9A3F07] uppercase">
      {t("card.new")}
    </span>
  );
}

function GripIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
      {[4, 8, 12].map((y) => (
        <g key={y}>
          <circle cx="6" cy={y} r="1.3" />
          <circle cx="10" cy={y} r="1.3" />
        </g>
      ))}
    </svg>
  );
}

function LockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="3" y="7" width="10" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M5.5 7V5a2.5 2.5 0 015 0v2" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

/** The card body, shared by the board and the drag overlay. */
export function CardBody({
  card,
  money,
  children,
  handle,
}: {
  card: Card;
  money: (minor: number) => string;
  children?: React.ReactNode;
  handle?: React.ReactNode;
}) {
  const { t, name, amount } = useCardText();
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-1">
          {handle}
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="font-semibold break-words">{name(card)}</span>
            <span className="text-xs text-muted">
              {t(card.bucket === "regular" ? "card.bucketRegular" : "card.bucketSpecial")}
            </span>
          </div>
        </div>
        <span className="font-bold whitespace-nowrap">{amount(card, money)}</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-2">
          {card.isNew && <NewTag />}
          <Trend card={card} />
        </span>
        {children}
      </div>
    </>
  );
}

/** A card the signed-in partner can move: free in the backlog, or their own in a bucket lane. */
export function MovableCard({
  card,
  lane,
  editable,
  busy,
  actions,
}: {
  card: Card;
  lane: Lane;
  editable: boolean;
  busy: boolean;
  actions: CardActions;
}) {
  const { t, name } = useCardText();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useDraggable({
    id: card.id,
    data: { card, lane },
    disabled: !editable,
  });
  const laneTitle = t(card.bucket === "regular" ? "lanes.regular.title" : "lanes.special.title");

  return (
    <li
      ref={setNodeRef}
      {...(editable ? listeners : {})}
      data-testid="board-card"
      className={`flex flex-col gap-2 rounded-xl border border-[#DCE1E8] bg-white p-3 shadow-[0_1px_2px_rgba(16,24,40,0.06)] ${
        editable ? "cursor-grab touch-manipulation" : ""
      } ${isDragging ? "opacity-40" : ""}`}
    >
      <CardBody
        card={card}
        money={actions.money}
        handle={
          editable ? (
            <button
              type="button"
              ref={setActivatorNodeRef}
              {...attributes}
              aria-label={t("card.move", { name: name(card) })}
              className={`-my-2 -ml-2 inline-flex size-11 flex-none cursor-grab items-center justify-center rounded-lg text-muted hover:bg-canvas ${focus}`}
            >
              <GripIcon />
            </button>
          ) : undefined
        }
      >
        {editable && lane === "backlog" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => actions.onTake(card)}
            aria-label={t("card.addLabel", { name: name(card), lane: laneTitle })}
            className={`${smallButton} border-[#C7D3F5] bg-[#E8EEFC] text-partner-a hover:bg-[#DCE5FB]`}
          >
            {t(card.bucket === "regular" ? "card.addRegular" : "card.addSpecial")}
          </button>
        )}
        {editable && lane !== "backlog" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => actions.onRelease(card)}
            aria-label={t("card.returnLabel", { name: name(card) })}
            className={`${smallButton} border-[#DCE1E8] bg-white text-muted hover:bg-canvas`}
          >
            {t("card.return")}
          </button>
        )}
      </CardBody>
    </li>
  );
}

/** A card the other partner has taken: greyed out, labelled, not draggable, no buttons. */
export function TakenCard({
  card,
  partner,
  money,
}: {
  card: Card;
  partner: { name: string; slot: Slot } | null;
  money: (minor: number) => string;
}) {
  const { t, name, amount } = useCardText();
  const partnerName = partner?.name ?? "";
  return (
    <li
      aria-label={t("card.takenByLabel", { name: name(card), partner: partnerName })}
      data-testid="board-card"
      className="flex cursor-not-allowed flex-col gap-2 rounded-xl border border-dashed border-[#C3CAD4] bg-[#EEF0F3] p-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-semibold break-words text-muted line-through decoration-[#A3ACB9]">
            {name(card)}
          </span>
          <span className="text-xs text-muted">
            {t(card.bucket === "regular" ? "card.bucketRegular" : "card.bucketSpecial")}
          </span>
        </div>
        <span className="font-semibold whitespace-nowrap text-muted">{amount(card, money)}</span>
      </div>
      <span className="flex flex-wrap items-center gap-2">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            partner?.slot === "A"
              ? "bg-[#E8EEFC] text-partner-a-dark"
              : "bg-[#E7F4EC] text-[#166534]"
          }`}
        >
          <LockIcon />
          {t("card.takenBy", { name: partnerName })}
        </span>
        {card.isNew && <NewTag />}
      </span>
    </li>
  );
}
