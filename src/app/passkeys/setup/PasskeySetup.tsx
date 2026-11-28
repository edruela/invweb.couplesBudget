"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { UnlockFormState } from "@/app/actions/unlock-state";
import { UnlockFormMessage } from "@/components/passkeys/UnlockFormMessage";
import { buttonClass } from "@/components/ui";
import { createPasskey } from "@/lib/passkey-client";

export function PasskeySetup({ next }: { next: string }) {
  const t = useTranslations("passkeys.setup");
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<UnlockFormState>({ status: "idle" });

  async function create() {
    setBusy(true);
    setState({ status: "idle" });
    const result = await createPasskey();
    // Done, or this device already holds a passkey for this account: carry on.
    if (result.ok || result.error === "already_registered") {
      router.push(next);
      router.refresh();
      return;
    }
    setBusy(false);
    if (result.error === "prf_unsupported") {
      router.push("/passkeys/unsupported");
      return;
    }
    setState({ status: "error", error: result.error });
  }

  return (
    <div className="mt-6 flex flex-col gap-3">
      <UnlockFormMessage state={state} />
      <button type="button" onClick={create} disabled={busy} className={buttonClass.primary}>
        {busy ? t("working") : t("create")}
      </button>
    </div>
  );
}
