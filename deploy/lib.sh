# shellcheck shell=bash
# Shared by the scripts in this folder. The caller sets NAME, the prefix of its messages, and VERSION.

ENV_FILE=.env.production
COMPOSE_FILE=compose.production.yml
START_TIMEOUT=240
RESULT_TIMEOUT=90

say() { echo "$NAME: $*"; }
fail() { say "$*" >&2; exit 1; }

# $VERSION wins over the version in the file, which only changes after a success.
setting() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1; }
compose() {
  local files=(-f "$COMPOSE_FILE") override
  # For example compose.scale.yml. A version from before that file runs without it.
  override=$(setting SENTINEL_COMPOSE_OVERRIDE)
  [ -z "$override" ] || [ ! -f "$override" ] || files+=(-f "$override")
  SENTINEL_VERSION=$VERSION docker compose --env-file "$ENV_FILE" "${files[@]}" "$@"
}
query() { compose exec -T postgres psql -U postgres -d sentinel -XAtc "$1"; }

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
  # nginx needs a few seconds to find the new container.
  deadline=$((SECONDS + 15))
  until expect 200 /healthz 2>/dev/null; do
    [ "$SECONDS" -lt "$deadline" ] || { expect 200 /healthz; return 1; }
    sleep 1
  done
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

# Deploys, backups and restores never run at the same time: a backup would make a migration time out.
lock() {
  mkdir -p backups
  chmod 700 backups
  exec 9>backups/.lock
  flock "$@" 9 || fail "another deploy, backup or restore is running"
}
