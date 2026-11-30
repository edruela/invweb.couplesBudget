#!/usr/bin/env bash
# Sets the DATABASE_URL secret of a GitHub environment (dev or prod) from a Neon connection string.
#
#   scripts/set-database-url.sh            # asks for the environment
#   scripts/set-database-url.sh prod
#
# The connection string is read without echoing, is never printed or written to disk, and only
# goes to GitHub after you confirm. Before that the script checks its format and that the
# database answers. Needs `gh` (logged in) and `npm ci` (for the connection test).
set -euo pipefail

cd "$(dirname "$0")/.."

die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

command -v gh >/dev/null || die "GitHub CLI (gh) is not installed."
gh auth status >/dev/null 2>&1 || die "Not logged in to GitHub. Run: gh auth login"

# --- Environment ---------------------------------------------------------------------------
env="${1:-}"
if [[ -z "$env" ]]; then
  read -r -p "Environment (dev/prod): " env
fi
[[ "$env" == "dev" || "$env" == "prod" ]] || die "Environment must be dev or prod, not '$env'."

repo=$(gh repo view --json nameWithOwner --jq .nameWithOwner) || die "Run this inside the repository."
gh api "repos/$repo/environments/$env" >/dev/null 2>&1 ||
  die "GitHub environment '$env' doesn't exist in $repo (Settings → Environments)."

# --- Connection string ---------------------------------------------------------------------
printf 'Paste the Neon connection string for %s (input is hidden), then press Enter:\n' "$env"
read -r -s DB_URL
echo
# Neon's "Connect" dialog can include the psql command or quotes around the URL: strip them.
DB_URL="${DB_URL#psql }"
DB_URL="${DB_URL#\'}"; DB_URL="${DB_URL%\'}"
DB_URL="${DB_URL#\"}"; DB_URL="${DB_URL%\"}"
[[ -n "$DB_URL" ]] || die "Nothing was entered; nothing was changed."

# --- Format check (only non-secret parts are ever shown) -----------------------------------
re='^postgres(ql)?://([^:@/]+):([^@/]+)@([^/:?]+)(:[0-9]+)?/([^?]+)(\?.*)?$'
[[ "$DB_URL" =~ $re ]] ||
  die "That doesn't look like postgresql://role:password@host/database. Nothing was changed."
role="${BASH_REMATCH[2]}"
host="${BASH_REMATCH[4]}"
database="${BASH_REMATCH[6]}"
query="${BASH_REMATCH[7]}"

[[ "$query" =~ [?\&]sslmode=(require|verify-ca|verify-full)(\&|$) ]] ||
  die "The string has no sslmode=require; the deploy refuses it without TLS. Nothing was changed."

case "$host" in
  ep-*-pooler.*) kind="Neon, pooled" ;;
  ep-*) kind="Neon, direct; the deploy derives the pooled host" ;;
  *) kind="not a Neon endpoint: used as given" ;;
esac

printf '\n  Environment: %s (%s)\n  Role:        %s\n  Host:        %s (%s)\n  Database:    %s\n\n' \
  "$env" "$repo" "$role" "$host" "$kind" "$database"

# --- Connection test -----------------------------------------------------------------------
if [[ -d node_modules/pg ]]; then
  printf 'Checking that the database answers (Neon may take a few seconds to wake up)... '
  if result=$(DB_URL="$DB_URL" node --no-warnings -e '
      const { Client } = require("pg");
      const c = new Client({ connectionString: process.env.DB_URL, connectionTimeoutMillis: 20000 });
      c.connect()
        .then(() => c.query("select current_user as u, current_database() as d"))
        .then((r) => { console.log(`ok (${r.rows[0].u} on ${r.rows[0].d})`); return c.end(); })
        .catch((e) => { console.log(`failed: ${e.message}`); process.exit(1); });
    ' 2>&1); then
    echo "$result"
  else
    echo "$result"
    read -r -p "The database didn't answer. Save the secret anyway? [y/N] " anyway
    [[ "$anyway" =~ ^[Yy]$ ]] || die "Nothing was changed."
  fi
else
  echo "Skipping the connection test (run npm ci first to enable it)."
fi

# --- Save ----------------------------------------------------------------------------------
read -r -p "Save this as DATABASE_URL for '$env'? [y/N] " confirm
[[ "$confirm" =~ ^[Yy]$ ]] || die "Nothing was changed."

printf '%s' "$DB_URL" | gh secret set DATABASE_URL --env "$env" --repo "$repo"
echo "Saved. GitHub now lists:"
gh secret list --env "$env" --repo "$repo"
if [[ "$env" == "dev" ]]; then
  echo "A running dev service picks it up on the next deploy (the next push to main)."
else
  echo "A running prod service picks it up on the next deploy (the next published release)."
fi
