#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEST_DIR="$(mktemp -d)"
trap 'rm -f -- "$TEST_DIR/out/index.html" "$TEST_DIR/out/index [conflicted].html" "$TEST_DIR/go" "$TEST_DIR/lsof" "$TEST_DIR/result" "$TEST_DIR/result.reset" "$TEST_DIR/port-checks"; rmdir -- "$TEST_DIR/out" "$TEST_DIR"' EXIT
mkdir "$TEST_DIR/out"

cat > "$TEST_DIR/lsof" <<'EOF'
#!/bin/bash
if [[ -n "${TEST_PORT_LOG:-}" ]]; then
    printf '%s\n' "$*" >> "$TEST_PORT_LOG"
fi
if [[ "${TEST_PORT_IN_USE:-0}" == 1 ]]; then
    echo 12345
    exit 0
fi
exit 1
EOF
cat > "$TEST_DIR/go" <<'EOF'
#!/bin/bash
if [[ "${2:-}" == "./cmd/reset-state" ]]; then
    printf '%s\n' "$@" > "$TEST_RESULT.reset"
    if [[ "${TEST_RESET_FAIL:-0}" == 1 ]]; then
        exit 1
    fi
    exit 0
fi
printf '%s\n%s\n%s\n' "$APP_BASE_PATH" "$OUT_DIR" "$PORT" > "$TEST_RESULT"
EOF
chmod +x "$TEST_DIR/lsof" "$TEST_DIR/go"

run_case() {
    local html="$1" expected="$2" override="${3:-}"
    printf '%s\n' "$html" > "$TEST_DIR/out/index.html"
    PATH="$TEST_DIR:$PATH" GO_CMD="$TEST_DIR/go" TEST_RESULT="$TEST_DIR/result" \
        OUT_DIR="$TEST_DIR/out" APP_BASE_PATH="$override" PORT=31234 \
        bash "$SCRIPT_DIR/start.sh" > /dev/null
    mapfile -t actual < "$TEST_DIR/result"
    if [[ "${actual[0]}" != "$expected" || "${actual[1]}" != "$TEST_DIR/out" || "${actual[2]}" != 31234 ]]; then
        printf 'Unexpected startup configuration: expected prefix %q, got %q\n' "$expected" "${actual[0]}" >&2
        exit 1
    fi
}

printf '%s\n' '<script src="/old/static/js/index.js"></script>' > "$TEST_DIR/out/index [conflicted].html"
run_case '<script src="/static/js/index.js"></script>' ''
run_case '<script src="/chatApp/static/js/index.js"></script>' '/chatApp'
run_case '<script src="/one/two/static/js/index.js"></script>' '/one/two'
run_case '<script src="/_next/static/js/index.js"></script>' ''
run_case '<script src="/chatApp/_next/static/js/index.js"></script>' '/chatApp'
run_case '<script src="/chatApp/static/js/index.js"></script>' '/override' '/override'

rm -- "$TEST_DIR/out/index.html"
output=$(PATH="$TEST_DIR:$PATH" GO_CMD="$TEST_DIR/go" TEST_RESULT="$TEST_DIR/result" \
    OUT_DIR="$TEST_DIR/out" APP_BASE_PATH='' bash "$SCRIPT_DIR/start.sh" 2>&1)
if [[ "$output" != *'index.html is missing or unreadable'* ]]; then
    echo 'Expected a warning for a missing client build' >&2
    exit 1
fi

help=$(bash "$SCRIPT_DIR/start.sh" --help)
[[ "$help" == *'--fresh'* && "$help" == *'--reset-identity'* ]] || {
    echo 'Expected startup help to describe reset options' >&2
    exit 1
}
if bash "$SCRIPT_DIR/start.sh" --reset-identity > /dev/null 2>&1 ||
   bash "$SCRIPT_DIR/start.sh" --unknown > /dev/null 2>&1; then
    echo 'Expected invalid startup options to fail' >&2
    exit 1
fi
PATH="$TEST_DIR:$PATH" GO_CMD="$TEST_DIR/go" TEST_RESULT="$TEST_DIR/result" TEST_PORT_LOG="$TEST_DIR/port-checks" \
    OUT_DIR="$TEST_DIR/out" PORT=31234 bash "$SCRIPT_DIR/start.sh" -f -k > /dev/null 2>&1
grep -q -- '^--reset-identity$' "$TEST_DIR/result.reset"
if [[ $(wc -l < "$TEST_DIR/port-checks") -ne 1 ]]; then
    echo 'Fresh reset must not run the ordinary restart process-killing check' >&2
    exit 1
fi
rm -- "$TEST_DIR/result.reset"
rm -- "$TEST_DIR/result"
if PATH="$TEST_DIR:$PATH" GO_CMD="$TEST_DIR/go" TEST_RESULT="$TEST_DIR/result" \
    TEST_RESET_FAIL=1 OUT_DIR="$TEST_DIR/out" PORT=31234 \
    bash "$SCRIPT_DIR/start.sh" --fresh > /dev/null 2>&1; then
    echo 'Expected a reset failure to stop startup' >&2
    exit 1
fi
if [[ -e "$TEST_DIR/result" ]]; then
    echo 'Server started despite a reset failure' >&2
    exit 1
fi
rm -- "$TEST_DIR/result.reset"
PATH="$TEST_DIR:$PATH" GO_CMD="$TEST_DIR/go" TEST_RESULT="$TEST_DIR/result" \
    OUT_DIR="$TEST_DIR/out" PORT=31234 bash "$SCRIPT_DIR/start_fresh.sh" > /dev/null 2>&1
if grep -q -- '^--reset-identity$' "$TEST_DIR/result.reset"; then
    echo 'Fresh wrapper must retain signing keys by default' >&2
    exit 1
fi
rm -- "$TEST_DIR/result.reset"
if PATH="$TEST_DIR:$PATH" GO_CMD="$TEST_DIR/go" TEST_RESULT="$TEST_DIR/result" \
    TEST_PORT_IN_USE=1 OUT_DIR="$TEST_DIR/out" PORT=31234 \
    bash "$SCRIPT_DIR/start.sh" --fresh > /dev/null 2>&1; then
    echo 'Fresh reset must refuse an active port' >&2
    exit 1
fi
if [[ -e "$TEST_DIR/result.reset" ]]; then
    echo 'Fresh reset ran despite an active port' >&2
    exit 1
fi

echo 'Startup configuration tests passed.'
