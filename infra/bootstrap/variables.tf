variable "environment" {
  description = "dev or prod. Must match the GitHub environment name."
  type        = string
  validation {
    condition     = contains(["dev", "prod"], var.environment)
    error_message = "environment must be dev or prod."
  }
}

variable "project_id" {
  description = "GCP project for this environment (one project per environment)."
  type        = string
}

variable "region" {
  description = "GCP region. Keep it close to the Neon region."
  type        = string
  default     = "us-east4"
}

variable "state_bucket" {
  description = "GCS bucket holding Terraform state for this environment."
  type        = string
}

variable "github_repository_id" {
  description = "Numeric id of the repository allowed to deploy: gh api repos/OWNER/NAME --jq .id"
  type        = string

  validation {
    condition     = can(regex("^[0-9]+$", var.github_repository_id))
    error_message = "Use the numeric repository id, not owner/name."
  }
}

variable "github_owner_id" {
  description = "Numeric id of the repository's owner: gh api repos/OWNER/NAME --jq .owner.id"
  type        = string

  validation {
    condition     = can(regex("^[0-9]+$", var.github_owner_id))
    error_message = "Use the numeric owner id, not a login."
  }
}

variable "billing_account" {
  description = "Billing account id for the budget alert. Empty skips the budget."
  type        = string
  default     = ""
}

variable "monthly_budget_usd" {
  type    = number
  default = 5
}
