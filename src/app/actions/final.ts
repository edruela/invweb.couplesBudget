"use server";

import { revalidatePath } from "next/cache";
import { toActionState, type ActionState } from "@/server/action-state";
import { reopenBudget } from "@/server/final";
import { requireSessionUser } from "@/server/session";

/** Either partner reopens the approved budget: back to the joint review, approvals cleared. */
export async function reopenBudgetAction(): Promise<ActionState> {
  const user = await requireSessionUser();
  const state = await toActionState(() => reopenBudget(user.id));
  if (state.status === "ok") revalidatePath("/", "layout");
  return state;
}
