resource "google_cloud_run_v2_service" "app" {
  name                = var.service_name
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = true

  template {
    service_account                  = google_service_account.runtime.email
    max_instance_request_concurrency = 40
    timeout                          = "60s"

    scaling {
      min_instance_count = 0 # scale to zero: no cost while nobody uses the app
      max_instance_count = var.max_instances
    }

    containers {
      image = var.image

      ports {
        container_port = 8080
      }

      resources {
        # 1 GiB: each Argon2id passphrase check uses 64 MiB.
        limits = {
          cpu    = "1"
          memory = "1Gi"
        }
        cpu_idle          = true # request-based billing
        startup_cpu_boost = true
      }

      env {
        name  = "AUTH_URL"
        value = local.auth_url
      }
      env {
        name  = "AUTH_TRUST_HOST"
        value = "true"
      }
      env {
        name  = "EMAIL_FROM"
        value = var.email_from
      }
      env {
        name  = "KEY_PROVIDER"
        value = "gcp-kms"
      }
      env {
        name  = "GCP_KMS_KEY_NAME"
        value = google_kms_crypto_key.family_keys.id
      }

      env {
        name = "DATABASE_URL"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.runtime["database-url"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "AUTH_SECRET"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.runtime["auth-secret"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "EMAIL_SERVER"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.runtime["email-server"].secret_id
            version = "latest"
          }
        }
      }
    }
  }

  lifecycle {
    # GitHub Actions deploys new images; Terraform owns everything else.
    ignore_changes = [
      template[0].containers[0].image,
      client,
      client_version,
    ]
  }

  depends_on = [
    google_secret_manager_secret_version.runtime,
    google_secret_manager_secret_iam_member.runtime,
    google_kms_crypto_key_iam_member.runtime,
  ]
}

# A public web app: anyone may call it; the app does its own authentication.
resource "google_cloud_run_v2_service_iam_member" "public" {
  name     = google_cloud_run_v2_service.app.name
  location = var.region
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# Optional custom domain. The domain must first be verified for the account running Terraform
# (Google Search Console); then create the DNS records from the `domain_dns_records` output.
resource "google_cloud_run_domain_mapping" "app" {
  count    = var.custom_domain != "" ? 1 : 0
  name     = var.custom_domain
  location = var.region

  metadata {
    namespace = var.project_id
  }

  spec {
    route_name = google_cloud_run_v2_service.app.name
  }
}
