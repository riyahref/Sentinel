#!/usr/bin/env bash
# Makes one encrypted backup and copies it off this server. Run it every night. Settings: .env.backup
set -euo pipefail

NAME=backup
# shellcheck source=deploy/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

main() {
  local remote options=()
  cd "$(dirname "${BASH_SOURCE[0]}")/.."
  [ -f .env.backup ] || fail ".env.backup is missing, see .env.backup.example"
  VERSION=$(setting SENTINEL_VERSION)
  # A deploy takes a few minutes.
  lock -w 1800
  # A path is a folder on this server, such as a mounted network drive.
  remote=$(sed -n 's/^BACKUP_REMOTE=//p' .env.backup | tail -n 1)
  if [[ "$remote" = /* ]]; then
    [ -d "$remote" ] || fail "the folder $remote does not exist"
    options=(--user "$(id -u):$(id -g)" -v "$remote:$remote")
  fi
  compose --profile backup run --rm -T --no-deps "${options[@]}" backup </dev/null
}

main "$@"; exit
