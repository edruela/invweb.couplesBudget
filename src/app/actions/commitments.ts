"use server";

import { revalidatePath } from "next/cache";
import { toActionState, type ActionState } from "@/server/action-state";
import { saveCommitment } from "@/server/commitments";
import { requireSessionUser } from "@/server/session";

export async function saveCommitmentAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireSessionUser();
  const intent = form.get("intent") === "submit" ? "submit" : "draft";
  const state = await toActionState(
    () =>
      saveCommitment(user.id, {
        regularMonthly: String(form.get("regularMonthly") ?? ""),
        specialAnnual: String(form.get("specialAnnual") ?? ""),
        intent,
      }),
    intent,
  );
  if (state.status === "ok") revalidatePath("/", "layout");
  return state;
}
