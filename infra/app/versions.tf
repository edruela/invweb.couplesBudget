terraform {
  required_version = ">= 1.6"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = ">= 6.0, < 8.0"
    }
    neon = {
      source  = "kislerdm/neon"
      version = ">= 0.9"
    }
    random = {
      source  = "hashicorp/random"
      version = ">= 3.6"
    }
  }

  # State holds secrets (database password, AUTH_SECRET). The bucket is private and versioned;
  # only project owners and the environment's CI account can read it.
  backend "gcs" {}
}

provider "google" {
  project = var.project_id
  region  = var.region
}

# Authenticates with the NEON_API_KEY environment variable (GitHub environment secret).
provider "neon" {}
