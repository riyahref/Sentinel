#!/usr/bin/env bash
# Restores a backup:
#
#   deploy/restore.sh sentinel-....tar.age < private-age-key    an encrypted backup
#   deploy/restore.sh backups/before-....dump                   a dump made by deploy.sh
#   deploy/restore.sh --check <file>                            only proves that the file can be restored
#
# The backup goes into a new database first. Only when that is complete does it take the place of the
# current one, which is kept under another name.
set -euo pipefail

NAME=restore
# shellcheck source=deploy/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

admin_query() { compose exec -T postgres psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 -c "$1"; }

# Both renames happen or neither does.
swap_databases() {
  admin_query "BEGIN; ALTER DATABASE sentinel RENAME TO $2; ALTER DATABASE $1 RENAME TO sentinel; COMMIT;"
}

# Migrates the restored database and starts an API of its own on it, next to the running one.
check_api() {
  local container ok=1
  DATABASE_URL="postgres://postgres:$(setting POSTGRES_PASSWORD)@postgres:5432/$1"
  export DATABASE_URL
  compose run --rm -T --no-deps -e DATABASE_URL migrate </dev/null || return 1
  container=$(compose run -d --no-deps -e DATABASE_URL api) || return 1
  for _ in $(seq 60); do
    if docker exec "$container" wget -q -O /dev/null http://127.0.0.1:3000/healthz 2>/dev/null; then ok=0; break; fi
    sleep 1
  done
  [ "$ok" = 0 ] || docker logs --tail 20 "$container" >&2
  docker rm -f "$container" >/dev/null
  return "$ok"
}

main() {
  local check=false file kind=encrypted stamp restored old
  if [ "${1:-}" = --check ]; then check=true; shift; fi
  [ -f "${1:-}" ] || fail "usage: deploy/restore.sh [--check] <file>"
  file=$(realpath "$1")
  [[ "$file" != *.dump ]] || kind=plain
  cd "$(dirname "${BASH_SOURCE[0]}")/.."
  VERSION=$(setting SENTINEL_VERSION)
  lock -n

  stamp=$(date -u +%Y%m%d%H%M%S)
  restored=sentinel_restored_$stamp
  old=sentinel_before_restore_$stamp
  compose --profile backup run --rm -T --no-deps --user "$(id -u):$(id -g)" -v "$file:/restore/input:ro" \
    backup restore-database "$restored" "$kind" || fail "the backup could not be restored. Nothing was changed"

  if $check; then
    if check_api "$restored"; then
      admin_query "DROP DATABASE $restored WITH (FORCE)"
      say "the backup is good: it was restored, migrated, and the API starts on it"
      return
    fi
    admin_query "DROP DATABASE $restored WITH (FORCE)"
    fail "the API does not start on the restored database"
  fi

  say "replacing the current database"
  compose stop api collector worker notifier ai-worker
  if swap_databases "$restored" "$old" && start && smoke_test; then
    say "done. Everyone has to sign in again"
    say "check users and service keys that were removed or replaced since the backup: they are back"
    say "the replaced database is kept. Remove it when you are sure:"
    say "  docker compose --env-file $ENV_FILE -f $COMPOSE_FILE exec postgres dropdb -U postgres $old"
    return
  fi

  say "the restored database does not work. Going back to the current one" >&2
  compose stop api collector worker notifier ai-worker
  if [ "$(admin_query "SELECT 'found' FROM pg_database WHERE datname = '$old'" | grep -c found)" = 1 ]; then
    swap_databases "$old" "$restored" || fail "the databases could not be swapped back: $old is the current one"
  fi
  start || fail "Sentinel did not start again. This needs a person"
  admin_query "DROP DATABASE IF EXISTS $restored WITH (FORCE)" || true
  fail "the current database is in use again"
}

main "$@"; exit
