#!/usr/bin/env bash
# Keeps the documentation in step with the code.
#
# As a Stop hook (no arguments, hook JSON on stdin): when code changed on this branch since the
# documentation was last reviewed, it keeps Claude working and asks for a docs review by the
# docs-keeper agent (.claude/agents/docs-keeper.md, following .claude/skills/update-docs).
# It never blocks twice in a row (stop_hook_active) and never blocks when nothing changed.
#
#   .claude/hooks/docs-sync.sh --mark     record that the docs were reviewed for the current code
#   .claude/hooks/docs-sync.sh --status   list the changed code files and whether they're reviewed
#
# "Changed" means the code differs from where this branch left main (committed or not). The
# review is recorded as a fingerprint of that difference in .claude/docs-sync/reviewed
# (git-ignored), so editing only documentation never asks for another review.
set -euo pipefail

root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)}"
cd "$root"
state_dir=".claude/docs-sync"
state_file="$state_dir/reviewed"

# Code whose changes can make the docs wrong. Markdown is documentation, never code.
code_paths=(
  src prisma infra e2e scripts messages .github docs/screenshots
  package.json next.config.ts docker-compose.yml Dockerfile .env.example playwright.config.ts
  playwright.docs.config.ts
  ':(exclude)*.md' ':(exclude)**/*.md'
)

git rev-parse --git-dir >/dev/null 2>&1 || exit 0

base=$(git merge-base HEAD origin/main 2>/dev/null || git rev-parse HEAD)

changed_files() {
  {
    git diff --name-only "$base" -- "${code_paths[@]}"
    git ls-files --others --exclude-standard -- "${code_paths[@]}"
  } | sort -u
}

# The changed files and their current contents. It doesn't depend on whether a change is
# committed, staged or untracked, so committing after a review keeps the review valid.
fingerprint() {
  changed_files | while IFS= read -r f; do
    if [[ -f "$f" ]]; then
      printf '%s %s\n' "$(sha256sum <"$f" | cut -d' ' -f1)" "$f"
    else
      printf 'deleted %s\n' "$f"
    fi
  done | sha256sum | cut -d' ' -f1
}

case "${1:-}" in
  --mark)
    mkdir -p "$state_dir"
    fingerprint >"$state_file"
    echo "Docs review recorded for the current code ($(changed_files | wc -l | tr -d ' ') changed files)."
    exit 0
    ;;
  --status)
    files=$(changed_files)
    if [[ -z "$files" ]]; then
      echo "No code changes on this branch."
    elif [[ -f "$state_file" && "$(cat "$state_file")" == "$(fingerprint)" ]]; then
      echo "Docs reviewed for the current code. Changed files:"
      echo "$files"
    else
      echo "Docs NOT reviewed for the current code. Changed files:"
      echo "$files"
    fi
    exit 0
    ;;
esac

# --- Stop hook ---------------------------------------------------------------------------------
input=$(cat || true)
if [[ "$(jq -r '.stop_hook_active // false' <<<"$input" 2>/dev/null)" == "true" ]]; then
  exit 0 # Already continuing because of a Stop hook: never block twice in a row.
fi

files=$(changed_files)
[[ -z "$files" ]] && exit 0
[[ -f "$state_file" && "$(cat "$state_file")" == "$(fingerprint)" ]] && exit 0

count=$(wc -l <<<"$files" | tr -d ' ')
list=$(head -n 25 <<<"$files")
[[ "$count" -gt 25 ]] && list+=$'\n'"… and $((count - 25)) more"

reason="Code changed on this branch since the documentation was last reviewed ($count files):
$list

Before finishing, run the docs-keeper agent (Agent tool, subagent_type \"docs-keeper\") to check README.md, docs/, infra/README.md and CLAUDE.md against these changes, update what is now wrong or missing, and refresh the screenshots if the UI changed. It records the review with .claude/hooks/docs-sync.sh --mark, also when no documentation needed to change."

jq -n --arg reason "$reason" '{decision: "block", reason: $reason}'
