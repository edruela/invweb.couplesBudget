# Security scanning in the pipeline

## Intent

Shift security left: find vulnerabilities while building, before anything deploys to dev or
prod, and check the running site's public surface after each deploy. The focus is the code
(our source, its dependencies, the image we ship, the infrastructure definition), not attacking
the application.

## Goals

- Every pull request and every deploy run (dev on push to `main`, prod on a published release)
  scans the code before deploying. High and critical findings fail the run, so nothing deploys.
- Lower findings are reported, not blocking, in GitHub's Security tab (code scanning, SARIF).
- After a deploy, a scan of the public pages: an active scan on dev, a passive one on prod.
- Every accepted exception is written down in the repo with a reason and a review date.
- Open-source tools only.

## Non-goals and anti-goals

- No test accounts and no test-only sign-in path, in any environment.
- No penetration tests or active scans against prod.
- No load, stress or denial-of-service testing; scans run with low concurrency.
- Scans must never send email through SES (the sign-in email form is excluded from DAST), so
  the SES account's reputation, and prod sign-in, can't be harmed.
- Signed-in behaviour (tenant isolation, partner privacy) stays covered by the existing e2e
  tests in CI (`e2e/isolation.spec.ts` and others), not by DAST.
- No scanner that needs a paid account or sends our code to a third-party service.

## Constraints

- CI is `.github/workflows/ci.yml` (on `pull_request`, and called by `deploy.yml` before every
  deploy). Deploys are `.github/workflows/deploy-environment.yml` (`dev` on push to `main`, `prod`
  on a published `v*` release). Both already exist; this extends them.
- The repository is private today and about to be public. Code scanning (SARIF upload) is free
  only for public repos: until then the upload step must not fail the run.
- Dev is `https://couplesbudget-dev.invweb.net`, prod is `https://couplesbudget.invweb.net`
  (the `CUSTOM_DOMAIN` environment variable). Both send real email through Amazon SES.
- Workflow permissions stay minimal (`contents: read`, plus `security-events: write` only on
  jobs that upload SARIF).

## Approaches

1. **A few open-source tools that each cover several checks (chosen).** Semgrep CE for our
   code, Trivy for dependencies, the Docker image and Terraform, Gitleaks for secrets in the git
   history, OWASP ZAP for the public pages. All open source, few overlapping findings, about 2–4
   minutes added to CI. Semgrep's free rules trace data through the code less deeply than CodeQL.
2. GitHub-native (CodeQL, Dependabot alerts, dependency review, secret scanning) plus Trivy and
   ZAP: less to configure, but CodeQL's engine isn't open source and alert-based checks only
   gate pull requests, not a deploy after a new advisory appears. Not chosen.
3. A specialist tool per layer (Semgrep + CodeQL, OSV-Scanner + npm audit, Gitleaks, Trivy,
   Checkov, ZAP + Nuclei + testssl.sh): most coverage, but duplicate findings, slower CI and
   more noise to triage. Not chosen.

Also turned on, as a safety net that never blocks: Dependabot version updates for npm (today
only GitHub Actions) and GitHub secret scanning push protection (once public).

## Design

### Code scans (SAST and friends): new `security` job in `ci.yml`

Runs in parallel with the existing `checks` job, on every pull request and in every deploy
run (through `workflow_call`, so a deploy waits for it like it waits for `checks`).

| Check | Tool | Blocks on | Reported |
| --- | --- | --- | --- |
| Our source code | Semgrep CE, registry rulesets for TypeScript, React, Node.js and Next.js, plus project rules in `.semgrep/` | rule severity `ERROR` | all, as SARIF |
| npm dependencies | `trivy fs` on `package-lock.json` (vuln scanner) | `HIGH`, `CRITICAL` with a fixed version available | all, as SARIF |
| Terraform | `trivy config` on `infra/` | `HIGH`, `CRITICAL` | all, as SARIF |
| Secrets in the full git history | Gitleaks (`fetch-depth: 0`) | any finding | SARIF |

Project Semgrep rules (`.semgrep/couples-budget.yml`), each from a rule in `CLAUDE.md` or
`docs/encryption.md`:

- `$queryRawUnsafe` / `$executeRawUnsafe` with a template literal or string concatenation
  (SQL injection).
- `redirect(...)` or `NextResponse.redirect(...)` with a value from `searchParams`, `formData`
  or request headers that didn't go through `safeCallbackUrl` (open redirect).
- Logging (`console.*`) of variables named like keys, PRF output, passphrases or tokens.
- `Math.random` in `src/server/**` (secrets must come from `crypto`).
- `parseFloat` / `Number(...)` on money values in `src/domain/**` (money is integer cents).

### Image scan: in `deploy-environment.yml`, before the push

"Build and push the image" becomes build → `trivy image` → push. `HIGH`/`CRITICAL` findings
with a fixed version fail the deploy before anything reaches Artifact Registry or Cloud Run.
Findings without a fix (often in the base image's OS packages) don't block and aren't reported
either: the image's SARIF lists only fixable vulnerabilities. There is nothing to upgrade to,
blocking on them would stop every deploy, and listing them would bury the actionable findings.

### Public-page scans (DAST): `dast.yml`, called by `deploy.yml` after each deploy

A `dast` job in the Deploy workflow, after the deploy job, calls the reusable `dast.yml`; it
scans the environment that run deployed (`dev` for a push to `main`, `prod` for a release) at the
environment's optional `DAST_URL` variable, or else the URL the deploy served the app at. (It was
first a separate `workflow_run` workflow, but that can't read environment variables: prod only
admits `v*` tags.) It has no `environment:` key, so approvals never gate it, and it runs after the
deploy, so a deploy never waits for a scan.
Timeout 30 minutes. Concurrency group per environment with cancel-in-progress: a newer deploy
cancels a running scan and starts a fresh one, so results never mix two versions.

- **Dev: ZAP full scan** (spider and active scan) of the public surface: `/`, `/signin`,
  `/passkeys/unsupported`, `/import-template`, the signed-out responses of `/api/**`, and the
  security headers of every response. Excluded: the email sign-in (`POST /signin` server
  action and `/api/auth/signin/nodemailer`) so no email is ever sent, and `/api/auth/callback/*`.
  One scanner thread and a request delay so the dev service isn't loaded.
- **Prod: ZAP baseline scan** (passive only: it reads normal page loads, no attack payloads):
  headers, cookies, TLS, information leaks, on the same public pages.
- Rules and thresholds in `.zap/rules.tsv` (ZAP's rule-ID → `IGNORE`/`WARN`/`FAIL` file).
  A `FAIL`-level finding fails the run. The deploy has already happened by then, so a failure
  doesn't roll back: it marks the run red, and the findings go to the Security tab like every
  other tool's (see Reporting).

### Exceptions

One file per tool, each entry with a reason and a review date in a comment:
`.trivyignore.yaml`, `.gitleaksignore`, `nosemgrep: <rule-id> -- <reason> (review YYYY-MM-DD)` comments in code,
`.zap/rules.tsv`. Adding an exception is a reviewed change like any other.

Gitleaks policy: the history scan before this design found no real secrets; values that only
exist in CI (the test `AUTH_SECRET` in `ci.yml`) get a `.gitleaksignore` entry. If the first run
finds a real credential, the builder stops and asks: the credential gets rotated, and history
is never rewritten or force-pushed without the owner's approval.

### Reporting (the owner's choice: Security tab only)

The repository is treated as public. All findings, ZAP's included, go only to GitHub code
scanning as SARIF, one category per tool, where only people with write access see the details.
A failed run's log and job summary show counts per severity and a link to the Security tab, not
the findings themselves. No GitHub issues and no workflow artifacts with findings (both would be
public). Until the repository is actually public the upload step is `continue-on-error`, so the
blocking checks still work.

Permissions: `contents: read` everywhere; `security-events: write` (and `actions: read`, which
the SARIF upload needs) only on the scanning jobs. No `issues: write`.

### Versions

Tools run from pinned versions: container images by digest, or release versions with
checksums, updated by Dependabot (`docker` and `github-actions` ecosystems). No
`latest` tags.

### Docs

`infra/README.md` gets a "Security checks" section: what runs where, what blocks, how to read
the Security tab, how to add an exception. `CLAUDE.md` Commands: a local `npm run security`
that runs Semgrep, Trivy and Gitleaks the same way CI does (Docker required).

## Left to the builder

The exact registry ruleset names (checking each exists), scan timeouts and request-delay
values, the ZAP context and exclusion regexes, how ZAP's report becomes SARIF, and the
formatting of the job summary. Fixing findings the first run reports is part of the work:
true positives get fixed, false positives get a written exception.
