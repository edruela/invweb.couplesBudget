# Deployment: Google Cloud Run + Neon

Two environments, each with its own GCP project, Neon project, KMS key and secrets:

| Environment | Deployed when                                                          | GitHub environment |
| ----------- | ---------------------------------------------------------------------- | ------------------ |
| **dev**     | every push to `main` (trunk), after CI passes                          | `dev`              |
| **prod**    | a GitHub release is **published** (not a pre-release), after CI passes | `prod`             |

```
GitHub Actions (OIDC, no keys) ──► Terraform (infra/app) ──► build image ──► scan image ──► push image ──► prisma migrate deploy ──► gcloud run deploy

Users ──HTTPS──► Cloud Run (scales to 0) ──TLS──► Neon Postgres (Free, scales to 0)
                      │
                      └──► Cloud KMS (wraps family keys)   └──► SMTP provider (magic links)
```

Expected cost per environment: about **$0.06/month** (the KMS key version) while Cloud Run stays in
its free tier and Neon in its Free plan (100 CU-hours a month at 0.25 CU, about 13 awake hours a
day). When Neon's CU-hours run out it suspends the database until the next month: watch usage in
the Neon console, and upgrade to Launch if you get close.

## Layout

| Folder            | Applied by                                                    | What it manages                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `infra/bootstrap` | a project owner, **once per environment**, from a workstation | APIs, Artifact Registry, the GitHub Actions and runtime service accounts and their roles, Workload Identity Federation, budget alert                               |
| `infra/app`       | **GitHub Actions** on every deploy                            | KMS key ring and key, the runtime account's permissions, Secret Manager secrets (including the Neon connection string), Cloud Run service, optional domain mapping |

Every setting for `infra/app` comes from the GitHub environment's variables and secrets (below).
Terraform state lives in a private, versioned GCS bucket per environment. It contains secrets (the
database password and `AUTH_SECRET`), so only project owners and that environment's CI account
can read it.

## One-time setup (repeat for `dev` and `prod`)

You need `gcloud` and `terraform` (≥ 1.6), and to be Owner of the GCP project.

1. **GCP project**: create one per environment (for example `couples-budget-dev`,
   `couples-budget-prod`) and link a billing account.

2. **State bucket** (versioned, no public access):

   ```sh
   ENV=dev PROJECT=couples-budget-dev REGION=us-east4
   gcloud storage buckets create gs://$PROJECT-tfstate --project $PROJECT --location $REGION \
     --uniform-bucket-level-access --public-access-prevention
   gcloud storage buckets update gs://$PROJECT-tfstate --versioning
   ```

3. **Bootstrap**:

   ```sh
   gcloud auth application-default login
   cd infra/bootstrap
   cp bootstrap.tfvars.example $ENV.tfvars      # edit: project, bucket, repository ids, billing account
   terraform init -reconfigure -backend-config="bucket=$PROJECT-tfstate" -backend-config="prefix=bootstrap"
   terraform apply -var-file=$ENV.tfvars
   ```

   The outputs are the GitHub variables for step 6. The budget alert (optional) needs the
   _Billing Account Costs Manager_ role on the billing account.

4. **Neon**: create one project per environment in the Neon console (for example
   `couples-budget-dev` and `couples-budget-prod`), so dev and prod never share a database:
   - Region: **AWS US East (N. Virginia)**, next to `us-east4`. Postgres 17.
   - Compute: keep the maximum at **0.25 CU** so the Free plan's CU-hours last the month.
   - Copy the project's **connection string** (Connect → the `postgresql://…` URL). Pooled or
     direct both work: Terraform derives the pooled address for the app and the direct one for
     migrations. Terraform doesn't create or manage the Neon project, so it isn't protected from
     deletion by Terraform: don't delete it in the console.

5. **Email (Amazon SES)**: magic links and invites go out through SES over SMTP. In the SES
   console, in one region (for example `us-east-1`):
   - **Verified identities → Create identity → Domain**: the domain in `EMAIL_FROM`. Add the
     three DKIM CNAME records it shows to your DNS, and a DMARC record
     (`_dmarc` TXT `v=DMARC1; p=none;`). Wait until the identity shows _Verified_.
   - **Production access**: new SES accounts are in the sandbox and can only send to verified
     addresses. For dev you can verify your own test addresses; before real users sign in,
     request production access (Account dashboard → Request production access).
   - **SMTP settings → Create SMTP credentials**: this creates an IAM user that can only send
     email and shows an SMTP user name and password once. They aren't the IAM access keys.
   - Build the URL: `smtps://USER:PASSWORD@email-smtp.<region>.amazonaws.com:465`.
     **Percent-encode the password**: SES passwords often contain `/`, `+` or `=`, and an
     unencoded `/` makes the mailer fail. To encode it without leaving it in your shell
     history: `read -rs P && P="$P" node -p 'encodeURIComponent(process.env.P)'`, then paste.

   Any other SMTP provider works the same way. Cloud Run blocks only port 25.

6. **GitHub environments**: in the repository, Settings → Environments, create `dev` and `prod`.
   - `dev`: Deployment branches and tags → _Selected_: branch `main`.
   - `prod`: Deployment branches and tags → _Selected_: tag `v*`; add _Required reviewers_.

   Then add, per environment:

   **Variables**

   | Name                             | Value                                                              | Required |
   | -------------------------------- | ------------------------------------------------------------------ | -------- |
   | `GCP_PROJECT_ID`                 | bootstrap output                                                   | yes      |
   | `GCP_REGION`                     | bootstrap output (default `us-east4`)                              | no       |
   | `GCP_WORKLOAD_IDENTITY_PROVIDER` | bootstrap output                                                   | yes      |
   | `GCP_SERVICE_ACCOUNT`            | bootstrap output                                                   | yes      |
   | `TF_STATE_BUCKET`                | bootstrap output                                                   | yes      |
   | `EMAIL_FROM`                     | e.g. `Couples Budget <no-reply@your-domain>` (SES-verified domain) | yes      |
   | `CLOUD_RUN_MAX_INSTANCES`        | default `2`                                                        | no       |
   | `CUSTOM_DOMAIN`                  | e.g. `budget.example.com`; empty uses the `run.app` URL            | no       |

   **Secrets**

   | Name           | Value                                                           |
   | -------------- | --------------------------------------------------------------- |
   | `DATABASE_URL` | Neon connection string from step 4 (that environment's project) |
   | `EMAIL_SERVER` | SES SMTP URL from step 5                                        |

The first deploy (push to `main` for dev, publish a release for prod) creates the
KMS key, secrets and the Cloud Run service, applies the migrations and rolls out the image.

## What a deploy does

`.github/workflows/deploy.yml` runs the CI checks (`ci.yml`, including the security scans, which
block a deploy when they fail), then `deploy-environment.yml` in the GitHub environment:

1. Authenticates to Google Cloud with Workload Identity Federation. Only jobs from this repository
   running in the matching GitHub environment can, so dev jobs can't reach prod. The repository is
   matched by its numeric id, so another repository that later takes over its name can't deploy.
2. `terraform apply` on `infra/app`.
3. Builds the `Dockerfile`, scans the image with Trivy (`scripts/security-scan.sh image`) and, only
   if the scan passes, pushes `…/app:<commit sha>` to Artifact Registry.
4. `prisma migrate deploy` over Neon's direct (unpooled) connection. Migrations run before the new
   revision starts, so keep them backward compatible with the running version.
5. `gcloud run deploy` with the new image. Terraform ignores the image after the first revision.

Pushes to `main` that only fail CI deploy nothing. Two deploys to the same environment queue
instead of overlapping.

## Custom domain

Passkeys are bound to the host name (`AUTH_URL`). Pick the final domain **before real users
register**: changing it later means everyone signs in with the family passphrase again and creates
new passkeys.

Cloud Run only lets a verified owner of the domain create a domain mapping. So that the CI
accounts never need to own the domain in Search Console, you create the mapping once per
environment, as yourself; Terraform only uses `CUSTOM_DOMAIN` for the app's URL (`AUTH_URL`).

1. Make sure your own Google account is a verified owner of the domain (or its parent) in
   Google Search Console: `gcloud domains list-user-verified`.
2. Set `CUSTOM_DOMAIN` (for example `couplesbudget.invweb.net`) and deploy once, so the service
   exists.
3. Create the mapping:

   ```sh
   gcloud beta run domain-mappings create --service couples-budget \
     --domain "$CUSTOM_DOMAIN" --region "$GCP_REGION" --project "$GCP_PROJECT_ID"
   ```

4. Point the name at Google with the DNS records the command prints (for a subdomain, a
   `CNAME` to `ghs.googlehosted.com.`). Google issues the certificate once DNS resolves; check
   with `gcloud beta run domain-mappings describe --domain "$CUSTOM_DOMAIN" --region "$GCP_REGION"
--project "$GCP_PROJECT_ID"`.

Later deploys keep the mapping: it follows the service, not a revision.

## Security notes

- **No long-lived cloud credentials**: GitHub uses OIDC; the app runs as `couples-budget-run`, which can
  only encrypt/decrypt with its KMS key and read its three secrets. The two GitHub secrets
  (`DATABASE_URL`, `EMAIL_SERVER`) are the only stored credentials.
- **The KMS key is irreplaceable**: without it no row or backup can be decrypted. Terraform has
  `prevent_destroy` on it, and destroyed key versions stay recoverable for 30 days. Never remove
  that guard. The Neon project is outside Terraform: protect it in the Neon console.
- The CI account can manage the app's resources but has no project IAM or service account admin
  role, so it can't grant itself more access. It can act as the runtime account only.
- Neon is reached over the internet with TLS (`sslmode=require`) and the role's generated
  password. To rotate it, reset the password in the Neon console, update the environment's
  `DATABASE_URL` secret and deploy again. Family
  data is encrypted before it reaches the database (`docs/encryption.md`), so the database alone
  reveals nothing readable.
- `package.json` overrides `effect` under `@prisma/config` to a patched version. Remove that
  override once Prisma ships a release with a fixed `effect`.
- The app sends HSTS, `nosniff`, `X-Frame-Options: DENY` and a strict referrer policy
  (`next.config.ts`).
- Every page also sends a Content-Security-Policy (`src/proxy.ts`,
  `src/lib/content-security-policy.ts`): scripts run only with a fresh per-request nonce plus
  `'strict-dynamic'`, never `'unsafe-inline'`, and framing, plugins, `<base>` and form targets
  are locked down. `'unsafe-eval'` is added only under `next dev`, and
  `upgrade-insecure-requests` only when `AUTH_URL` is https. Styles allow `'unsafe-inline'`
  because React renders `style` props (next/image, the board's drag transforms) as attributes,
  which can't carry a nonce. The nonce makes every page render dynamically.

## Open items

- The app and migrations share Neon's owner role. A separate least-privilege role for the app
  needs SQL grants after each migration.
- Neon Free keeps 6 hours of point-in-time history. For longer recovery, add a scheduled
  `pg_dump` to storage you control.
