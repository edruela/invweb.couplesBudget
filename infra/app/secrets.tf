resource "random_password" "auth_secret" {
  length  = 48
  special = false
}

locals {
  # Secret Manager id => value, mounted into Cloud Run as environment variables.
  runtime_secrets = {
    "database-url" = local.database_url
    "auth-secret"  = random_password.auth_secret.result
    "email-server" = var.email_server
  }
}

resource "google_secret_manager_secret" "runtime" {
  for_each  = local.runtime_secrets
  secret_id = each.key
  replication {
    auto {}
  }
}

resource "google_secret_manager_secret_version" "runtime" {
  for_each    = local.runtime_secrets
  secret      = google_secret_manager_secret.runtime[each.key].id
  secret_data = each.value
}

resource "google_secret_manager_secret_iam_member" "runtime" {
  for_each  = local.runtime_secrets
  secret_id = google_secret_manager_secret.runtime[each.key].id
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.runtime.member
}
