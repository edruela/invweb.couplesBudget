"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { removePasskeyAction } from "@/app/actions/unlock";
import { unlockIdle } from "@/app/actions/unlock-state";
import { UnlockFormMessage } from "@/components/passkeys/UnlockFormMessage";
import { buttonClass } from "@/components/ui";

export function RemovePasskeyButton({ passkeyId, label }: { passkeyId: string; label: string }) {
  const t = useTranslations("passkeys.settings");
  const [state, action, pending] = useActionState(removePasskeyAction, unlockIdle);
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <input type="hidden" name="passkeyId" value={passkeyId} />
      <button type="submit" disabled={pending} aria-label={label} className={buttonClass.secondary}>
        {t("remove")}
      </button>
      {state.status === "error" && <UnlockFormMessage state={state} />}
    </form>
  );
}
