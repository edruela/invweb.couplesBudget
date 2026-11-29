"use client";

import { useTranslations } from "next-intl";
import { acceptInviteUnlockedAction } from "@/app/actions/unlock";
import { PassphraseField } from "@/components/passkeys/PassphraseFields";
import { UnlockFormMessage } from "@/components/passkeys/UnlockFormMessage";
import { usePasskeyForm } from "@/components/passkeys/usePasskeyForm";
import { buttonClass, Field, inputClass } from "@/components/ui";

/**
 * Join with the family passphrase (typed once). Submitting asks for the passkey so the server
 * can add this partner's passkey wrap and unlock the session.
 */
export function AcceptInviteForm({
  token,
  defaultName,
  inviter,
}: {
  token: string;
  defaultName: string;
  inviter: string;
}) {
  const t = useTranslations("invite");
  const tc = useTranslations("common");
  const { state, onSubmit, busy } = usePasskeyForm(acceptInviteUnlockedAction, {
    validate: (form) =>
      String(form.get("passphrase") ?? "")
        ? null
        : { status: "error", error: "invalid_input", fields: { passphrase: "required" } },
  });

  return (
    <form onSubmit={onSubmit} noValidate className="mt-6 flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <Field label={t("yourName")} htmlFor="yourName">
        <input
          id="yourName"
          name="yourName"
          required
          maxLength={80}
          autoComplete="name"
          defaultValue={defaultName}
          className={inputClass}
        />
      </Field>
      <p className="text-sm text-muted">{t("passphraseIntro", { inviter })}</p>
      <PassphraseField problem={state.status === "error" ? state.fields?.passphrase : undefined} />
      <UnlockFormMessage state={state} />
      <p className="text-sm text-muted">{t("passkeyHint")}</p>
      <button type="submit" disabled={busy} className={buttonClass.primary}>
        {busy ? tc("saving") : t("accept")}
      </button>
    </form>
  );
}
