# Neon Free plan: scales to zero after 5 idle minutes, 100 CU-hours and 0.5 GB per project.
# When the CU-hours run out Neon suspends compute until next month, so keep max CU at 0.25 and
# watch usage in the Neon console.

resource "neon_project" "db" {
  name                      = "couples-budget-${var.environment}"
  region_id                 = var.neon_region
  pg_version                = 17
  history_retention_seconds = var.neon_history_retention_seconds

  org_id                   = var.neon_org_id != "" ? var.neon_org_id : null
  autoscaling_limit_min_cu = 0.25
  autoscaling_limit_max_cu = var.neon_max_cu
  store_password           = "yes" # needed to build the connection strings below

  branch {
    name          = "main"
    database_name = "couples_budget"
    role_name     = "couples_budget"
  }

  lifecycle {
    prevent_destroy = true
  }
}

locals {
  db_credentials = "${urlencode(neon_project.db.database_user)}:${urlencode(neon_project.db.database_password)}"
  # Pooled (PgBouncer, transaction mode) for the app; direct for `prisma migrate deploy`.
  database_url        = "postgresql://${local.db_credentials}@${neon_project.db.database_host_pooler}/${neon_project.db.database_name}?sslmode=require&connect_timeout=15"
  database_url_direct = "postgresql://${local.db_credentials}@${neon_project.db.database_host}/${neon_project.db.database_name}?sslmode=require&connect_timeout=15"
}
