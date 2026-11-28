"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { acceptInviteAction } from "@/app/actions/family";
import { FormMessage } from "@/components/FormMessage";
import { buttonClass, Field, inputClass } from "@/components/ui";
import { idle } from "@/server/action-state";

export function AcceptInviteForm({ token, defaultName }: { token: string; defaultName: string }) {
  const t = useTranslations("invite");
  const [state, action, pending] = useActionState(acceptInviteAction, idle);

  return (
    <form action={action} className="mt-6 flex flex-col gap-4">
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
      <FormMessage state={state} />
      <button type="submit" disabled={pending} className={buttonClass.primary}>
        {t("accept")}
      </button>
    </form>
  );
}
