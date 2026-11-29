"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { inviteAction, revokeInviteAction } from "@/app/actions/family";
import { FormMessage } from "@/components/FormMessage";
import { buttonClass, Field, inputClass } from "@/components/ui";
import { idle, type ActionState } from "@/server/action-state";

export function InviteSection({
  openInvite,
}: {
  openInvite: { email: string; expires: string } | null;
}) {
  const t = useTranslations("settings");
  // One form, two buttons: "intent" tells the action which one was pressed.
  const [state, action, pending] = useActionState(
    (prev: ActionState, form: FormData) =>
      form.get("intent") === "cancel" ? revokeInviteAction() : inviteAction(prev, form),
    idle,
  );

  return (
    <div className="mt-4 flex flex-col gap-4 rounded-xl bg-canvas p-4">
      <div>
        <h3 className="font-semibold">{t("inviteTitle")}</h3>
        {openInvite ? (
          <p className="mt-1 flex flex-col text-sm text-muted">
            <span>{t("inviteSent", { email: openInvite.email })}</span>
            <span>{t("inviteExpires", { date: openInvite.expires })}</span>
          </p>
        ) : (
          <p className="mt-1 text-sm text-muted">{t("inviteIntro")}</p>
        )}
      </div>
      <form action={action} className="flex flex-col gap-3">
        <Field label={t("inviteEmail")} htmlFor="invite-email">
          <input
            id="invite-email"
            name="email"
            type="email"
            required
            autoComplete="off"
            defaultValue={openInvite?.email ?? ""}
            className={inputClass}
          />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            name="intent"
            value="send"
            disabled={pending}
            className={buttonClass.primary}
          >
            {openInvite ? t("inviteResend") : t("inviteSubmit")}
          </button>
          {openInvite && (
            <button
              type="submit"
              name="intent"
              value="cancel"
              formNoValidate
              disabled={pending}
              className={buttonClass.secondary}
            >
              {t("inviteCancel")}
            </button>
          )}
        </div>
        <FormMessage
          state={state}
          success={
            state.status === "ok" && state.message === "cancelled"
              ? t("inviteCancelled")
              : t("inviteSent", { email: openInvite?.email ?? "" })
          }
        />
      </form>
    </div>
  );
}
