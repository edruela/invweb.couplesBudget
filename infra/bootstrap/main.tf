# One-time, per environment, run by a project owner from a workstation (infra/README.md).
# Creates what GitHub Actions needs before it can run the app stack: APIs, the image
# repository, the CI identity and its permissions, and the budget alert.

locals {
  services = toset(concat([
    "artifactregistry.googleapis.com",
    "cloudkms.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
    "sts.googleapis.com",
  ], var.billing_account != "" ? ["billingbudgets.googleapis.com"] : []))

  # What the app stack (infra/app) manages, and nothing more. No project IAM admin: the CI
  # identity can't grant itself new project roles.
  ci_project_roles = toset([
    "roles/browser",                 # read the project (number, metadata)
    "roles/run.admin",               # service, public invoker binding, domain mapping
    "roles/cloudkms.admin",          # key ring, key and its IAM (not encrypt/decrypt)
    "roles/secretmanager.admin",     # runtime secrets and their IAM
    "roles/iam.serviceAccountAdmin", # the runtime service account
    "roles/iam.serviceAccountUser",  # deploy revisions that run as it
  ])
}

data "google_project" "this" {
  project_id = var.project_id
}

resource "google_project_service" "this" {
  for_each           = local.services
  service            = each.value
  disable_on_destroy = false
}

resource "google_artifact_registry_repository" "app" {
  repository_id = "couples-budget"
  location      = var.region
  format        = "DOCKER"
  description   = "Couples Budget images"

  # Stay inside the 0.5 GB free storage: keep the 5 newest images, delete others after a week.
  cleanup_policy_dry_run = false
  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"
    most_recent_versions {
      keep_count = 5
    }
  }
  cleanup_policies {
    id     = "delete-old"
    action = "DELETE"
    condition {
      older_than = "604800s"
    }
  }

  depends_on = [google_project_service.this]
}

resource "google_service_account" "ci" {
  account_id   = "github-${var.environment}"
  display_name = "GitHub Actions (${var.environment})"
  depends_on   = [google_project_service.this]
}

resource "google_project_iam_member" "ci" {
  for_each = local.ci_project_roles
  project  = var.project_id
  role     = each.value
  member   = google_service_account.ci.member
}

resource "google_artifact_registry_repository_iam_member" "ci_push" {
  repository = google_artifact_registry_repository.app.name
  location   = var.region
  role       = "roles/artifactregistry.writer"
  member     = google_service_account.ci.member
}

resource "google_storage_bucket_iam_member" "ci_state" {
  bucket = var.state_bucket
  role   = "roles/storage.objectAdmin"
  member = google_service_account.ci.member
}
