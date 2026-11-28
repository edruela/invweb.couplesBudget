"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { UnlockFormState } from "@/app/actions/unlock-state";
import { UnlockFormMessage } from "@/components/passkeys/UnlockFormMessage";
import { buttonClass } from "@/components/ui";
import {
  cancelPendingPasskeyRequest,
  signInWithPasskey,
  type Outcome,
  type SignInResult,
} from "@/lib/passkey-client";

/**
 * "Sign in with passkey": one tap signs in and unlocks the family budget. Where the browser
 * supports it, passkeys are also offered in the email field's autofill (conditional UI).
 */
export function PasskeySignIn({ next, autofill = true }: { next: string; autofill?: boolean }) {
  const t = useTranslations("passkeys.signIn");
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<UnlockFormState>({ status: "idle" });
  const done = useRef(false);

  function finish(result: Outcome<SignInResult>, quiet: boolean) {
    if (result.ok) {
      done.current = true;
      router.push(result.value.redirect);
      router.refresh();
      return true;
    }
    if (result.error === "prf_missing") {
      router.push("/passkeys/unsupported");
      return true;
    }
    if (!quiet) setState({ status: "error", error: result.error });
    return false;
  }

  useEffect(() => {
    // Autofill: waits quietly until the person picks a passkey from the email field. Not right
    // after signing out: an authenticator that approves without asking (or a shared device's
    // autofill) must not sign the person straight back in.
    if (!autofill) return;
    let active = true;
    signInWithPasskey({ next, conditional: true }).then((result) => {
      if (active && !done.current) finish(result, true);
    });
    return () => {
      active = false;
      cancelPendingPasskeyRequest();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next, autofill]);

  async function signIn() {
    cancelPendingPasskeyRequest();
    setBusy(true);
    setState({ status: "idle" });
    const ok = finish(await signInWithPasskey({ next }), false);
    if (!ok) setBusy(false);
  }

  return (
    <div className="mt-6 flex flex-col gap-3">
      <button type="button" onClick={signIn} disabled={busy} className={buttonClass.primary}>
        {busy ? t("working") : t("button")}
      </button>
      <UnlockFormMessage state={state} />
    </div>
  );
}
