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
  default = "us-east4" # Northern Virginia, next to Neon's AWS US East (N. Virginia)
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
  description = "Optional custom domain, used for AUTH_URL; its Cloud Run domain mapping is created by hand (infra/README.md). Passkeys are bound to the host name: choose it before real users register. Empty uses the run.app URL."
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
