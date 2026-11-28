# Key providers

The key provider wraps (encrypts) the app key and every family key's inner wrap
(`docs/encryption.md`). The master key never leaves the provider. `KEY_PROVIDER` picks the
provider for **new** wraps; each wrap records its provider, so unwrapping keeps working after a
switch as long as the old provider is still configured.

| `KEY_PROVIDER` | Code | Settings |
| --- | --- | --- |
| `local` (default) | `src/server/crypto/providers/local.ts` | `LOCAL_KEY_PROVIDER_KEY` or `LOCAL_KEY_PROVIDER_FILE` |
| `gcp-kms` | `src/server/crypto/providers/gcp-kms.ts` | `GCP_KMS_KEY_NAME` + application default credentials |
| `aws-kms` | `src/server/crypto/providers/aws-kms.ts` | `AWS_KMS_KEY_ID` + standard AWS credentials |

Every wrap carries its context (`purpose` = `family-key` or `app-key`, and the `familyId`): as
AES-GCM additional data (`local`), KMS additional authenticated data (`gcp-kms`) or KMS
EncryptionContext (`aws-kms`). A wrapped key can't be unwrapped as another family's.

## local

For development, tests and single-server installs. A 32-byte master key, base64:

```sh
openssl rand -base64 32          # put it in LOCAL_KEY_PROVIDER_KEY
# or keep it in a file only the app can read:
openssl rand 32 > /etc/couples-budget/master.key && chmod 400 /etc/couples-budget/master.key
# LOCAL_KEY_PROVIDER_FILE=/etc/couples-budget/master.key
```

Back it up separately from the database. Losing or changing it makes all data unreadable.
A wrap records a fingerprint of the key that made it, so a wrong key fails with a clear error.

## Google Cloud KMS (`gcp-kms`)

```sh
gcloud kms keyrings create couples-budget --location europe-west1
gcloud kms keys create family-keys --keyring couples-budget --location europe-west1 \
  --purpose encryption --rotation-period 90d --next-rotation-time "$(date -u -d '+90 days' +%FT%TZ)"
# Let the app's service account encrypt and decrypt with it (and nothing else):
gcloud kms keys add-iam-policy-binding family-keys --keyring couples-budget \
  --location europe-west1 \
  --member serviceAccount:couples-budget@PROJECT.iam.gserviceaccount.com \
  --role roles/cloudkms.cryptoKeyEncrypterDecrypter
```

```sh
KEY_PROVIDER=gcp-kms
GCP_KMS_KEY_NAME=projects/PROJECT/locations/europe-west1/keyRings/couples-budget/cryptoKeys/family-keys
# Credentials: application default credentials (the service account on Cloud Run/GKE/GCE, or
# GOOGLE_APPLICATION_CREDENTIALS=/path/key.json elsewhere; `gcloud auth application-default login` locally).
```

Wraps record the key version that encrypted them; decrypt calls go to the crypto key, so rotated
versions keep working (don't destroy old versions while wraps use them).

## AWS KMS (`aws-kms`)

```sh
aws kms create-key --description "Couples Budget family keys" \
  --key-usage ENCRYPT_DECRYPT --key-spec SYMMETRIC_DEFAULT
aws kms create-alias --alias-name alias/couples-budget --target-key-id <KeyId from above>
aws kms enable-key-rotation --key-id <KeyId>
```

Give the app's role only `kms:Encrypt` and `kms:Decrypt` on that key, for example:

```json
{
  "Effect": "Allow",
  "Action": ["kms:Encrypt", "kms:Decrypt"],
  "Resource": "arn:aws:kms:eu-west-1:ACCOUNT:key/KEY-ID",
  "Condition": { "StringEquals": { "kms:EncryptionContext:app": "couples-budget" } }
}
```

```sh
KEY_PROVIDER=aws-kms
AWS_KMS_KEY_ID=alias/couples-budget      # or the key id / ARN
AWS_REGION=eu-west-1                     # plus the usual AWS credentials (role, profile, env)
```

Wraps record the key ARN; CloudTrail logs every unwrap with its encryption context
(`app`, `purpose`, `familyId`).

## Adding a provider

1. Add `src/server/crypto/providers/<id>.ts` implementing `KeyProvider` (`wrap`/`unwrap`, binding
   the `KeyContext`), with a `…FromEnv(env)` factory.
2. Register it in `FACTORIES` in `src/server/crypto/providers/index.ts`.
3. Unit-test it against a mocked client (see `providers.test.ts`), and document its settings here
   and in `.env.example`.

Switching providers changes only new wraps. Existing family wraps are not re-wrapped
automatically; keep the old provider configured, or re-wrap with a one-off script.
