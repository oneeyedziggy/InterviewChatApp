#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TEST_DIR="$(mktemp -d "${TMPDIR:-/tmp}/interview-build-test.XXXXXXXX")"
cleanup() {
  case "$TEST_DIR" in
    "${TMPDIR:-/tmp}"/interview-build-test.*) rm -rf -- "$TEST_DIR" ;;
    *) echo "Refusing unexpected test cleanup path: $TEST_DIR" >&2; exit 1 ;;
  esac
}
trap cleanup EXIT

mkdir -p "$TEST_DIR/tools" "$TEST_DIR/server-go" "$TEST_DIR/out" "$TEST_DIR/bin" \
  "$TEST_DIR/dist" "$TEST_DIR/public/mls-wasm" "$TEST_DIR/mls-wasm/pkg" \
  "$TEST_DIR/mls-wasm/target" "$TEST_DIR/node_modules/.cache/rspack" \
  "$TEST_DIR/node_modules/.cache/.swc" "$TEST_DIR/node_modules/.cache/jiti" \
  "$TEST_DIR/src/modules" "$TEST_DIR/scripts" "$TEST_DIR/docs/planned-phases" "$TEST_DIR/docs/complete"
cp "$ROOT/buildDeployArtifact.sh" "$TEST_DIR/buildDeployArtifact.sh"
cp "$ROOT/scripts/check-plan-links.mjs" "$TEST_DIR/scripts/check-plan-links.mjs"
printf '# Registry\n\n## phase-01\n\nStatus: complete\nFile: [Example](../complete/phase-01-example.md)\n' \
  > "$TEST_DIR/docs/planned-phases/INDEX.md"
printf '# Example\n' > "$TEST_DIR/docs/complete/phase-01-example.md"
printf '{}\n' > "$TEST_DIR/package.json"
printf 'module fixture\n' > "$TEST_DIR/server-go/go.mod"
printf 'tracked release\n' > "$TEST_DIR/src/modules/bundled-releases.json"
for path in out/old bin/old dist/deploy.tar.gz public/mls-wasm/chat_mls_wasm.js \
  public/mls-wasm/chat_mls_wasm_bg.wasm mls-wasm/pkg/chat_mls_wasm.js \
  mls-wasm/pkg/chat_mls_wasm_bg.wasm mls-wasm/pkg/chat_mls_wasm.d.ts \
  mls-wasm/pkg/chat_mls_wasm_bg.wasm.d.ts mls-wasm/target/cache \
  node_modules/.cache/rspack/cache node_modules/.cache/.swc/cache node_modules/.cache/jiti/cache; do
  printf 'old\n' > "$TEST_DIR/$path"
done

cat > "$TEST_DIR/tools/npm" <<'EOF'
#!/bin/bash
set -euo pipefail
if [[ "$1" == install || "$1" == ci ]]; then
  [[ "${BUILD_TEST_NPM_FAIL:-0}" != 1 ]]
elif [[ "$1 $2" == 'run build' ]]; then
  [[ ! -e out/old && ! -e bin/old && ! -e dist/deploy.tar.gz ]]
  [[ ! -e public/mls-wasm/chat_mls_wasm.js && ! -e public/mls-wasm/chat_mls_wasm_bg.wasm ]]
  [[ ! -e mls-wasm/pkg/chat_mls_wasm.js && ! -e mls-wasm/pkg/chat_mls_wasm_bg.wasm ]]
  [[ ! -e mls-wasm/pkg/chat_mls_wasm.d.ts && ! -e mls-wasm/pkg/chat_mls_wasm_bg.wasm.d.ts ]]
  [[ "$APP_BASE_PATH" == /chatApp ]]
  mkdir -p out
  printf '<script src="/chatApp/static/js/app.js"></script>\n' > out/index.html
else
  exit 1
fi
EOF
cat > "$TEST_DIR/tools/go" <<'EOF'
#!/bin/bash
set -euo pipefail
[[ "$1" == build && "$2" == -o && "$3" == ../bin/server ]]
printf 'new server\n' > ../bin/server
EOF
chmod +x "$TEST_DIR/tools/npm" "$TEST_DIR/tools/go"
export PATH="$TEST_DIR/tools:$PATH"

help=$(bash "$TEST_DIR/buildDeployArtifact.sh" --help)
[[ "$help" == *'--clean-cache'* && "$help" == *'--help'* ]]
if bash "$TEST_DIR/buildDeployArtifact.sh" --unknown > /dev/null 2>&1; then
  echo 'Expected invalid build option to fail' >&2
  exit 1
fi
[[ -f "$TEST_DIR/out/old" && -f "$TEST_DIR/dist/deploy.tar.gz" ]]
printf '[Missing](docs/planned-phases/INDEX.md#unknown)\n' > "$TEST_DIR/README.md"
if bash "$TEST_DIR/buildDeployArtifact.sh" < /dev/null > "$TEST_DIR/check.log" 2>&1; then
  echo 'Expected invalid links to stop a noninteractive build' >&2
  exit 1
fi
grep -q 'noninteractive builds stop' "$TEST_DIR/check.log"
[[ -f "$TEST_DIR/out/old" && -f "$TEST_DIR/dist/deploy.tar.gz" ]]
printf '[Example](docs/planned-phases/INDEX.md#phase-01)\n' > "$TEST_DIR/README.md"
mv "$TEST_DIR/scripts/check-plan-links.mjs" "$TEST_DIR/scripts/check-plan-links.saved"
if bash "$TEST_DIR/buildDeployArtifact.sh" < /dev/null > /dev/null 2>&1; then
  echo 'Expected a missing checker to stop the build' >&2
  exit 1
fi
mv "$TEST_DIR/scripts/check-plan-links.saved" "$TEST_DIR/scripts/check-plan-links.mjs"
[[ -f "$TEST_DIR/out/old" && -f "$TEST_DIR/dist/deploy.tar.gz" ]]
mv "$TEST_DIR/package.json" "$TEST_DIR/package.saved"
if bash "$TEST_DIR/buildDeployArtifact.sh" > /dev/null 2>&1; then
  echo 'Expected a missing package manifest to stop the build' >&2
  exit 1
fi
mv "$TEST_DIR/package.saved" "$TEST_DIR/package.json"
[[ -f "$TEST_DIR/out/old" && -f "$TEST_DIR/dist/deploy.tar.gz" ]]
if BUILD_TEST_NPM_FAIL=1 bash "$TEST_DIR/buildDeployArtifact.sh" > /dev/null 2>&1; then
  echo 'Expected failed installation to stop the build' >&2
  exit 1
fi
[[ -f "$TEST_DIR/out/old" && -f "$TEST_DIR/dist/deploy.tar.gz" ]]

bash "$TEST_DIR/buildDeployArtifact.sh" > /dev/null
[[ -f "$TEST_DIR/dist/deploy.tar.gz" && -f "$TEST_DIR/mls-wasm/target/cache" ]]
[[ -f "$TEST_DIR/node_modules/.cache/jiti/cache" && -f "$TEST_DIR/src/modules/bundled-releases.json" ]]
bash "$TEST_DIR/buildDeployArtifact.sh" > "$TEST_DIR/check.log"
[[ "$(grep -c 'Plan/documentation links passed' "$TEST_DIR/check.log")" == 1 ]]

bash "$TEST_DIR/buildDeployArtifact.sh" --clean-cache > /dev/null
[[ -f "$TEST_DIR/dist/deploy.tar.gz" && -d "$TEST_DIR/node_modules" ]]
[[ ! -e "$TEST_DIR/mls-wasm/target" && ! -e "$TEST_DIR/node_modules/.cache/rspack" ]]
[[ ! -e "$TEST_DIR/node_modules/.cache/.swc" && ! -e "$TEST_DIR/node_modules/.cache/jiti" ]]

echo 'Deployment build cleanup tests passed.'
