"use client";

import { useTranslations } from "next-intl";
import { createFamilyUnlockedAction } from "@/app/actions/unlock";
import { NewPassphraseFields } from "@/components/passkeys/PassphraseFields";
import { UnlockFormMessage } from "@/components/passkeys/UnlockFormMessage";
import { usePasskeyForm } from "@/components/passkeys/usePasskeyForm";
import { buttonClass, Field, inputClass } from "@/components/ui";
import { newPassphraseFieldProblems, newPassphraseInput } from "@/domain/passphrase";
import type { CurrencyOption } from "@/server/currency";

/**
 * Create the family: name, currency, year, and the family passphrase (twice, with the recovery
 * warning). Submitting asks for the passkey so the server can add the creator's passkey wrap.
 */
export function OnboardingForm(props: {
  defaultName: string;
  currencies: CurrencyOption[];
  years: number[];
  defaultYear: number;
}) {
  const t = useTranslations("onboarding");
  const ts = useTranslations("settings");
  const tc = useTranslations("common");
  const { state, onSubmit, busy } = usePasskeyForm(createFamilyUnlockedAction, {
    validate: (form) => {
      const fields = newPassphraseFieldProblems(newPassphraseInput(form));
      return fields ? { status: "error", error: "invalid_input", fields } : null;
    },
  });
  const fields = state.status === "error" ? state.fields : undefined;

  return (
    <form onSubmit={onSubmit} noValidate className="mt-6 flex flex-col gap-4">
      <Field label={t("yourName")} htmlFor="yourName">
        <input
          id="yourName"
          name="yourName"
          required
          maxLength={80}
          autoComplete="name"
          defaultValue={props.defaultName}
          className={inputClass}
        />
      </Field>
      <Field label={t("familyName")} htmlFor="familyName">
        <input
          id="familyName"
          name="familyName"
          required
          maxLength={80}
          placeholder={t("familyNamePlaceholder")}
          className={inputClass}
        />
      </Field>
      <Field label={t("currency")} htmlFor="currency" hint={ts("currencyHint")}>
        <select id="currency" name="currency" defaultValue="USD" className={inputClass}>
          {props.currencies.map((c) => (
            <option key={c.code} value={c.code}>
              {ts("currencyOption", { name: c.name, symbol: c.symbol })}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("year")} htmlFor="year">
        <select id="year" name="year" defaultValue={props.defaultYear} className={inputClass}>
          {props.years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </Field>

      <fieldset className="mt-2 flex flex-col gap-4">
        <legend className="text-lg font-bold">{t("passphraseTitle")}</legend>
        <p className="text-sm text-muted">{t("passphraseIntro")}</p>
        <NewPassphraseFields fields={fields} />
      </fieldset>

      <UnlockFormMessage state={state} />
      <p className="text-sm text-muted">{t("passkeyHint")}</p>
      <button type="submit" disabled={busy} className={buttonClass.primary}>
        {busy ? tc("saving") : t("submit")}
      </button>
    </form>
  );
}
