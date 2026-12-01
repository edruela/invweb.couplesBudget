#!/usr/bin/env bash
# Runs the security checks in Docker, the same way locally and in CI.
#
#   scripts/security-scan.sh <check>...
#
# Checks: code, deps, iac, secrets, image <ref>, all (= code deps iac secrets).
# Each check writes $SARIF_DIR/<tool>.sarif (default .security-reports/) with every finding,
# except the image check, which lists only fixable vulnerabilities; reports from earlier runs
# are deleted first.
# The log shows only whether a check passed or blocked and the counts per level, never the
# findings themselves. Every requested check runs; the script exits 1 if any of them blocked.
# Tool images are pinned in security/tools/Dockerfile.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

SARIF_DIR="${SARIF_DIR:-.security-reports}"
mkdir -p "$SARIF_DIR"
REPORTS="$(cd "$SARIF_DIR" && pwd)"
TRIVY_CACHE="${HOME}/.cache/trivy"
mkdir -p "$TRIVY_CACHE"

usage() {
  echo "Usage: $0 <code|deps|iac|secrets|image <ref>|all>..." >&2
  exit 2
}

# Prints the pinned image of a stage ("FROM <image> AS <name>") in security/tools/Dockerfile.
image_for() {
  local image
  image="$(awk -v name="$1" '$1 == "FROM" && $NF == name { print $2 }' security/tools/Dockerfile)"
  if [[ -z "$image" ]]; then
    echo "No image for stage '$1' in security/tools/Dockerfile" >&2
    exit 2
  fi
  echo "$image"
}

# Repo read-only at /src, reports writable at /reports, as the calling user.
DOCKER_RUN=(docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp
  -v "$ROOT:/src:ro" -v "$REPORTS:/reports" -w /src)

# In a git worktree, .git points into the main repository's git directory: mount it too.
GIT_COMMON_DIR="$(git rev-parse --path-format=absolute --git-common-dir)"
if [[ "$GIT_COMMON_DIR" != "$ROOT/.git" ]]; then
  DOCKER_RUN+=(-v "$GIT_COMMON_DIR:$GIT_COMMON_DIR:ro")
fi

TRIVY_RUN=("${DOCKER_RUN[@]}" -v "$TRIVY_CACHE:/cache")

blocked=()

# run_trivy <name> <docker args...> -- <trivy subcommand, flags, target...> \
#   -- <report-run flags...> -- <blocking-run flags...>
# Writes the findings the report flags allow to /reports/<name>.sarif, then runs again with the blocking filter
# (HIGH and CRITICAL) and its output discarded, so the log never shows findings.
run_trivy() {
  local name="$1" docker_args=() trivy_args=() report_args=() gate_args=()
  shift
  while [[ "$1" != "--" ]]; do docker_args+=("$1"); shift; done
  shift
  while [[ "$1" != "--" ]]; do trivy_args+=("$1"); shift; done
  shift
  while [[ "$1" != "--" ]]; do report_args+=("$1"); shift; done
  shift
  gate_args=("$@")

  local image
  image="$(image_for trivy)" || return 1
  rm -f "$REPORTS/$name.sarif"
  if ! "${TRIVY_RUN[@]}" "${docker_args[@]}" "$image" "${trivy_args[@]}" \
    --cache-dir /cache --quiet --format sarif --output "/reports/$name.sarif" "${report_args[@]}" ||
    ! "${TRIVY_RUN[@]}" "${docker_args[@]}" "$image" "${trivy_args[@]}" \
      --cache-dir /cache --quiet --format json --output /dev/null \
      --severity HIGH,CRITICAL --exit-code 1 "${gate_args[@]}"; then
    return 1
  fi
}

check() {
  local name="$1"
  shift
  echo "== $name"
  if "$@"; then
    echo "$name: passed"
  else
    echo "$name: blocked (details in $SARIF_DIR and the Security tab)"
    blocked+=("$name")
  fi
}

# Semgrep honours any suppression comment, even a bare one, so enforce the exception policy
# here: every one must name the rule, give a reason and a review date
# ("<rule-id> -- <reason> (review YYYY-MM-DD)" after the marker, see .semgrep/couples-budget.yml).
# Prints file:line of each offender (code locations, not findings). grep exiting 1 means no
# match; 2 means it couldn't search (for example a missing folder), which blocks. The marker is
# spelled in two halves so this file doesn't match itself.
check_suppressions() {
  local marker="no""sem" found offenders rc=0
  found="$(grep -rnIiE "\\b${marker}(grep)?\\b" src prisma scripts)" || rc=$?
  if [[ $rc -gt 1 ]]; then
    echo "Could not search for suppressions (grep exit $rc)."
    return 1
  fi
  [[ -n "$found" ]] || return 0
  rc=0
  offenders="$(printf '%s\n' "$found" |
    grep -viE "\\b${marker}grep: [^ ,]+(, ?[^ ,]+)* -- [^ ].* \\(review [0-9]{4}-[0-9]{2}-[0-9]{2}\\)")" || rc=$?
  if [[ $rc -gt 1 ]]; then
    echo "Could not check the suppressions (grep exit $rc)."
    return 1
  fi
  if [[ -n "$offenders" ]]; then
    echo "Suppressions without a rule id, reason and review date (expected '${marker}grep: <rule-id> -- <reason> (review YYYY-MM-DD)'):"
    echo "$offenders" | cut -d: -f1,2
    return 1
  fi
}

# Project rules (.semgrep/) plus registry rulesets. Only the rules are downloaded from
# semgrep.dev; --metrics=off keeps the code and any usage data on this machine. (p/nextjs
# exists in the registry but has no rules yet, so it isn't listed.) Blocks on ERROR findings;
# results silenced in source (see check_suppressions) stay in the SARIF as suppressed
# and don't count. Project rule IDs show up prefixed with "semgrep." (the config's folder).
check_code() {
  local image errors
  check_suppressions || return 1
  image="$(image_for semgrep)" || return 1
  rm -f "$REPORTS/semgrep.sarif"
  "${DOCKER_RUN[@]}" "$image" semgrep scan --metrics=off --disable-version-check --quiet \
    --config .semgrep/couples-budget.yml --config p/typescript --config p/react --config p/nodejs \
    --sarif --output /reports/semgrep.sarif src prisma scripts >/dev/null || return 1
  errors="$(node scripts/security/sarif.mjs errors "$REPORTS/semgrep.sarif")" || return 1
  [[ "$errors" -eq 0 ]]
}

check_deps() {
  # Dev dependencies never reach the image: report their findings, block only on production ones.
  run_trivy trivy-deps -- fs --scanners vuln --ignorefile .trivyignore.yaml package-lock.json \
    -- --include-dev-deps -- --ignore-unfixed --skip-db-update
}

check_iac() {
  run_trivy trivy-iac -- config --ignorefile .trivyignore.yaml infra/ -- -- --skip-check-update
}

# The image SARIF lists only fixable vulnerabilities (--ignore-unfixed in both runs): unfixed
# base-image CVEs have no fixed version to move to, so nobody can act on them and they are
# not reported.
check_image() {
  local sock_gid
  sock_gid="$(stat -c %g /var/run/docker.sock)"
  run_trivy trivy-image -v /var/run/docker.sock:/var/run/docker.sock --group-add "$sock_gid" \
    -- image --scanners vuln --ignorefile .trivyignore.yaml "$1" \
    -- --ignore-unfixed -- --ignore-unfixed --skip-db-update
}

check_secrets() {
  local image
  image="$(image_for gitleaks)" || return 1
  rm -f "$REPORTS/gitleaks.sarif"
  "${DOCKER_RUN[@]}" "$image" git --no-banner --redact \
    --report-format sarif --report-path /reports/gitleaks.sarif \
    --gitleaks-ignore-path .gitleaksignore /src
}

[[ $# -gt 0 ]] || usage
checks=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    all) checks+=(code deps iac secrets) ;;
    code | deps | iac | secrets) checks+=("$1") ;;
    image)
      [[ $# -ge 2 ]] || usage
      checks+=("image=$2")
      shift
      ;;
    *) usage ;;
  esac
  shift
done

# Start from an empty report folder, so the summary only counts the checks of this run.
rm -f "$REPORTS"/*.sarif

for c in "${checks[@]}"; do
  case "$c" in
    image=*) check image check_image "${c#image=}" ;;
    *) check "$c" "check_$c" ;;
  esac
done

if [[ -f scripts/security/sarif.mjs ]]; then
  node scripts/security/sarif.mjs summary "$SARIF_DIR" || echo "Could not summarise the reports." >&2
fi

if [[ ${#blocked[@]} -gt 0 ]]; then
  echo "Blocked: ${blocked[*]}"
  exit 1
fi
echo "All checks passed."
