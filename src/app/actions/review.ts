"use server";

import { revalidatePath } from "next/cache";
import type { Actor } from "@/server/crypto";
import { toActionState, type ActionState } from "@/server/action-state";
import {
  addReviewExpense,
  adjustCommitment,
  approveBudget,
  assignExpense,
  editExpenseAmount,
  removeExpense,
  restoreExpense,
  setRollover,
  withdrawApproval,
} from "@/server/review";
import { requireSignedInActor } from "@/server/session";

/**
 * Joint review actions. Inputs are plain objects validated by the service (never trusted here),
 * and every successful change refreshes the page so the totals update.
 */
async function run(service: (actor: Actor) => Promise<unknown>): Promise<ActionState> {
  const actor = await requireSignedInActor();
  const state = await toActionState(() => service(actor));
  if (state.status === "ok") revalidatePath("/", "layout");
  return state;
}

export async function assignExpenseAction(input: unknown) {
  return run((actor) => assignExpense(actor, input));
}

export async function editExpenseAmountAction(input: unknown) {
  return run((actor) => editExpenseAmount(actor, input));
}

export async function removeExpenseAction(input: unknown) {
  return run((actor) => removeExpense(actor, input));
}

export async function restoreExpenseAction(input: unknown) {
  return run((actor) => restoreExpense(actor, input));
}

export async function addReviewExpenseAction(input: unknown) {
  return run((actor) => addReviewExpense(actor, input));
}

export async function setRolloverAction(input: unknown) {
  return run((actor) => setRollover(actor, input));
}

export async function adjustCommitmentAction(input: unknown) {
  return run((actor) => adjustCommitment(actor, input));
}

export async function approveBudgetAction() {
  return run((actor) => approveBudget(actor));
}

export async function withdrawApprovalAction() {
  return run((actor) => withdrawApproval(actor));
}
