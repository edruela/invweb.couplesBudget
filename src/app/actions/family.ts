"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { toActionState, type ActionState } from "@/server/action-state";
import { createFamily, updateFamilySettings } from "@/server/families";
import { acceptInvite, createInvite, revokeInvite } from "@/server/invites";
import { sendMail } from "@/server/mailer";
import { requireSessionUser } from "@/server/session";

export async function createFamilyAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireSessionUser();
  const state = await toActionState(() =>
    createFamily(user.id, {
      familyName: form.get("familyName"),
      yourName: form.get("yourName"),
      currency: form.get("currency"),
      year: form.get("year"),
    }),
  );
  if (state.status === "ok") redirect("/dashboard");
  return state;
}

export async function updateSettingsAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireSessionUser();
  const state = await toActionState(
    () =>
      updateFamilySettings(user.id, {
        name: form.get("name"),
        currency: form.get("currency"),
        language: form.get("language"),
      }),
    "saved",
  );
  if (state.status === "ok") revalidatePath("/", "layout");
  return state;
}

async function appOrigin(): Promise<string> {
  if (process.env.AUTH_URL) return new URL(process.env.AUTH_URL).origin;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export async function inviteAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireSessionUser();
  const t = await getTranslations("email.invite");
  const origin = await appOrigin();
  const state = await toActionState(async () => {
    const invite = await createInvite(user.id, { email: form.get("email") });
    const url = `${origin}/invite/${invite.token}`;
    await sendMail({
      kind: "invite",
      to: invite.email,
      subject: t("subject", { inviter: invite.inviterName }),
      text: t("text", { inviter: invite.inviterName, family: invite.familyName, url }),
      link: url,
    });
  }, "sent");
  if (state.status === "ok") revalidatePath("/settings");
  return state;
}

export async function revokeInviteAction(): Promise<ActionState> {
  const user = await requireSessionUser();
  const state = await toActionState(() => revokeInvite(user.id), "cancelled");
  if (state.status === "ok") revalidatePath("/settings");
  return state;
}

export async function acceptInviteAction(_: ActionState, form: FormData): Promise<ActionState> {
  const token = String(form.get("token") ?? "");
  const user = await requireSessionUser(`/invite/${encodeURIComponent(token)}`);
  const state = await toActionState(() =>
    acceptInvite(user.id, { token, yourName: form.get("yourName") }),
  );
  if (state.status === "ok") redirect("/dashboard");
  return state;
}
