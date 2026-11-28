import type { BoardRuleError } from "@/domain/board";
import type { CommitmentRuleError } from "@/domain/commitment";
import type { FamilyRuleError } from "@/domain/family";

export type ServiceErrorCode =
  | FamilyRuleError
  | CommitmentRuleError
  | BoardRuleError
  | "not_member"
  | "invalid_input"
  | "no_budget_year"
  | "import_closed"
  | "review_closed"
  | "expense_not_found"
  | "expense_not_active"
  | "expense_exists"
  | "partner_missing"
  | "budget_not_approved"
  // Family encryption (docs/encryption.md)
  | "family_locked"
  | "wrong_passphrase"
  | "unlock_locked"
  | "passphrase_too_weak";

/** An expected failure the UI turns into a translated message (`errors.<code>`). */
export class ServiceError extends Error {
  constructor(
    readonly code: ServiceErrorCode,
    /** Field-level problems for forms: field name → problem code. */
    readonly fields?: Record<string, string>,
  ) {
    super(code);
    this.name = "ServiceError";
  }
}
