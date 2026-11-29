locals {
  # Cloud Run's deterministic URL, known before the service exists (AUTH_URL needs it).
  run_url  = "https://${var.service_name}-${data.google_project.this.number}.${var.region}.run.app"
  auth_url = var.custom_domain != "" ? "https://${var.custom_domain}" : local.run_url

  # The app at runtime: encrypt/decrypt with one KMS key and read its own secrets. Nothing
  # else. Created by infra/bootstrap; this stack grants its permissions. Built from its
  # address because CI has no permission to read service accounts.
  runtime_sa_email  = "couples-budget-run@${var.project_id}.iam.gserviceaccount.com"
  runtime_sa_member = "serviceAccount:${local.runtime_sa_email}"
}

data "google_project" "this" {
  project_id = var.project_id
}

# Created by infra/bootstrap.
data "google_artifact_registry_repository" "app" {
  repository_id = "couples-budget"
  location      = var.region
}
