"use client";

import { useTranslations } from "next-intl";
import type { ActionState } from "@/server/action-state";

/** Shows a form's error (role=alert) or success (role=status) message. */
export function FormMessage({ state, success }: { state: ActionState; success?: string }) {
  const t = useTranslations("errors");
  if (state.status === "error") {
    return (
      <p role="alert" className="text-sm font-medium text-over">
        {t(state.error)}
      </p>
    );
  }
  return (
    <p role="status" className="min-h-5 text-sm font-medium text-partner-b">
      {state.status === "ok" ? success : ""}
    </p>
  );
}
