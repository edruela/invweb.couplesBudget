"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { passphraseStrength } from "@/domain/passphrase";
import { Field, inputClass } from "@/components/ui";

const STRENGTH_KEY = {
  weak: "strengthWeak",
  fair: "strengthFair",
  strong: "strengthStrong",
} as const;

/**
 * Choosing the family passphrase: typed twice, a strength hint, and the "can't be recovered"
 * checkbox. Field problems (codes from passphraseProblem) come from the parent form.
 */
export function NewPassphraseFields({ fields }: { fields?: Record<string, string> }) {
  const t = useTranslations("unlock.passphrase");
  const [value, setValue] = useState("");
  const strength = passphraseStrength(value);
  const problem = fields?.passphrase;
  const confirmProblem = fields?.passphraseConfirm;

  return (
    <>
      <Field
        label={t("label")}
        htmlFor="passphrase"
        hint={
          <span id="passphrase-hint">
            {t("hint")}{" "}
            {value && (
              <span id="passphrase-strength" aria-live="polite" className="font-semibold text-ink">
                {t(STRENGTH_KEY[strength])}
              </span>
            )}
          </span>
        }
      >
        <input
          id="passphrase"
          name="passphrase"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? "passphrase-error passphrase-hint" : "passphrase-hint"}
          className={inputClass}
        />
      </Field>
      {problem && (
        <p id="passphrase-error" className="-mt-2 text-sm font-medium text-over">
          {t(`problems.${problem}`)}
        </p>
      )}
      <Field label={t("confirm")} htmlFor="passphraseConfirm">
        <input
          id="passphraseConfirm"
          name="passphraseConfirm"
          type="password"
          autoComplete="new-password"
          required
          aria-invalid={confirmProblem ? true : undefined}
          aria-describedby={confirmProblem ? "passphrase-confirm-error" : undefined}
          className={inputClass}
        />
      </Field>
      {confirmProblem && (
        <p id="passphrase-confirm-error" className="-mt-2 text-sm font-medium text-over">
          {t(`problems.${confirmProblem}`)}
        </p>
      )}
      <label className="flex min-h-11 items-start gap-3 text-sm">
        <input
          type="checkbox"
          name="understood"
          required
          aria-invalid={fields?.understood ? true : undefined}
          aria-describedby={fields?.understood ? "understood-error" : undefined}
          className="mt-0.5 size-6 flex-none accent-partner-a"
        />
        <span className="pt-0.5 font-medium">{t("understood")}</span>
      </label>
      {fields?.understood && (
        <p id="understood-error" className="-mt-2 text-sm font-medium text-over">
          {t("understoodRequired")}
        </p>
      )}
    </>
  );
}

/** Entering the existing family passphrase (joining, or a new device). */
export function PassphraseField({ problem }: { problem?: string }) {
  const t = useTranslations("unlock.passphrase");
  return (
    <>
      <Field label={t("label")} htmlFor="passphrase">
        <input
          id="passphrase"
          name="passphrase"
          type="password"
          autoComplete="current-password"
          required
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? "passphrase-error" : undefined}
          className={inputClass}
        />
      </Field>
      {problem && (
        <p id="passphrase-error" className="-mt-2 text-sm font-medium text-over">
          {t(`problems.${problem}`)}
        </p>
      )}
    </>
  );
}
