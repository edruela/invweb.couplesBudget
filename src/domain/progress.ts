/**
 * Dashboard progress: the four steps of the budget year and each partner's status.
 * Works only on statuses, never amounts, so it is safe to show both partners at any time.
 */

export type BudgetYearStatus = "setup" | "planning" | "review" | "approved";
export type CommitmentStatus = "none" | "draft" | "submitted";

export interface PartnerFacts {
  commitment: CommitmentStatus;
  boardSubmitted: boolean;
  approved: boolean;
}

export type StepState = "done" | "current" | "upcoming";

export type StepNote =
  | "waitingForImport"
  | "bothSubmitted"
  | "someSubmitted"
  | "notStarted"
  | "inProgress"
  | "opensWhenBothSubmit"
  | "inReview"
  | "approved";

export interface Step {
  number: 1 | 2 | 3 | 4;
  state: StepState;
  note: StepNote;
  /** Number of partners done with the step, for "someSubmitted". */
  count?: number;
}

export type PartnerStage =
  | "notJoined"
  | "notStarted"
  | "committing"
  | "commitmentSubmitted"
  | "planning"
  | "boardSubmitted"
  | "inReview"
  | "approvedReview"
  | "approved";

export function partnerStage(status: BudgetYearStatus, partner: PartnerFacts | null): PartnerStage {
  if (!partner) return "notJoined";
  if (status === "approved") return "approved";
  if (status === "review") return partner.approved ? "approvedReview" : "inReview";
  if (partner.boardSubmitted) return "boardSubmitted";
  if (status === "planning" && partner.commitment === "submitted") return "planning";
  if (partner.commitment === "submitted") return "commitmentSubmitted";
  if (partner.commitment === "draft") return "committing";
  return "notStarted";
}

/**
 * @param partners the family's partners; a missing partner (not joined yet) is null.
 */
export function buildSteps(input: {
  status: BudgetYearStatus;
  expenseCount: number;
  partners: readonly [PartnerFacts | null, PartnerFacts | null];
}): Step[] {
  const { status, expenseCount } = input;
  const joined = input.partners.filter((p): p is PartnerFacts => p !== null);
  const committed = joined.filter((p) => p.commitment === "submitted").length;
  const boards = joined.filter((p) => p.boardSubmitted).length;
  const afterPlanning = status === "review" || status === "approved";

  const step1: Step =
    committed === 2 || afterPlanning
      ? { number: 1, state: "done", note: "bothSubmitted" }
      : {
          number: 1,
          state: "current",
          note: committed > 0 ? "someSubmitted" : "notStarted",
          count: committed,
        };

  let step2: Step;
  if (afterPlanning) step2 = { number: 2, state: "done", note: "bothSubmitted" };
  else if (status === "setup" || expenseCount === 0) {
    step2 = { number: 2, state: "upcoming", note: "waitingForImport" };
  } else if (boards > 0) {
    step2 = { number: 2, state: "current", note: "someSubmitted", count: boards };
  } else step2 = { number: 2, state: "current", note: "inProgress" };

  const step3: Step =
    status === "approved"
      ? { number: 3, state: "done", note: "approved" }
      : status === "review"
        ? { number: 3, state: "current", note: "inReview" }
        : { number: 3, state: "upcoming", note: "opensWhenBothSubmit" };

  const step4: Step =
    status === "approved"
      ? { number: 4, state: "done", note: "approved" }
      : { number: 4, state: "upcoming", note: "notStarted" };

  return [step1, step2, step3, step4];
}
