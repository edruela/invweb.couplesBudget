/**
 * Step 1 – each partner's contribution: a monthly amount for the regular bucket and a yearly
 * amount for special projects. Submitting locks it; only the partner's own action locks it.
 */
import { parseAmount, type MinorUnits } from "./money";

export type BudgetYearStatus = "setup" | "planning" | "review" | "approved";
export type CommitmentStatus = "draft" | "submitted";

/** Upper limit per amount: 10 million in the family currency, far above any household. */
export const MAX_COMMITMENT: MinorUnits = 10_000_000_00;

export interface CommitmentAmounts {
  regularMonthly: MinorUnits;
  specialAnnual: MinorUnits;
}

export function commitmentTotals(amounts: CommitmentAmounts) {
  const regularAnnual = amounts.regularMonthly * 12;
  return { regularAnnual, totalAnnual: regularAnnual + amounts.specialAnnual };
}

export type CommitmentRuleError = "commitment_submitted" | "commitment_closed";

/**
 * A partner can change their commitment until they submit it. Once the joint review starts,
 * commitments are only adjusted together in the review.
 */
export function canEditCommitment(input: {
  yearStatus: BudgetYearStatus;
  status: CommitmentStatus | null;
}): { ok: true } | { ok: false; error: CommitmentRuleError } {
  if (input.yearStatus === "review" || input.yearStatus === "approved") {
    return { ok: false, error: "commitment_closed" };
  }
  if (input.status === "submitted") return { ok: false, error: "commitment_submitted" };
  return { ok: true };
}

export type AmountFieldError = "required" | "not_a_number" | "negative" | "too_large";
export type CommitmentField = "regularMonthly" | "specialAnnual";

export type ParsedCommitment =
  | { ok: true; amounts: CommitmentAmounts }
  | { ok: false; fields: Partial<Record<CommitmentField, AmountFieldError>>; bothZero?: boolean };

/**
 * Parses the two amounts typed by the partner. A draft may be incomplete (empty counts as 0);
 * a submitted commitment needs both amounts filled in and at least one above zero.
 */
export function parseCommitment(
  input: { regularMonthly: string; specialAnnual: string },
  options: { currency: string; submit: boolean },
): ParsedCommitment {
  const fields: Partial<Record<CommitmentField, AmountFieldError>> = {};
  const amounts: CommitmentAmounts = { regularMonthly: 0, specialAnnual: 0 };

  for (const field of ["regularMonthly", "specialAnnual"] as const) {
    const raw = input[field].trim();
    if (raw === "") {
      if (options.submit) fields[field] = "required";
      continue;
    }
    const parsed = parseAmount(raw, { currency: options.currency });
    if (!parsed.ok) fields[field] = "not_a_number";
    else if (parsed.minor < 0) fields[field] = "negative";
    else if (parsed.minor > MAX_COMMITMENT) fields[field] = "too_large";
    else amounts[field] = parsed.minor;
  }

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  if (options.submit && amounts.regularMonthly === 0 && amounts.specialAnnual === 0) {
    return { ok: false, fields: {}, bothZero: true };
  }
  return { ok: true, amounts };
}
