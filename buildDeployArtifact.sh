#!/usr/bin/env bash
set -e

usage() {
  cat <<'EOF'
Usage: ./buildDeployArtifact.sh [OPTIONS]

  -c, --clean-cache  Also remove project-local build caches:
                     mls-wasm/target and node_modules/.cache/{rspack,.swc,jiti}.
                     Dependencies and global package caches are retained.
  -h, --help         Show this help and exit without building or deleting.

Every build clears out, bin, dist/deploy.tar.gz and generated MLS output files.
The existing deploy artifact is retained if dependency installation fails.
Before install/cleanup, documentation links are checked once. Interactive failures
offer safe docs/complete link autofix first. Declining autofix permits a separate
proceed-anyway prompt; accepted fixes must pass revalidation or the build stops.
Noninteractive failures and checker errors stop without edits or overrides.
EOF
}

CLEAN_CACHE=false
for arg in "$@"; do
  case "$arg" in
    -h|--help) usage; exit 0 ;;
    -c|--clean-cache) CLEAN_CACHE=true ;;
    *) echo "Unknown option: $arg" >&2; usage >&2; exit 2 ;;
  esac
done

# Determine project root (directory of this script)
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

DEPLOY_BASE_PATH="/chatApp"
TAR_FILE="dist/deploy.tar.gz"

if [ ! -f package.json ] || [ ! -f server-go/go.mod ]; then
  echo "Error: package.json and server-go/go.mod are required for a deployment build." >&2
  exit 1
fi

node scripts/check-plan-links.mjs --deploy

for parent in public public/mls-wasm mls-wasm mls-wasm/pkg dist; do
  if [ -L "$parent" ]; then
    echo "Refusing to clean through symbolic link: $parent" >&2
    exit 1
  fi
done
if [ "$CLEAN_CACHE" = true ]; then
  for parent in node_modules node_modules/.cache; do
    if [ -L "$parent" ]; then
      echo "Refusing to clean through symbolic link: $parent" >&2
      exit 1
    fi
  done
fi

# ----------------------- Node build -----------------------
if [ -f package.json ]; then
  if [ "${FORCE_NPM_CI:-0}" = "1" ]; then
    echo "FORCE_NPM_CI=1 set. Reinstalling Node dependencies..."
    npm ci
  else
    echo "Installing/updating Node dependencies without deleting node_modules..."
    npm install --no-audit --no-fund
  fi

  # Keep the last deployable artifact if dependency installation fails.
  echo "Cleaning up previous build directories..."
  rm -rf -- out bin
  rm -f -- dist/deploy.tar.gz \
    public/mls-wasm/chat_mls_wasm.js public/mls-wasm/chat_mls_wasm_bg.wasm \
    mls-wasm/pkg/chat_mls_wasm.js mls-wasm/pkg/chat_mls_wasm_bg.wasm \
    mls-wasm/pkg/chat_mls_wasm.d.ts mls-wasm/pkg/chat_mls_wasm_bg.wasm.d.ts
  if [ "$CLEAN_CACHE" = true ]; then
    echo "Cleaning project-local build caches..."
    rm -rf -- mls-wasm/target node_modules/.cache/rspack \
      node_modules/.cache/.swc node_modules/.cache/jiti
  fi

  echo "Running Rsbuild SPA build for deploy path $DEPLOY_BASE_PATH..."
  APP_BASE_PATH="$DEPLOY_BASE_PATH" npm run build
  echo "Node build succeeded."
fi

# Verify static site output
if [ ! -d out ]; then
  echo "Error: ./out directory missing after Node build."
  exit 1
fi

# Verify exported HTML uses deploy base path. Fail fast if artifact is stale/root-built.
if ! grep -q "${DEPLOY_BASE_PATH}/static/" out/index.html; then
  echo "Error: out/index.html is not built with base path '${DEPLOY_BASE_PATH}'."
  echo "Expected to find '${DEPLOY_BASE_PATH}/static/' in exported HTML."
  echo "Try forcing a fresh build: rm -rf out dist/deploy.tar.gz && ./buildDeployArtifact.sh"
  exit 1
fi

# ----------------------- Go build -----------------------
# The Go code lives in ./server-go (it contains its own go.mod)
if [ -f server-go/go.mod ]; then
  echo "Building Go server from ./server-go..."
  mkdir -p bin
  pushd server-go > /dev/null
  GOSUMDB=sum.golang.org GOTOOLCHAIN=auto GOOS=linux GOARCH=amd64 go build -o ../bin/server .
  popd > /dev/null
  if [ ! -f bin/server ]; then
    echo "Error: Go binary not found at bin/server after build."
    exit 1
  fi
  echo "Go build succeeded. Binary placed at bin/server."
fi

# --------------------- Package output --------------------
mkdir -p dist
# Add any additional config files here, e.g., cp config.yaml dist/

tar --exclude="*.asc" --exclude="*.pem" -czf "$TAR_FILE" out bin

echo "Package created at $TAR_FILE"
