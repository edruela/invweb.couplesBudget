"use server";

import { revalidatePath } from "next/cache";
import { toActionState, type ActionState } from "@/server/action-state";
import { reopenBudget } from "@/server/final";
import { requireSignedInActor } from "@/server/session";

/** Either partner reopens the approved budget: back to the joint review, approvals cleared. */
export async function reopenBudgetAction(): Promise<ActionState> {
  const actor = await requireSignedInActor();
  const state = await toActionState(() => reopenBudget(actor));
  if (state.status === "ok") revalidatePath("/", "layout");
  return state;
}
