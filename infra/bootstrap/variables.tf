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

variable "github_repository" {
  description = "Repository allowed to deploy, as owner/name."
  type        = string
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
