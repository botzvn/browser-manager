#!/usr/bin/env bash
# update-core-lockfile.sh — Synchronize core.pnpm-lock.yaml with workspace dependencies
# Used automatically before docker builds to prevent ERR_PNPM_OUTDATED_LOCKFILE
set -euo pipefail

# Lấy thư mục gốc (cha của thư mục scripts)
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TEMP_DIR="$PROJECT_ROOT/scratch/temp-lock-gen"
if [[ -f "$PROJECT_ROOT/core.package.json" ]]; then
  PACKAGE_SOURCE="$PROJECT_ROOT/core.package.json"
  LOCK_SOURCE="$PROJECT_ROOT/core.pnpm-lock.yaml"
  WORKSPACE_SOURCE="$PROJECT_ROOT/core.pnpm-workspace.yaml"
  TSCONFIG_SOURCE="$PROJECT_ROOT/core.tsconfig.base.json"
  NPMRC_SOURCE="$PROJECT_ROOT/core.npmrc"
  WEB_PACKAGE_SOURCE="$PROJECT_ROOT/apps/web/package.core.json"
  API_PACKAGE_SOURCE="$PROJECT_ROOT/apps/api/package.core.json"
else
  PACKAGE_SOURCE="$PROJECT_ROOT/package.json"
  LOCK_SOURCE="$PROJECT_ROOT/pnpm-lock.yaml"
  WORKSPACE_SOURCE="$PROJECT_ROOT/pnpm-workspace.yaml"
  TSCONFIG_SOURCE="$PROJECT_ROOT/tsconfig.base.json"
  NPMRC_SOURCE="$PROJECT_ROOT/.npmrc"
  WEB_PACKAGE_SOURCE="$PROJECT_ROOT/apps/web/package.json"
  API_PACKAGE_SOURCE="$PROJECT_ROOT/apps/api/package.json"
fi

PNPM_VERSION="$(node -e 'const p=require(process.argv[1]); const m=/^pnpm@(.+)$/.exec(p.packageManager||""); if(!m) process.exit(1); process.stdout.write(m[1])' "$PACKAGE_SOURCE")" || {
  echo "Error: $PACKAGE_SOURCE must declare packageManager as pnpm@<version>" >&2
  exit 65
}

echo "[update-lockfile] Synchronizing core.pnpm-lock.yaml..."

rm -rf "$TEMP_DIR"
mkdir -p "$TEMP_DIR"
mkdir -p "$TEMP_DIR/apps/web"
mkdir -p "$TEMP_DIR/apps/api"
mkdir -p "$TEMP_DIR/packages/backend"
mkdir -p "$TEMP_DIR/packages/frontend"
mkdir -p "$TEMP_DIR/packages/humanize"
mkdir -p "$TEMP_DIR/packages/utils"

cp "$PACKAGE_SOURCE" "$TEMP_DIR/package.json"
if [[ -f "$LOCK_SOURCE" ]]; then
  cp "$LOCK_SOURCE" "$TEMP_DIR/pnpm-lock.yaml"
fi
cp "$WORKSPACE_SOURCE" "$TEMP_DIR/pnpm-workspace.yaml"
cp "$TSCONFIG_SOURCE" "$TEMP_DIR/tsconfig.base.json"
cp "$NPMRC_SOURCE" "$TEMP_DIR/.npmrc"

# Copy các package.json cần thiết cho core-build
cp "$WEB_PACKAGE_SOURCE" "$TEMP_DIR/apps/web/package.json"
cp "$API_PACKAGE_SOURCE" "$TEMP_DIR/apps/api/package.json"
cp "$PROJECT_ROOT/packages/backend/package.json" "$TEMP_DIR/packages/backend/package.json"
cp "$PROJECT_ROOT/packages/frontend/package.json" "$TEMP_DIR/packages/frontend/package.json"
cp "$PROJECT_ROOT/packages/humanize/package.json" "$TEMP_DIR/packages/humanize/package.json"
cp "$PROJECT_ROOT/packages/humanize/tsconfig.json" "$TEMP_DIR/packages/humanize/tsconfig.json"
cp "$PROJECT_ROOT/packages/utils/package.json" "$TEMP_DIR/packages/utils/package.json"

# Generate with the same Node/pnpm family used by the Docker core-build stage.
# Do not depend on the host Node version: older local Node installations cannot
# execute pnpm 10 and previously left the core lockfile stale.
docker run --rm \
  --platform linux/amd64 \
  -v "$TEMP_DIR:/repo" \
  -w /repo \
  node:20-bookworm-slim \
  sh -c "corepack enable && corepack prepare pnpm@$PNPM_VERSION --activate && pnpm install --no-frozen-lockfile --lockfile-only && pnpm install --frozen-lockfile --lockfile-only"

# Copy đè file lock lại gốc
cp "$TEMP_DIR/pnpm-lock.yaml" "$LOCK_SOURCE"

# Dọn dẹp
rm -rf "$TEMP_DIR"

echo "[update-lockfile] ✅ core.pnpm-lock.yaml is now up-to-date."
