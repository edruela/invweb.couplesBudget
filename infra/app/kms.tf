# Wraps the app key and every family key (docs/encryption.md, docs/key-providers.md).
# Losing this key makes every row and every backup unreadable: it can't be destroyed by Terraform,
# and KMS itself keeps destroyed versions recoverable for 30 days.

resource "google_kms_key_ring" "app" {
  name     = "couples-budget"
  location = var.region
}

resource "google_kms_crypto_key" "family_keys" {
  name            = "family-keys"
  key_ring        = google_kms_key_ring.app.id
  purpose         = "ENCRYPT_DECRYPT"
  rotation_period = "7776000s" # 90 days; old versions stay available for decryption

  destroy_scheduled_duration = "2592000s" # 30 days

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_kms_crypto_key_iam_member" "runtime" {
  crypto_key_id = google_kms_crypto_key.family_keys.id
  role          = "roles/cloudkms.cryptoKeyEncrypterDecrypter"
  member        = google_service_account.runtime.member
}
