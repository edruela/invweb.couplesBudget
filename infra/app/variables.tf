# Applied by GitHub Actions (.github/workflows/deploy-environment.yml). Every value comes from
# the GitHub environment's variables and secrets as TF_VAR_*; see infra/README.md.

variable "environment" {
  description = "dev or prod (the GitHub environment name)."
  type        = string
  validation {
    condition     = contains(["dev", "prod"], var.environment)
    error_message = "environment must be dev or prod."
  }
}

variable "project_id" {
  type = string
}

variable "region" {
  type    = string
  default = "us-east4" # Northern Virginia, next to Neon's aws-us-east-1
}

variable "neon_region" {
  type    = string
  default = "aws-us-east-1"
}

variable "neon_org_id" {
  description = "Neon organization id (org-...). Required when the API key can see more than one organization."
  type        = string
  default     = ""
}

variable "neon_max_cu" {
  description = "Neon autoscaling maximum. 0.25 CU keeps the Free plan's 100 CU-hours enough for ~13 awake hours a day."
  type        = number
  default     = 0.25
}

variable "neon_history_retention_seconds" {
  description = "Point-in-time restore window. The Neon Free plan allows at most 6 hours."
  type        = number
  default     = 21600
}

variable "service_name" {
  type    = string
  default = "couples-budget"
}

variable "max_instances" {
  description = "Cloud Run maximum instances. Caps cost and database connections."
  type        = number
  default     = 2
}

variable "custom_domain" {
  description = "Optional custom domain. Passkeys are bound to the host name: choose it before real users register. Empty uses the run.app URL."
  type        = string
  default     = ""
}

variable "email_from" {
  description = "Sender for magic-link and invite emails."
  type        = string
}

variable "email_server" {
  description = "SMTP URL for nodemailer, e.g. smtps://user:pass@smtp.example.com:465."
  type        = string
  sensitive   = true
}

variable "image" {
  description = "Image for the service's first revision only. The deploy workflow rolls out new images with gcloud, and Terraform ignores the image after creation."
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}
