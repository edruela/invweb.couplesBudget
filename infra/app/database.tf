# The database is a Neon project created by hand in the Neon console (Free plan: scales to zero
# after 5 idle minutes, 100 CU-hours and 0.5 GB per project). Terraform doesn't manage it: it only
# takes its connection string from the DATABASE_URL secret. Keep the compute at 0.25 CU and watch
# usage in the Neon console.

variable "database_url" {
  description = "Postgres connection string from the Neon console (pooled or direct; both work)."
  type        = string
  sensitive   = true
  validation {
    condition     = can(regex("^postgres(ql)?://[^@/]+@[^/]+/[^?]+", var.database_url))
    error_message = "database_url must be a postgresql://user:password@host/database connection string."
  }
  validation {
    # The database is reached over the internet: never without TLS.
    condition     = can(regex("[?&]sslmode=(require|verify-ca|verify-full)(&|$)", var.database_url))
    error_message = "database_url must include sslmode=require (Neon's connection strings do)."
  }
}

locals {
  # Neon names a compute's pooled host `<endpoint>-pooler.<region>…` and its direct host
  # `<endpoint>.<region>…`. The app uses the pooled one (PgBouncer, transaction mode) and
  # `prisma migrate deploy` the direct one, so derive both from whichever was pasted. Hosts that
  # aren't Neon endpoints are used as given for both.
  database_url        = replace(var.database_url, "/@(ep-[^.@/]+?)(-pooler)?\\./", "@$1-pooler.")
  database_url_direct = replace(var.database_url, "/@(ep-[^.@/]+?)-pooler\\./", "@$1.")
}
