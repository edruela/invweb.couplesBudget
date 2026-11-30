terraform {
  required_version = ">= 1.6"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = ">= 6.0, < 8.0"
    }
    random = {
      source  = "hashicorp/random"
      version = ">= 3.6"
    }
  }

  # State holds secrets (the database URL, AUTH_SECRET). The bucket is private and versioned;
  # only project owners and the environment's CI account can read it.
  backend "gcs" {}
}

provider "google" {
  project = var.project_id
  region  = var.region
}
