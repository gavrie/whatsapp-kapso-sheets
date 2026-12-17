#!/usr/bin/env bash
# deploy.sh: deploy one person's copy of the Worker.
#
# Usage: scripts/deploy.sh <person> [--dry-run]
#
# Reads the settings from people/<person>.json and uploads the secrets from
# people/<person>.secrets.json (git-ignored). --dry-run only builds and checks,
# and works without the secrets file.
set -euo pipefail

usage() { echo "Usage: scripts/deploy.sh <person> [--dry-run]" >&2; exit 2; }

[ $# -ge 1 ] && [ $# -le 2 ] || usage
person=$1
dry_run=()
if [ $# -eq 2 ]; then
  [ "$2" = "--dry-run" ] || usage
  dry_run=(--dry-run)
fi

cd "$(dirname "$0")/.."

[ -f "people/$person.json" ] || { echo "deploy: people/$person.json does not exist" >&2; exit 1; }
secrets="people/$person.secrets.json"
secrets_args=()
if [ -f "$secrets" ]; then
  secrets_args=(--secrets-file "$secrets")
elif [ ${#dry_run[@]} -eq 0 ]; then
  echo "deploy: $secrets does not exist (see people/README.md)" >&2; exit 1
fi
[ -x node_modules/.bin/cf ] || { echo "deploy: run 'npm install' in $(pwd) first" >&2; exit 1; }

PERSON=$person node_modules/.bin/cf deploy ${secrets_args[@]+"${secrets_args[@]}"} ${dry_run[@]+"${dry_run[@]}"}
