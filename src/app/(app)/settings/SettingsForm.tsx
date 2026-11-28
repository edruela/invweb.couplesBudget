"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { updateSettingsAction } from "@/app/actions/family";
import { FormMessage } from "@/components/FormMessage";
import { buttonClass, Field, inputClass } from "@/components/ui";
import { formatMoney } from "@/domain/money";
import { idle } from "@/server/action-state";
import type { CurrencyOption } from "@/server/currency";

interface Option {
  code: string;
  label: string;
}

export function SettingsForm(props: {
  name: string;
  currency: string;
  language: string;
  currencies: CurrencyOption[];
  languages: Option[];
  upcoming: Option[];
}) {
  const t = useTranslations("settings");
  const [state, action, pending] = useActionState(updateSettingsAction, idle);
  const [currency, setCurrency] = useState(props.currency);
  const [dirty, setDirty] = useState(false);
  const sample = formatMoney(123450, { currency, language: props.language });

  return (
    <form action={action} onChange={() => setDirty(true)} className="mt-4 flex flex-col gap-4">
      <Field label={t("familyName")} htmlFor="name">
        <input
          id="name"
          name="name"
          required
          maxLength={80}
          defaultValue={props.name}
          className={inputClass}
        />
      </Field>
      <Field
        label={t("currency")}
        htmlFor="currency"
        hint={
          <>
            {t("example", { sample })}
            <br />
            {t("currencyHint")}
          </>
        }
      >
        <select
          id="currency"
          name="currency"
          value={currency}
          onChange={(e) => setCurrency(e.target.value)}
          className={inputClass}
        >
          {props.currencies.map((c) => (
            <option key={c.code} value={c.code}>
              {t("currencyOption", { name: c.name, symbol: c.symbol })}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("language")} htmlFor="language" hint={t("languageHint")}>
        <select id="language" name="language" defaultValue={props.language} className={inputClass}>
          {props.languages.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
          {props.upcoming.map((l) => (
            <option key={l.code} value={l.code} disabled>
              {l.label}
            </option>
          ))}
        </select>
      </Field>
      <div className="flex flex-wrap items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          onClick={() => setDirty(false)}
          className={buttonClass.primary}
        >
          {t("save")}
        </button>
        <FormMessage state={dirty ? idle : state} success={t("saved")} />
      </div>
    </form>
  );
}
