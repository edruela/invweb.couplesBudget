output "app_url" {
  description = "The app's public URL (AUTH_URL)."
  value       = local.auth_url
}

output "service_name" {
  value = google_cloud_run_v2_service.app.name
}

output "image_repository" {
  value = "${var.region}-docker.pkg.dev/${var.project_id}/${data.google_artifact_registry_repository.app.repository_id}"
}

output "runtime_service_account" {
  value = google_service_account.runtime.email
}

# Read by the deploy workflow to run `prisma migrate deploy`; never printed.
output "database_url_direct" {
  value     = local.database_url_direct
  sensitive = true
}

output "domain_dns_records" {
  description = "DNS records to create for the custom domain."
  value       = var.custom_domain != "" ? google_cloud_run_domain_mapping.app[0].status[0].resource_records : []
}
