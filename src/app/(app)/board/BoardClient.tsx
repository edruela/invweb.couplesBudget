"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { buttonClass, Card as Panel, inputClass } from "@/components/ui";
import {
  canDropInLane,
  categoriesOf,
  laneCards,
  laneOf,
  LANES,
  NO_FILTER,
  type AmountSort,
  type AvailabilityFilter,
  type BoardCard,
  type BoardFilter,
  type BudgetMeter,
  type Lane,
} from "@/domain/board";
import { formatMoney } from "@/domain/money";
import type { BoardView } from "@/server/board";
import type { ApiError } from "@/server/http";
import { AddExpense, type AddExpenseResult, type AddExpenseValues } from "./AddExpenseForm";
import { CardBody, MovableCard, TakenCard } from "./BoardCard";
import { createLaneDnd } from "./dnd";

/** How often the board asks for the partner's latest moves. */
const POLL_MS = 3000;

type Notice = { tone: "ok" | "error"; text: string } | null;
type MutationResult = { ok: true } | { ok: false; error: ApiError };

export function BoardClient({ initial }: { initial: BoardView }) {
  const t = useTranslations("board");
  const te = useTranslations("errors");
  const [board, setBoard] = useState(initial);
  const [filter, setFilter] = useState<BoardFilter>(NO_FILTER);
  const [notice, setNotice] = useState<Notice>(null);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState<BoardCard | null>(null);
  const [laneDnd] = useState(createLaneDnd);
  // A stable id keeps dnd-kit's aria-describedby the same on the server and in the browser.
  const dndId = useId();
  const [confirming, setConfirming] = useState(false);

  // Poll responses that started before a change finished are stale: drop them.
  const changeSeq = useRef(0);
  const inFlight = useRef(0);

  const money = useCallback(
    (minor: number) =>
      formatMoney(minor, { currency: board.currency, language: board.language, compact: true }),
    [board.currency, board.language],
  );
  const cardName = useCallback(
    (card: Pick<BoardCard, "category" | "subcategory">) =>
      t("card.name", { category: card.category, subcategory: card.subcategory }),
    [t],
  );
  const laneTitle = useCallback((lane: Lane) => t(`lanes.${lane}.title`), [t]);

  const refresh = useCallback(async () => {
    const seq = changeSeq.current;
    try {
      const response = await fetch("/api/board", { cache: "no-store" });
      if (!response.ok) throw new Error(String(response.status));
      const next = (await response.json()) as BoardView;
      if (seq === changeSeq.current && inFlight.current === 0) setBoard(next);
      setRefreshFailed(false);
    } catch {
      setRefreshFailed(true);
    }
  }, []);

  const live = board.status === "planning" || board.status === "setup";
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && inFlight.current === 0) void refresh();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [live, refresh]);

  async function change(
    path: string,
    body: unknown,
    optimistic?: (b: BoardView) => BoardView,
  ): Promise<MutationResult> {
    changeSeq.current += 1;
    inFlight.current += 1;
    setBusy(true);
    const before = board;
    if (optimistic) setBoard(optimistic);
    const failed = (error: ApiError): MutationResult => {
      if (optimistic) setBoard(before);
      return { ok: false, error };
    };
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
      });
      const data = (await response.json().catch(() => ({ error: "unexpected" }))) as
        BoardView | ApiError;
      if (response.ok) {
        setBoard(data as BoardView);
        return { ok: true };
      }
      return failed(data as ApiError);
    } catch {
      return failed({ error: "unexpected" });
    } finally {
      inFlight.current -= 1;
      if (inFlight.current === 0) setBusy(false);
    }
  }

  /** After a failed change, show the server's view again (for a 409, the card flips to taken). */
  async function recover(result: { ok: false; error: ApiError }, card?: BoardCard) {
    changeSeq.current += 1;
    if (result.error.error === "expense_taken" && card) {
      // The partner got there first: show the card as theirs straight away.
      setBoard(setTakenBy(card.id, "partner"));
      setNotice({
        tone: "error",
        text: t("notices.lostRace", { partner: board.partner?.name ?? "", name: cardName(card) }),
      });
    } else {
      setNotice({
        tone: "error",
        text: te(result.error.error === "unauthorized" ? "unexpected" : result.error.error),
      });
    }
    await refresh();
  }

  const setTakenBy = (id: string, takenBy: BoardCard["takenBy"]) => (b: BoardView) => ({
    ...b,
    cards: b.cards.map((c) => (c.id === id ? { ...c, takenBy } : c)),
  });

  async function take(card: BoardCard) {
    const result = await change(
      "/api/board/take",
      { expenseId: card.id, lane: card.bucket },
      setTakenBy(card.id, "me"),
    );
    if (result.ok) {
      setNotice({
        tone: "ok",
        text: t("notices.taken", { name: cardName(card), lane: laneTitle(card.bucket) }),
      });
    } else await recover(result, card);
  }

  async function release(card: BoardCard) {
    const result = await change(
      "/api/board/release",
      { expenseId: card.id },
      setTakenBy(card.id, null),
    );
    if (result.ok) setNotice({ tone: "ok", text: t("notices.released", { name: cardName(card) }) });
    else await recover(result, card);
  }

  async function add(values: AddExpenseValues): Promise<AddExpenseResult> {
    const result = await change("/api/board/expenses", values);
    if (result.ok) {
      setNotice({ tone: "ok", text: t("notices.added", { name: cardName(values) }) });
      return { ok: true };
    }
    if (result.error.error === "invalid_input" || result.error.error === "duplicate_expense") {
      return { ok: false, fields: result.error.fields };
    }
    await recover(result);
    return { ok: false };
  }

  async function submit() {
    setConfirming(false);
    const result = await change("/api/board/submit", {});
    if (!result.ok) await recover(result);
  }

  // ---------- Drag and drop ----------

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: laneDnd.coordinateGetter }),
  );

  const cardOf = (data: unknown) => (data as { card?: BoardCard } | undefined)?.card;

  const announcements: Announcements = {
    onDragStart: ({ active }) => {
      const card = cardOf(active.data.current);
      return card ? t("dnd.pickedUp", { name: cardName(card) }) : undefined;
    },
    onDragOver: ({ active, over }) => {
      const card = cardOf(active.data.current);
      if (!card) return undefined;
      if (!over) return t("dnd.notOver", { name: cardName(card) });
      const lane = over.id as Lane;
      return canDropInLane(card.bucket, lane)
        ? t("dnd.over", { name: cardName(card), lane: laneTitle(lane) })
        : t("dnd.overInvalid", { name: cardName(card), lane: laneTitle(lane) });
    },
    onDragEnd: ({ active, over }) => {
      const card = cardOf(active.data.current);
      if (!card) return undefined;
      const lane = laneDnd.dropLane(over);
      return lane && canDropInLane(card.bucket, lane) && lane !== laneOf(card)
        ? t("dnd.dropped", { name: cardName(card), lane: laneTitle(lane) })
        : t("dnd.droppedNowhere", { name: cardName(card) });
    },
    onDragCancel: ({ active }) => {
      const card = cardOf(active.data.current);
      return card ? t("dnd.cancelled", { name: cardName(card) }) : undefined;
    },
  };

  function onDragStart(event: DragStartEvent) {
    laneDnd.reset();
    setDragging(cardOf(event.active.data.current) ?? null);
  }

  function onDragEnd(event: DragEndEvent) {
    // Not reset here: the screen reader announcement reads the same drop lane afterwards.
    setDragging(null);
    const card = cardOf(event.active.data.current);
    const lane = laneDnd.dropLane(event.over);
    if (!card || !lane || lane === laneOf(card)) return;
    if (!canDropInLane(card.bucket, lane)) {
      setNotice({
        tone: "error",
        text: t("notices.wrongLane", { name: cardName(card), lane: laneTitle(card.bucket) }),
      });
      return;
    }
    if (lane === "backlog") void release(card);
    else void take(card);
  }

  // ---------- Render ----------

  const categories = useMemo(() => categoriesOf(board.cards), [board.cards]);
  const editable = board.editable;
  const partnerName = board.partner?.name ?? "";

  if (board.status === "setup") {
    return (
      <Notice
        title={t("setup.title")}
        body={t("setup.body")}
        href="/import"
        link={t("setup.link")}
      />
    );
  }
  if (board.lockReason === "commitment_required") {
    return (
      <Notice
        title={t("needCommitment.title")}
        body={t("needCommitment.body")}
        href="/commit"
        link={t("needCommitment.link")}
      />
    );
  }

  const inReview = board.status === "review" || board.status === "approved";

  return (
    <div className="flex flex-col gap-5">
      {inReview && (
        <Notice
          title={t("review.title")}
          body={t("review.body")}
          href="/review"
          link={t("review.link")}
        />
      )}

      <Filters filter={filter} categories={categories} onChange={setFilter} />

      <div aria-live="polite" role="status" className="min-h-6 text-sm font-medium">
        {notice?.tone === "ok" && <span className="text-partner-b">{notice.text}</span>}
        {refreshFailed && <span className="text-muted">{t("notices.refreshFailed")}</span>}
      </div>
      {notice?.tone === "error" && (
        <p role="alert" className="-mt-4 text-sm font-medium text-over">
          {notice.text}
        </p>
      )}

      <DndContext
        id={dndId}
        sensors={sensors}
        collisionDetection={laneDnd.collisionDetection}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: t("dnd.instructions") },
        }}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          laneDnd.reset();
          setDragging(null);
        }}
      >
        <div className="grid items-start gap-4 lg:grid-cols-3">
          {LANES.map((lane) => (
            <LaneColumn
              key={lane}
              lane={lane}
              board={board}
              filter={filter}
              dragging={dragging}
              editable={editable}
              busy={busy}
              money={money}
              onTake={take}
              onRelease={release}
              onAdd={add}
            />
          ))}
        </div>
        <DragOverlay>
          {dragging ? (
            <div className="flex cursor-grabbing flex-col gap-2 rounded-xl border border-partner-a bg-white p-3 shadow-lg">
              <CardBody card={dragging} money={money} />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {!inReview && (
        <Panel className="flex flex-wrap items-center justify-between gap-4">
          {board.boardSubmitted ? (
            <p role="status" className="font-semibold text-partner-b">
              {board.partner
                ? t("submit.done", { partner: partnerName })
                : t("submit.doneNoPartner")}
            </p>
          ) : confirming ? (
            <>
              <p className="flex-[1_1_320px] text-muted">{t("submit.confirm")}</p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={submit}
                  disabled={busy}
                  className={buttonClass.primary}
                >
                  {t("submit.confirmYes")}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  className={buttonClass.secondary}
                >
                  {t("submit.confirmNo")}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-[1_1_320px] flex-col gap-1">
                <p className="text-muted">{t("submit.body")}</p>
                {board.partnerBoardSubmitted && (
                  <p className="text-sm font-medium">
                    {t("submit.partnerDone", { partner: partnerName })}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setConfirming(true)}
                disabled={!editable || busy}
                className={buttonClass.primary}
              >
                {t("submit.button")}
              </button>
            </>
          )}
        </Panel>
      )}
    </div>
  );
}

function Notice({
  title,
  body,
  href,
  link,
}: {
  title: string;
  body: string;
  href: string;
  link: string;
}) {
  return (
    <Panel className="flex flex-wrap items-center justify-between gap-4 border-[#BFD0F7] bg-[#F4F7FE]">
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold">{title}</h2>
        <p className="text-sm text-muted">{body}</p>
      </div>
      <Link href={href} className={buttonClass.primary}>
        {link}
      </Link>
    </Panel>
  );
}

function Filters({
  filter,
  categories,
  onChange,
}: {
  filter: BoardFilter;
  categories: string[];
  onChange: (filter: BoardFilter) => void;
}) {
  const t = useTranslations("board.filters");
  const active =
    filter.category !== "" || filter.availability !== "all" || filter.sort !== "default";
  return (
    <fieldset className="flex flex-wrap items-end gap-3">
      <legend className="sr-only">{t("title")}</legend>
      <div className="flex min-w-40 flex-[1_1_160px] flex-col gap-1">
        <label htmlFor="filter-category" className="text-sm font-semibold">
          {t("category")}
        </label>
        <select
          id="filter-category"
          value={filter.category}
          onChange={(e) => onChange({ ...filter, category: e.target.value })}
          className={inputClass}
        >
          <option value="">{t("allCategories")}</option>
          {categories.map((c) => (
            <option key={c} value={c.toLocaleLowerCase("en")}>
              {c}
            </option>
          ))}
        </select>
      </div>
      <div className="flex min-w-40 flex-[1_1_160px] flex-col gap-1">
        <label htmlFor="filter-sort" className="text-sm font-semibold">
          {t("sort")}
        </label>
        <select
          id="filter-sort"
          value={filter.sort}
          onChange={(e) => onChange({ ...filter, sort: e.target.value as AmountSort })}
          className={inputClass}
        >
          <option value="default">{t("sortDefault")}</option>
          <option value="high">{t("sortHigh")}</option>
          <option value="low">{t("sortLow")}</option>
        </select>
      </div>
      <div className="flex min-w-40 flex-[1_1_160px] flex-col gap-1">
        <label htmlFor="filter-show" className="text-sm font-semibold">
          {t("show")}
        </label>
        <select
          id="filter-show"
          value={filter.availability}
          onChange={(e) =>
            onChange({ ...filter, availability: e.target.value as AvailabilityFilter })
          }
          className={inputClass}
        >
          <option value="all">{t("showAll")}</option>
          <option value="available">{t("showAvailable")}</option>
          <option value="taken">{t("showTaken")}</option>
        </select>
      </div>
      {active && (
        <button type="button" onClick={() => onChange(NO_FILTER)} className={buttonClass.link}>
          {t("clear")}
        </button>
      )}
    </fieldset>
  );
}

function LaneColumn({
  lane,
  board,
  filter,
  dragging,
  editable,
  busy,
  money,
  onTake,
  onRelease,
  onAdd,
}: {
  lane: Lane;
  board: BoardView;
  filter: BoardFilter;
  dragging: BoardCard | null;
  editable: boolean;
  busy: boolean;
  money: (minor: number) => string;
  onTake: (card: BoardCard) => void;
  onRelease: (card: BoardCard) => void;
  onAdd: (values: AddExpenseValues) => Promise<AddExpenseResult>;
}) {
  const t = useTranslations("board");
  const { setNodeRef, isOver } = useDroppable({ id: lane });
  const cards = laneCards(board.cards, lane, filter);
  const allInLane = laneCards(board.cards, lane);
  const title = t(`lanes.${lane}.title`);
  const headingId = `lane-${lane}-title`;

  const valid = !!dragging && laneOf(dragging) !== lane && canDropInLane(dragging.bucket, lane);
  const border =
    valid && isOver
      ? "border-2 border-dashed border-partner-a bg-[#E8EEFC]"
      : valid
        ? "border-2 border-dashed border-[#93A9E8]"
        : "border-2 border-transparent";
  const background = valid && isOver ? "" : lane === "backlog" ? "bg-[#EAEDF2]" : "bg-white";

  const commitment =
    lane === "regular" ? board.commitment?.regularMonthly : board.commitment?.specialAnnual;
  const meter = lane === "backlog" ? null : (board.meters?.[lane] ?? null);

  return (
    <section
      ref={setNodeRef}
      aria-labelledby={headingId}
      data-lane={lane}
      className={`relative flex min-w-0 flex-col gap-3 rounded-2xl p-4 ${border} ${background}`}
    >
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 id={headingId} className="text-lg font-bold">
            {title}
          </h2>
          <span className="rounded-full bg-[#DDE1E7] px-2.5 py-0.5 text-sm font-semibold text-muted">
            {lane === "backlog"
              ? t("countAvailable", { count: allInLane.filter((c) => !c.takenBy).length })
              : t("countCards", { count: allInLane.length })}
          </span>
        </div>
        <p className="text-sm text-muted">
          {lane === "backlog"
            ? t("lanes.backlog.desc")
            : t(`lanes.${lane}.desc`, { amount: money(commitment ?? 0) })}
        </p>
        {meter && lane !== "backlog" && (
          <Meter lane={lane} title={title} meter={meter} money={money} slot={board.me.slot} />
        )}
      </div>

      <ul className="flex flex-col gap-2">
        {cards.map((card) =>
          card.takenBy === "partner" ? (
            <TakenCard key={card.id} card={card} partner={board.partner} money={money} />
          ) : (
            <MovableCard
              key={card.id}
              card={card}
              lane={lane}
              editable={editable}
              busy={busy}
              actions={{ money, onTake, onRelease }}
            />
          ),
        )}
      </ul>
      {cards.length === 0 && (
        <p className="rounded-xl border-2 border-dashed border-[#CBD2DB] px-3 py-7 text-center text-sm text-muted">
          {allInLane.length > 0 ? t("noMatches") : t("empty")}
        </p>
      )}

      {editable && <AddExpense lane={lane} laneTitle={title} disabled={busy} onAdd={onAdd} />}
    </section>
  );
}

function Meter({
  lane,
  title,
  meter,
  money,
  slot,
}: {
  lane: "regular" | "special";
  title: string;
  meter: BudgetMeter;
  money: (minor: number) => string;
  slot: "A" | "B";
}) {
  const t = useTranslations("board");
  const unit = lane === "regular" ? "card.perMonth" : "card.perYear";
  const status =
    meter.level === "over"
      ? t("meter.over", { amount: money(-meter.remaining) })
      : t(meter.level === "near" ? "meter.near" : "meter.ok", { amount: money(meter.remaining) });
  const bar =
    meter.level === "over"
      ? "fill-over"
      : meter.level === "near"
        ? "fill-uncovered"
        : slot === "A"
          ? "fill-partner-a"
          : "fill-partner-b";
  const text =
    meter.level === "over" ? "text-over" : meter.level === "near" ? "text-uncovered" : "text-muted";

  return (
    <div
      className="flex flex-col gap-2 rounded-xl border border-line bg-white p-3"
      data-testid={`meter-${lane}`}
    >
      <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-sm">
        <span>
          {t.rich("meter.usedOf", {
            used: money(meter.allocated),
            commitment: t(unit, { amount: money(meter.commitment) }),
            b: (chunks) => <strong className="font-bold">{chunks}</strong>,
          })}
        </span>
        <span className={`font-semibold ${text}`}>{status}</span>
      </div>
      <div
        role="progressbar"
        aria-label={t("meter.label", { lane: title })}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={meter.barPercent}
        aria-valuetext={status}
        className="h-2 overflow-hidden rounded bg-[#EAEDF2]"
      >
        {/* An SVG width attribute, not a style: the CSP allows no inline style attributes. */}
        <svg className="block h-2 w-full" aria-hidden="true">
          <rect width={`${meter.barPercent}%`} height="100%" rx="4" className={bar} />
        </svg>
      </div>
    </div>
  );
}
