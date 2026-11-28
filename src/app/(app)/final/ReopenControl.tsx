"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { reopenBudgetAction } from "@/app/actions/final";
import { buttonClass } from "@/components/ui";
import { idle, type ActionState } from "@/server/action-state";

/**
 * "Reopen for changes", confirmed in the page (no browser dialog). On success the budget is back
 * in the joint review with both approvals cleared, and the partner lands there.
 */
export function ReopenControl({ year }: { year: number }) {
  const t = useTranslations("final.reopen");
  const ta = useTranslations("final.actions");
  const te = useTranslations("errors");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<ActionState>(idle);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const opened = useRef(false);

  useEffect(() => {
    if (open) panel.current?.focus();
    else if (opened.current) trigger.current?.focus();
    opened.current = open;
  }, [open]);

  function reopen() {
    startTransition(async () => {
      const result = await reopenBudgetAction();
      setState(result);
      if (result.status === "ok") router.push("/review");
    });
  }

  if (!open) {
    return (
      <button
        ref={trigger}
        type="button"
        onClick={() => {
          setState(idle);
          setOpen(true);
        }}
        className={buttonClass.secondary}
      >
        {ta("reopen")}
      </button>
    );
  }

  return (
    <div
      ref={panel}
      tabIndex={-1}
      role="group"
      aria-labelledby="reopen-h"
      aria-describedby="reopen-body"
      className="flex basis-full flex-col gap-3 rounded-xl border border-[#F3C892] bg-[#FDF3E7] p-4 focus-visible:outline-2 focus-visible:outline-partner-a"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !pending) setOpen(false);
      }}
    >
      <h2 id="reopen-h" className="font-bold">
        {t("title", { year })}
      </h2>
      <p id="reopen-body" className="text-sm text-[#5C2B04]">
        {t("body")}
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={reopen}
          disabled={pending}
          className={`${buttonClass.primary} min-h-11`}
        >
          {t("confirm")}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          disabled={pending}
          className={buttonClass.secondary}
        >
          {t("cancel")}
        </button>
      </div>
      {state.status === "error" && (
        <p role="alert" className="text-sm font-medium text-over">
          {te(state.error)}
        </p>
      )}
    </div>
  );
}
