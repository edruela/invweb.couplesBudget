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

  # What the app stack (infra/app) manages, and nothing more. No project IAM admin and no
  # service account admin: the CI identity can't grant itself new roles or impersonate other
  # accounts. It may act as the runtime account only (below).
  ci_project_roles = toset([
    "roles/browser",             # read the project (number, metadata)
    "roles/run.admin",           # service, public invoker binding, domain mapping
    "roles/cloudkms.admin",      # key ring, key and its IAM (not encrypt/decrypt)
    "roles/secretmanager.admin", # runtime secrets and their IAM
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

# The app at runtime. Its permissions (one KMS key, its own secrets) are granted on those
# resources in infra/app. It lives here so CI needs no rights to create or manage accounts.
resource "google_service_account" "runtime" {
  account_id   = "couples-budget-run"
  display_name = "Couples Budget (Cloud Run runtime)"
  depends_on   = [google_project_service.this]
}

# Deploy Cloud Run revisions that run as the runtime account, and only that one.
resource "google_service_account_iam_member" "ci_act_as_runtime" {
  service_account_id = google_service_account.runtime.name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.ci.member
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
