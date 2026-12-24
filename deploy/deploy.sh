#!/usr/bin/env bash
# Deploys one published commit on this server:
#
#   deploy/deploy.sh <full commit id>
#
# Dumps the database, migrates, starts the new images and tests them. If that fails, the previous
# version starts again. The database keeps its new migrations then, which older versions accept.
set -euo pipefail

ENV_FILE=.env.production
COMPOSE_FILE=compose.production.yml
DUMPS_TO_KEEP=5
START_TIMEOUT=240
RESULT_TIMEOUT=90

say() { echo "deploy: $*"; }
fail() { say "$*" >&2; exit 1; }

# $VERSION wins over the version in the file, which only changes after a success.
compose() { SENTINEL_VERSION=$VERSION docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"; }
setting() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1; }
query() { compose exec -T postgres psql -U postgres -d sentinel -XAtc "$1"; }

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

start() {
  compose up -d --no-build --wait --wait-timeout "$START_TIMEOUT" --remove-orphans
}

# Services without a health check would otherwise look fine between two crashes.
restarts() { compose ps -q | xargs docker inspect -f '{{.Name}} {{.State.Status}} {{.RestartCount}}' | sort; }

request() {
  local domain port
  domain=$(setting SENTINEL_DOMAIN)
  port=$(setting HTTPS_PORT)
  port=${port:-443}
  curl -sS -o /dev/null -w '%{http_code}' --max-time 15 --resolve "$domain:$port:127.0.0.1" "https://$domain:$port$1" "${@:2}"
}

expect() {
  local wanted=$1 got
  shift
  got=$(request "$@") || true
  [ "$got" = "$wanted" ] || { say "$1 answered ${got:-nothing} instead of $wanted" >&2; return 1; }
}

smoke_test() {
  local before since frequent deadline
  before=$(restarts) || return 1
  expect 200 /healthz || return 1
  expect 200 /login || return 1
  # Reaches Postgres and Redis. 503 would mean that one of them is out of reach.
  expect 401 /v1/auth/login -H 'Content-Type: application/json' -d '{"email":"deploy-check@example.invalid","password":"not-a-password"}' || return 1

  # A new result has passed the collector, Redis, the worker and Postgres.
  since=$(query "SELECT now()") || return 1
  frequent=$(query "SELECT count(*) FROM services WHERE check_interval_seconds <= 60") || return 1
  if [ "$frequent" -gt 0 ]; then
    deadline=$((SECONDS + RESULT_TIMEOUT))
    until [ "$(query "SELECT EXISTS (SELECT 1 FROM checks WHERE checked_at > '$since')")" = t ]; do
      [ "$SECONDS" -lt "$deadline" ] || { say "no check result arrived within ${RESULT_TIMEOUT}s" >&2; return 1; }
      sleep 2
    done
  else
    say "no service is checked at least once a minute, so check results were not tested"
  fi

  [ "$(restarts)" = "$before" ] || { say "a container stopped or restarted:" >&2; restarts >&2; return 1; }
}

main() {
  [[ "${1:-}" =~ ^[0-9a-f]{40}$ ]] || fail "usage: deploy/deploy.sh <full commit id>"
  local new=$1 previous checkout
  cd "$(dirname "${BASH_SOURCE[0]}")/.."
  [ -f "$ENV_FILE" ] || fail "$ENV_FILE is missing"
  mkdir -p backups
  chmod 700 backups
  exec 9>backups/.lock
  flock -n 9 || fail "another deploy is running"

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
  compose logs --tail 20 migrate api collector worker notifier dashboard >&2 || true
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
