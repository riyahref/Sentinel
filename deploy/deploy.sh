#!/usr/bin/env bash
# Deploys one published commit on this server:
#
#   deploy/deploy.sh <full commit id>
#
# Dumps the database, migrates, starts the new images and tests them. If that fails, the previous
# version starts again. The database keeps its new migrations then, which older versions accept.
set -euo pipefail

NAME=deploy
DUMPS_TO_KEEP=5
# shellcheck source=deploy/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# Readable only by the owner, because it holds password hashes and API key hashes.
dump_database() {
  local file
  file="backups/before-${VERSION:0:12}-$(date -u +%Y%m%dT%H%M%SZ).dump"
  compose up -d --no-build --wait --wait-timeout "$START_TIMEOUT" postgres || return 1
  (umask 077 && compose exec -T postgres pg_dump -U postgres -Fc sentinel >"$file") || return 1
  compose exec -T postgres pg_restore --list <"$file" >/dev/null || return 1
  say "database saved to $file"
  # shellcheck disable=SC2012 # The names are our own and hold no special characters.
  ls -1t backups/before-*.dump | tail -n +$((DUMPS_TO_KEEP + 1)) | xargs -r rm --
}

main() {
  [[ "${1:-}" =~ ^[0-9a-f]{40}$ ]] || fail "usage: deploy/deploy.sh <full commit id>"
  local new=$1 previous checkout
  cd "$(dirname "${BASH_SOURCE[0]}")/.."
  [ -f "$ENV_FILE" ] || fail "$ENV_FILE is missing"
  lock -n

  previous=$(setting SENTINEL_VERSION)
  checkout=$(git rev-parse HEAD)
  VERSION=$new
  [ -z "$(git status --porcelain --untracked-files=no)" ] || fail "this folder has local changes, see: git status"
  git fetch --quiet origin
  git cat-file -e "$new:$COMPOSE_FILE" 2>/dev/null || fail "$new is unknown or older than this way of deploying"

  # Nothing that runs is replaced before this block has succeeded.
  git checkout --quiet --detach "$new"
  if ! { compose pull --quiet --policy missing && dump_database; }; then
    git checkout --quiet --detach "$checkout"
    fail "could not prepare $new. The running version was left alone"
  fi

  say "starting $new"
  if start && smoke_test; then
    if grep -q '^SENTINEL_VERSION=' "$ENV_FILE"; then
      sed -i "s/^SENTINEL_VERSION=.*/SENTINEL_VERSION=$new/" "$ENV_FILE"
    else
      echo "SENTINEL_VERSION=$new" >>"$ENV_FILE"
    fi
    say "$new is running"
    return
  fi

  say "$new failed. Its last log lines:" >&2
  compose logs --tail 20 migrate api collector worker notifier ai-worker dashboard >&2 || true
  # Versions from before Phase 0 ignore roles, so they are never started again. They lack this file.
  if [ -z "$previous" ] || [ "$previous" = "$new" ] || ! git cat-file -e "$previous:$COMPOSE_FILE" 2>/dev/null; then
    fail "there is no earlier version to go back to"
  fi
  say "going back to $previous"
  VERSION=$previous
  git checkout --quiet --detach "$previous"
  if start && smoke_test; then
    fail "$new was not deployed. $previous is running again"
  fi
  fail "$new failed and $previous did not start either. This needs a person, see deploy/DEPLOYMENT_GUIDE.md"
}

# Read completely before it runs, because git checkout may replace this file.
main "$@"; exit
