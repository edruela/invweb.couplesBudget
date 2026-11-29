"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { createFamilyAction } from "@/app/actions/family";
import { FormMessage } from "@/components/FormMessage";
import { buttonClass, Field, inputClass } from "@/components/ui";
import { idle } from "@/server/action-state";
import type { CurrencyOption } from "@/server/currency";

export function OnboardingForm(props: {
  defaultName: string;
  currencies: CurrencyOption[];
  years: number[];
  defaultYear: number;
}) {
  const t = useTranslations("onboarding");
  const ts = useTranslations("settings");
  const [state, action, pending] = useActionState(createFamilyAction, idle);

  return (
    <form action={action} className="mt-6 flex flex-col gap-4">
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
      <FormMessage state={state} />
      <button type="submit" disabled={pending} className={buttonClass.primary}>
        {t("submit")}
      </button>
    </form>
  );
}
