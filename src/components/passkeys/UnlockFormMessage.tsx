"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { UnlockFormState } from "@/app/actions/unlock-state";

/**
 * The error (role=alert) for the passkey and passphrase forms. Codes come from the unlock flow
 * (`unlock.errors`), passkeys (`passkeys.errors`) or the services (`errors`).
 */
export function UnlockFormMessage({ state }: { state: UnlockFormState }) {
  const tu = useTranslations("unlock.errors");
  const tp = useTranslations("passkeys.errors");
  const te = useTranslations("errors");
  const format = useFormatter();
  if (state.status !== "error") return <p role="status" className="min-h-5 text-sm" />;

  const { error, attemptsLeft, lockedUntil } = state;
  let text: string;
  let detail: string | null = null;
  if (error === "unlock_locked") {
    text = lockedUntil
      ? tu("unlock_locked", {
          time: format.dateTime(new Date(lockedUntil), { timeStyle: "short" }),
        })
      : tu("unlock_lockedSoon");
  } else if (error === "wrong_passphrase") {
    text = tu("wrong_passphrase");
    if (attemptsLeft !== undefined) detail = tu("attemptsLeft", { count: attemptsLeft });
  } else if (tu.has(error)) {
    text = tu(error);
  } else if (tp.has(error)) {
    text = tp(error);
  } else if (te.has(error)) {
    text = te(error);
  } else {
    text = tp("unexpected");
  }

  return (
    <div role="alert" className="flex flex-col gap-1 text-sm font-medium text-over">
      <p>{text}</p>
      {detail && <p>{detail}</p>}
    </div>
  );
}
