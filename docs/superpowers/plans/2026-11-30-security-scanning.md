# Security Scanning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Scan our code, dependencies, Terraform, git history and Docker image on every PR and
deploy (blocking on high/critical), and scan the public pages after each deploy (active on dev,
passive on prod), with all findings going only to the Security tab.

**Architecture:** One runner, `scripts/security-scan.sh`, runs Semgrep, Trivy and Gitleaks from
Docker images pinned in `security/tools/Dockerfile` (so Dependabot updates them), writes one
SARIF file per tool, and exits non-zero on blocking findings. CI, the deploy's image step and
`npm run security` all call it. Small Node helpers in `scripts/security/` count SARIF results
for job summaries, convert ZAP's JSON report to SARIF, and map a deploy to its DAST target.
`dast.yml` runs ZAP after each successful `Deploy` run.

**Tech Stack:** GitHub Actions, Docker, Semgrep CE, Trivy, Gitleaks, OWASP ZAP packaged scans,
`github/codeql-action/upload-sarif`, Node 24 ESM scripts tested with Vitest.

**Spec:** `docs/superpowers/specs/2026-11-30-security-scanning-design.md`

## Global Constraints

- Open-source tools only; no account, token or service that receives our code. Semgrep always runs with `--metrics=off`.
- Every tool image is pinned `name:version@sha256:digest` in `security/tools/Dockerfile`; no `latest`/`stable` tags anywhere.
- Blocks: Semgrep `ERROR`; Trivy deps and image `HIGH,CRITICAL` with a fix (`--ignore-unfixed`); Trivy config `HIGH,CRITICAL`; Gitleaks any finding; ZAP `FAIL` rules.
- Findings go only to code scanning (SARIF, one `category` per tool). Logs and job summaries show counts per level, never finding details. No issues, no artifacts with findings.
- SARIF uploads run with `if: always()` and `continue-on-error: true`.
- Permissions: `contents: read`; `security-events: write` and `actions: read` only on scanning jobs; no `issues: write`.
- DAST never sends email: ZAP spider `postform` off; excluded `/api/auth/signin/nodemailer`, `/api/auth/callback/*`. No active scan, test account or authenticated scan on prod.
- DAST targets: dev `https://couplesbudget-dev.invweb.net` (full scan), prod `https://couplesbudget.invweb.net` (baseline). One scanner thread, 30-minute timeout.
- Exceptions: `.trivyignore.yaml` (each with `statement` and `expired_at`), `.gitleaksignore` (comment with reason and `review: YYYY-MM-DD` above each line), `// nosemgrep: <rule-id> -- <reason> (review YYYY-MM-DD)`, `.zap/rules.tsv` (reason in the third column; `IGNORE` lines also end it with `(review YYYY-MM-DD)`).
- Reports go to `.security-reports/` (gitignored, and in `.dockerignore`).
- If Gitleaks finds a real credential: stop and ask the owner. Never rewrite history or force-push.

## Review Focus

- **ZAP submitting the sign-in form** would send real email through SES → Task 6 runs the dev config against a local `npm run dev` and asserts no magic link was printed.
- **A release scanned with the active (dev) scan** would attack prod → Task 1 `dastTarget` tests: `release` → prod + `baseline`, unknown event → throws.
- **A base-image CVE with no fix** would stop every deploy → Task 5 verifies the blocking run uses `--ignore-unfixed` (an unfixed HIGH in the report, exit 0).
- **A blocking finding hiding the other tools' results** → Task 2 runner runs every requested check before exiting, and Task 4 uploads with `if: always()`; verified by a planted secret still producing all SARIF files.
- **An exception that never gets reviewed** → Trivy entries need `expired_at` (Trivy blocks again after it); Task 2 verifies an expired entry blocks.

---

### Task 1: SARIF and DAST helpers

**Files:**
- Create: `scripts/security/sarif.mjs`, `scripts/security/dast.mjs`
- Test: `scripts/security/sarif.test.mjs`, `scripts/security/dast.test.mjs`
- Modify: `vitest.config.ts` (`include` adds `"scripts/**/*.test.mjs"`)

**Interfaces:**
- Produces (ESM, no dependencies, JSDoc types):
  - `countByLevel(sarif: object): { error: number; warning: number; note: number }` (missing `level` counts as `warning`, the SARIF default)
  - `summaryMarkdown(reports: Array<{ tool: string; counts: Counts }>, securityTabUrl: string): string` (a table tool × level and the link; no rule IDs, messages or paths)
  - `zapToSarif(zapReport: object): object` (SARIF 2.1.0; ZAP `riskcode` 3→`error`, 2→`warning`, 1/0→`note`; one rule per `pluginid`; location = each instance's `uri`)
  - `dastTarget(event: string): { environment: "dev" | "prod"; url: string; scan: "full" | "baseline" }`
  - CLI: `node scripts/security/sarif.mjs summary <dir>` (prints `summaryMarkdown` for every `*.sarif` in dir, tool = file base name, link from `GITHUB_SERVER_URL/GITHUB_REPOSITORY/security/code-scanning`); `node scripts/security/sarif.mjs from-zap <in.json> <out.sarif>`; `node scripts/security/dast.mjs <event>` (prints `environment=… url=… scan=…` lines for `$GITHUB_OUTPUT`).

- [ ] **Step 1: Failing tests.**
  - `countByLevel`: two `error`, one `warning`, one without level → `{ error: 2, warning: 2, note: 0 }`; empty `runs` → all 0.
  - `summaryMarkdown`: output contains `| semgrep | 2 | 2 | 0 |` and the link, and does not contain a rule ID or message passed in the input SARIF.
  - `zapToSarif`: a ZAP report with alert `pluginid "10038"`, `riskcode "2"`, two instances → one rule `10038`, two results, level `warning`, `version "2.1.0"`, tool driver name `ZAP`.
  - `dastTarget("push")` → `{ environment: "dev", url: "https://couplesbudget-dev.invweb.net", scan: "full" }`; `dastTarget("release")` → prod URL and `baseline`; `dastTarget("pull_request")` throws.
- [ ] **Step 2:** `npx vitest run scripts/security` → FAIL (modules missing).
- [ ] **Step 3:** Implement the two modules and CLIs.
- [ ] **Step 4:** `npx vitest run scripts/security` → PASS; `npm run lint && npm run format:check`.
- [ ] **Step 5:** Commit.

### Task 2: Runner for dependencies, Terraform and secrets

**Files:**
- Create: `security/tools/Dockerfile`, `scripts/security-scan.sh`, `.trivyignore.yaml`, `.gitleaksignore`
- Modify: `package.json` (`"security": "scripts/security-scan.sh all"`), `.gitignore` and `.dockerignore` (`.security-reports`), `.github/dependabot.yml`

**Interfaces:**
- Consumes: Task 1 `sarif.mjs summary`.
- Produces: `scripts/security-scan.sh <check>...` where check is `code`, `deps`, `iac`, `secrets`, `image <ref>` or `all` (= code deps iac secrets). Writes `$SARIF_DIR/<tool>.sarif` (`SARIF_DIR` defaults to `.security-reports`); tool names `semgrep`, `trivy-deps`, `trivy-iac`, `gitleaks`, `trivy-image`. Runs every requested check, prints the summary, then exits 1 if any check blocked. `code` is added in Task 3 (until then it prints "not configured" and passes).

- [ ] **Step 1:** `security/tools/Dockerfile`: one `FROM <image>:<version>@sha256:<digest> AS <name>` line each for `semgrep/semgrep`, `aquasec/trivy`, `zricethezav/gitleaks`, `ghcr.io/zaproxy/zaproxy` (current releases; look up digests with `docker buildx imagetools inspect`). Header comment: not built; the runner and `dast.yml` read the images from here so Dependabot keeps them updated.
- [ ] **Step 2:** The runner reads the image for a stage name from the Dockerfile (`awk` on `AS <name>`) and runs tools with the repo mounted read-only at `/src` and `$SARIF_DIR` mounted writable:
  - `deps`: `trivy fs --scanners vuln --ignorefile .trivyignore.yaml` on `package-lock.json`, once `--format sarif` (all severities) and once `--severity HIGH,CRITICAL --ignore-unfixed --exit-code 1`.
  - `iac`: `trivy config infra/` the same way, without `--ignore-unfixed`.
  - `secrets`: `gitleaks git --report-format sarif --report-path … --gitleaks-ignore-path .gitleaksignore` over the full history; exit code is the verdict.
  - `image <ref>`: like `deps` with `trivy image` and `/var/run/docker.sock` mounted.
  - Trivy cache in `$HOME/.cache/trivy` (mounted) so the second run doesn't download the DB again.
- [ ] **Step 3:** `npm run security` (with `deps iac secrets`). Fix true positives (upgrade dependencies, fix Terraform). For false positives add exceptions per Global Constraints. For the CI-only values in `ci.yml` (`AUTH_SECRET`, `LOCAL_KEY_PROVIDER_KEY`, `DEMO_FAMILY_PASSPHRASE`), add `.gitleaksignore` fingerprints with reason "CI-only throwaway value" and a review date. A real credential → stop and ask. Expected end state: exit 0 and three SARIF files.
- [ ] **Step 4: Verify blocking in a scratch clone** (`git clone . $SCRATCH/repo`, never in the working tree):
  - commit a file with `AWS_SECRET_ACCESS_KEY=` followed by a fake 40-char key → `scripts/security-scan.sh deps secrets` exits 1 **and** both `trivy-deps.sarif` and `gitleaks.sarif` exist.
  - add `.trivyignore.yaml` entry for a reported HIGH with `expired_at` yesterday → it blocks again (skip if no HIGH is reported).
- [ ] **Step 5:** `dependabot.yml`: add `npm` (directory `/`, weekly, group minor and patch) and `docker` (directory `/security/tools`, weekly).
- [ ] **Step 6:** Commit.

### Task 3: Semgrep with project rules

**Files:**
- Create: `.semgrep/couples-budget.yml`, `.semgrep/couples-budget.ts` (rule test cases)
- Modify: `scripts/security-scan.sh` (`code` check), `eslint.config.*`, `tsconfig.json`, `.prettierignore` (ignore `.semgrep/`)

**Interfaces:**
- Consumes: Task 2 runner.
- Produces: `code` check writing `semgrep.sarif`; rule IDs `cb-raw-sql-unsafe`, `cb-open-redirect`, `cb-log-secret`, `cb-math-random-server`, `cb-float-money`, all severity `ERROR`.

- [ ] **Step 1: Failing rule tests** in `.semgrep/couples-budget.ts`, with `// ruleid: <id>` above each case that must match and `// ok: <id>` above each that must not:
  - `$queryRawUnsafe(\`… ${x}\`)` and `$executeRawUnsafe("…" + x)` match; `$queryRaw\`… ${x}\`` is ok.
  - `redirect(searchParams.next)`, `redirect(formData.get("next"))`, `NextResponse.redirect(new URL(req.headers.get("x"), …))` match; `redirect(safeCallbackUrl(next))` ok.
  - `console.log(prfOutput)`, `console.error(passphrase)`, `console.info({ familyKey })`, `console.log(token)` match; `console.log(count)` ok.
  - `Math.random()` matches (rule `paths.include: [src/server/**]`).
  - `parseFloat(amount)`, `Number(row.amount)` match (rule `paths.include: [src/domain/**]`); `Number.isInteger(x)` ok.
  - If `semgrep --test` skips the two path-scoped rules, verify them instead with throwaway files under `src/server/` and `src/domain/`, deleted afterwards.
- [ ] **Step 2:** `semgrep --test .semgrep/` (via the pinned image) → FAIL (no rules).
- [ ] **Step 3:** Write the rules; then the `code` check: `semgrep scan --metrics=off --config .semgrep/ --config <registry rulesets> --sarif --output …` on `src/`, `prisma/`, `scripts/`; blocking = `countByLevel(...).error > 0` (Task 1). Registry rulesets: TypeScript, React, Node.js and Next.js; confirm each name exists in the registry before using it.
- [ ] **Step 4:** `semgrep --test .semgrep/` → PASS; `npm run security` → fix true positives; false positives get `nosemgrep` with a reason. Expected: exit 0.
- [ ] **Step 5:** `npm run lint && npm run typecheck && npm run format:check`; commit.

### Task 4: `security` job in CI

**Files:**
- Modify: `.github/workflows/ci.yml`, `.github/workflows/deploy.yml` (top-level permissions add `security-events: write`, `actions: read`, which a called workflow needs from its caller)

**Interfaces:**
- Consumes: `scripts/security-scan.sh all`, `sarif.mjs summary`.

- [ ] **Step 1:** New job `security` (parallel to `checks`, `timeout-minutes: 15`, job `permissions: { contents: read, security-events: write, actions: read }`): checkout with `fetch-depth: 0`, `actions/setup-node` (no `npm ci`), run the runner with `SARIF_DIR=.security-reports`, append `sarif.mjs summary` output to `$GITHUB_STEP_SUMMARY` (`if: always()`), then one `upload-sarif` step per file with its `category` (`if: always()`, `continue-on-error: true`). `deploy.yml` `deploy` job keeps `needs: ci`, which now includes `security`.
- [ ] **Step 2:** `actionlint` (via `docker run rhysd/actionlint` pinned by digest) on the workflows → no errors.
- [ ] **Step 3:** Commit, push the branch, open the PR; the `security` job passes and the summary shows only counts.

### Task 5: Image scan before push

**Files:**
- Modify: `.github/workflows/deploy-environment.yml`

- [ ] **Step 1:** Split "Build and push the image" into build → `scripts/security-scan.sh image "$image"` (with `SARIF_DIR`) → summary → `upload-sarif` category `trivy-image` (`if: always()`, `continue-on-error: true`) → push. Job permissions add `security-events: write`, `actions: read`.
- [ ] **Step 2: Verify locally:** `docker build -t cb:scan . && scripts/security-scan.sh image cb:scan` → exit 0. Check that `trivy-image.sarif` lists any unfixed HIGH findings at `error` level and that they did not block; note in the PR whether there were any.
- [ ] **Step 3:** `actionlint`; commit.

### Task 6: DAST after each deploy

**Files:**
- Create: `.github/workflows/dast.yml`, `.zap/rules.tsv`, `.zap/context.context`

**Interfaces:**
- Consumes: Task 1 `dast.mjs`, `sarif.mjs from-zap`, `sarif.mjs summary`; ZAP image from `security/tools/Dockerfile`.

- [ ] **Step 1:** `.zap/context.context`: includes the target, excludes `.*/api/auth/signin/nodemailer.*` and `.*/api/auth/callback/.*`. `.zap/rules.tsv`: `FAIL` for high-risk active rules (SQL injection, XSS, path traversal, remote code/OS command injection, open redirect) and for missing CSP or HSTS, `WARN` by default; each line's third column says why.
- [ ] **Step 2: Local no-email check:**
  - Start `npm run dev > $SCRATCH/dev.log`.
  - Run the dev scan against it: `zap-full-scan.py` with `-t http://localhost:3000 -c rules.tsv -n context.context -J zap.json`, `-z "-config spider.postform=false -config scanner.threadPerHost=1 -config scanner.delayInMs=300"`, `--network host`, the repo `.zap` mounted at `/zap/wrk`.
  - `grep -c "/api/auth/callback/nodemailer" $SCRATCH/dev.log` → `0`.
  - `node scripts/security/sarif.mjs from-zap zap.json zap.sarif` produces valid SARIF.
- [ ] **Step 3:** `dast.yml`:
  - `on: workflow_run: { workflows: [Deploy], types: [completed] }`; job `if: conclusion == 'success'`; `timeout-minutes: 30`.
  - `concurrency: { group: dast-<environment>, cancel-in-progress: true }` (environment from `dastTarget` of `github.event.workflow_run.event`; compute the group from the event in the expression).
  - Checkout `github.event.workflow_run.head_sha`.
  - `scan=full` runs `zap-full-scan.py` and `baseline` runs `zap-baseline.py`, both with the Step 2 options; exit 0 or 2 (warnings) passes; 1 (FAIL) or other fails after the upload.
  - Convert, summary, `upload-sarif` category `zap-<environment>` (`if: always()`, `continue-on-error: true`).
  - No GitHub `environment:` key, so prod required reviewers never gate it.
- [ ] **Step 4:** `actionlint`; commit.

### Task 7: Docs

**Files:**
- Modify via the `docs-keeper` agent: `infra/README.md` ("Security checks": what runs where, what blocks, the Security tab, how to add an exception in each file), `CLAUDE.md` Commands (`npm run security`, needs Docker).

- [ ] **Step 1:** Run `docs-keeper`; `npm run format:check`; commit.
- [ ] **Step 2:** Merge after CI passes; watch the dev deploy and the first `dast.yml` run; report the counts. Secret push protection and the other repo settings wait until the owner confirms the repository is public.
