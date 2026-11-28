"use client";

import { startTransition, useActionState, useState, type FormEvent } from "react";
import { unlockIdle, type UnlockFormState } from "@/app/actions/unlock-state";
import { getAssertion } from "@/lib/passkey-client";

/**
 * A form whose server action needs a fresh passkey assertion (with PRF): on submit it checks
 * the fields, asks the device for the passkey, then sends the form plus the assertion.
 */
export function usePasskeyForm(
  action: (state: UnlockFormState, form: FormData) => Promise<UnlockFormState>,
  options: {
    validate?: (form: FormData) => UnlockFormState | null;
    credentialId?: string;
  } = {},
) {
  const [serverState, formAction, pending] = useActionState(action, unlockIdle);
  const [local, setLocal] = useState<UnlockFormState | null>(null);
  const [asking, setAsking] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const invalid = options.validate?.(form);
    if (invalid) {
      setLocal(invalid);
      return;
    }
    setLocal(null);
    setAsking(true);
    const assertion = await getAssertion({ credentialId: options.credentialId });
    setAsking(false);
    if (!assertion.ok) {
      setLocal({ status: "error", error: assertion.error });
      return;
    }
    form.set("assertion", JSON.stringify(assertion.value));
    startTransition(() => formAction(form));
  }

  return { state: local ?? serverState, onSubmit, asking, busy: pending || asking };
}
