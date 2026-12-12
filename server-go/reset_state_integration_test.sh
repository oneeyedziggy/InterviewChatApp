#!/bin/bash
set -euo pipefail

if [[ $# != 1 ]]; then
  echo 'Usage: bash reset_state_integration_test.sh <Linux reset helper path>' >&2
  exit 2
fi
HELPER="$1"
if [[ "$HELPER" == *\\* ]] && command -v wslpath > /dev/null 2>&1; then
  HELPER="$(wslpath -u "$HELPER")"
fi
TEST_DIR="$(mktemp -d "${TMPDIR:-/tmp}/interview-reset-test.XXXXXXXX")"
cleanup() {
  case "$TEST_DIR" in
    "${TMPDIR:-/tmp}"/interview-reset-test.*) rm -rf -- "$TEST_DIR" ;;
    *) echo "Refusing unexpected test cleanup path: $TEST_DIR" >&2; exit 1 ;;
  esac
}
trap cleanup EXIT

mkdir "$TEST_DIR/data" "$TEST_DIR/external"
DATABASE="$TEST_DIR/data/chat-state.sqlite3"
EXTERNAL="$TEST_DIR/external/tenant.sqlite3"
printf 'fixture' > "$DATABASE"
printf 'fixture' > "$EXTERNAL"
printf 'fixture' > "$EXTERNAL-wal"
printf 'key' > "$TEST_DIR/data/server-gpg-private-key.asc"
printf '{"servers":[{"id":"tenant","dbPath":"%s"}]}\n' "$EXTERNAL" > "$TEST_DIR/data/servers_index.json"

exec 9< "$DATABASE"
if SERVER_DATA_DIR="$TEST_DIR/data" "$HELPER" > "$TEST_DIR/result" 2>&1; then
  echo 'Reset must refuse an open database' >&2
  exit 1
fi
grep -q 'in use' "$TEST_DIR/result"
[[ -f "$DATABASE" && -f "$EXTERNAL" && -f "$TEST_DIR/data/servers_index.json" ]]
exec 9<&-

SERVER_DATA_DIR="$TEST_DIR/data" "$HELPER" > "$TEST_DIR/result" 2>&1
[[ ! -e "$DATABASE" && ! -e "$EXTERNAL" && ! -e "$EXTERNAL-wal" ]]
[[ ! -e "$TEST_DIR/data/servers_index.json" && -f "$TEST_DIR/data/server-gpg-private-key.asc" ]]
echo 'Reset file-use integration test passed.'
