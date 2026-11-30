"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { unlockWithPassphraseAction } from "@/app/actions/unlock";
import type { UnlockFormState } from "@/app/actions/unlock-state";
import { PassphraseField } from "@/components/passkeys/PassphraseFields";
import { UnlockFormMessage } from "@/components/passkeys/UnlockFormMessage";
import { usePasskeyForm } from "@/components/passkeys/usePasskeyForm";
import { buttonClass } from "@/components/ui";
import { signInWithPasskey } from "@/lib/passkey-client";

export function UnlockClient(props: {
  next: string;
  initialMode: "passkey" | "passphrase";
  credentialId?: string;
  lockedUntil?: string;
}) {
  const [mode, setMode] = useState(props.initialMode);
  const [credentialId, setCredentialId] = useState(props.credentialId);

  if (mode === "passkey") {
    return (
      <PasskeyUnlock
        next={props.next}
        onNeedsPassphrase={(id) => {
          setCredentialId(id);
          setMode("passphrase");
        }}
      />
    );
  }
  return (
    <PassphraseUnlock
      // A new key resets the form state when the credential changes.
      key={credentialId ?? "any"}
      next={props.next}
      credentialId={credentialId}
      lockedUntil={props.lockedUntil}
      onUsePasskey={() => setMode("passkey")}
    />
  );
}

function PasskeyUnlock(props: { next: string; onNeedsPassphrase: (credentialId: string) => void }) {
  const setupHref = `/passkeys/setup?add=1&next=${encodeURIComponent(
    `/unlock?next=${encodeURIComponent(props.next)}`,
  )}`;
  const t = useTranslations("unlock");
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<UnlockFormState>({ status: "idle" });

  async function unlock() {
    setBusy(true);
    setState({ status: "idle" });
    const result = await signInWithPasskey({ next: props.next });
    if (!result.ok) {
      setBusy(false);
      if (result.error === "prf_missing") router.push("/passkeys/unsupported?when=use");
      else setState({ status: "error", error: result.error });
      return;
    }
    if (result.value.status === "needs_passphrase") {
      props.onNeedsPassphrase(result.value.credentialId);
      return;
    }
    router.push(result.value.redirect);
    router.refresh();
  }

  return (
    <>
      <p className="mt-2 text-muted">{t("intro")}</p>
      <div className="mt-6 flex flex-col gap-3">
        <button type="button" onClick={unlock} disabled={busy} className={buttonClass.primary}>
          {busy ? t("working") : t("button")}
        </button>
        <UnlockFormMessage state={state} />
        {/* No passkey on this device yet (signed in by email link): create one here. */}
        <Link href={setupHref} className={buttonClass.secondary}>
          {t("newPasskey")}
        </Link>
      </div>
    </>
  );
}

function PassphraseUnlock(props: {
  next: string;
  credentialId?: string;
  lockedUntil?: string;
  onUsePasskey: () => void;
}) {
  const t = useTranslations("unlock");
  const format = useFormatter();
  const { state, onSubmit, busy, asking } = usePasskeyForm(unlockWithPassphraseAction, {
    credentialId: props.credentialId,
  });
  // The server only sends a lockout time that is still in the future.
  const lockedUntil =
    state.status === "error" && state.lockedUntil ? state.lockedUntil : props.lockedUntil;

  return (
    <>
      <h2 className="mt-4 text-lg font-bold">{t("newDeviceTitle")}</h2>
      <p className="mt-1 text-muted">{t("newDeviceIntro")}</p>
      {lockedUntil && state.status !== "error" && (
        <p role="status" className="mt-4 rounded-lg bg-white p-3 text-sm font-medium text-ink">
          {t("lockedNotice", {
            time: format.dateTime(new Date(lockedUntil), { timeStyle: "short" }),
          })}
        </p>
      )}
      <form onSubmit={onSubmit} noValidate className="mt-6 flex flex-col gap-4">
        <input type="hidden" name="next" value={props.next} />
        <PassphraseField
          problem={state.status === "error" ? state.fields?.passphrase : undefined}
        />
        <UnlockFormMessage state={state} />
        <button type="submit" disabled={busy} className={buttonClass.primary}>
          {asking ? t("working") : t("submit")}
        </button>
        <p className="text-sm text-muted">{t("submitHint")}</p>
        <button type="button" onClick={props.onUsePasskey} className={buttonClass.secondary}>
          {t("usePasskey")}
        </button>
      </form>
    </>
  );
}
