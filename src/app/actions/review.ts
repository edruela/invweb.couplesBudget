"use server";

import { revalidatePath } from "next/cache";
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
import { requireSessionUser } from "@/server/session";

/**
 * Joint review actions. Inputs are plain objects validated by the service (never trusted here),
 * and every successful change refreshes the page so the totals update.
 */
async function run(service: (userId: string) => Promise<unknown>): Promise<ActionState> {
  const user = await requireSessionUser();
  const state = await toActionState(() => service(user.id));
  if (state.status === "ok") revalidatePath("/", "layout");
  return state;
}

export async function assignExpenseAction(input: unknown) {
  return run((userId) => assignExpense(userId, input));
}

export async function editExpenseAmountAction(input: unknown) {
  return run((userId) => editExpenseAmount(userId, input));
}

export async function removeExpenseAction(input: unknown) {
  return run((userId) => removeExpense(userId, input));
}

export async function restoreExpenseAction(input: unknown) {
  return run((userId) => restoreExpense(userId, input));
}

export async function addReviewExpenseAction(input: unknown) {
  return run((userId) => addReviewExpense(userId, input));
}

export async function setRolloverAction(input: unknown) {
  return run((userId) => setRollover(userId, input));
}

export async function adjustCommitmentAction(input: unknown) {
  return run((userId) => adjustCommitment(userId, input));
}

export async function approveBudgetAction() {
  return run((userId) => approveBudget(userId));
}

export async function withdrawApprovalAction() {
  return run((userId) => withdrawApproval(userId));
}
