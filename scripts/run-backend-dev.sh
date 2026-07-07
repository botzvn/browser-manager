#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$DIR/.." && pwd)"
ENV_FILE_ARGS=""
if [[ -f "$ROOT_DIR/.env" ]]; then
  source "$ROOT_DIR/.env"
  ENV_FILE_ARGS="--env-file $ROOT_DIR/.env"
elif [[ -f "$ROOT_DIR/apps/api/.env" ]]; then
  source "$ROOT_DIR/apps/api/.env"
  ENV_FILE_ARGS="--env-file $ROOT_DIR/apps/api/.env"
fi

WORKSPACE_DIR="${WORKSPACE_DIR:-$(dirname "$ROOT_DIR")}"
CHROMIUM_DIR="${CHROMIUM_LINUX_DIR:-$HOME/Documents/browser-patch/chromium-linux-x64}/src/out/Release-linux-x64"

CONTAINER_NAME="${BOTZVN_CONTAINER_NAME:-botzvn-browser-aio}"
IMAGE_NAME="${BOTZVN_MANAGER_IMAGE:-botzvn/browser-aio:latest}"
NM_VOLUME="${BOTZVN_CORE_NM_VOLUME:-botzvn-backend-core-nm}"
HOST_PORT="${BOTZVN_MANAGER_HOST_PORT:-8082}"

echo "Stopping existing container $CONTAINER_NAME if running..."
docker stop "$CONTAINER_NAME" 2>/dev/null || true
docker rm "$CONTAINER_NAME" 2>/dev/null || true

BACKEND_DIR="$(cd "$ROOT_DIR/apps/api" && pwd)"
BACKEND_CORE_DIR="$(cd "$ROOT_DIR/packages/backend" && pwd)"

# ── Build native node_modules into named volume (once, or when package.json changes) ──
# Uses node:20-bookworm-slim + build tools — mirrors Dockerfile Stage 1 exactly.
PKG_HASH_FILE="$ROOT_DIR/node_modules/.cache/.botzvn-backend-core-pkg-hash"
mkdir -p "$(dirname "$PKG_HASH_FILE")"
# Clean package.json for docker installation (remove workspace deps)
node -e "
  const fs = require('fs');
  const pkg = JSON.parse(fs.readFileSync('$BACKEND_CORE_DIR/package.json', 'utf8'));
  for (const key of Object.keys(pkg.dependencies || {})) {
    if (pkg.dependencies[key].startsWith('workspace:')) {
      delete pkg.dependencies[key];
    }
  }
  fs.writeFileSync('$ROOT_DIR/node_modules/.cache/core-package.json', JSON.stringify(pkg, null, 2));
"

PKG_HASH=$(md5 -q "$ROOT_DIR/node_modules/.cache/core-package.json" 2>/dev/null || md5sum "$ROOT_DIR/node_modules/.cache/core-package.json" 2>/dev/null | awk '{print $1}')
STORED_HASH=$(cat "$PKG_HASH_FILE" 2>/dev/null || echo "")
VOLUME_EXISTS=$(docker volume inspect "$NM_VOLUME" 2>/dev/null | grep -c '"Name"' || true)
VOLUME_DEPS_READY=0
if [[ "$VOLUME_EXISTS" -gt 0 ]]; then
  VOLUME_DEPS_READY=$(docker run --rm \
    -v "$NM_VOLUME:/app/node_modules:ro" \
    node:20-bookworm-slim \
    sh -c 'test -f /app/node_modules/knex/package.json && test -f /app/node_modules/better-sqlite3/package.json' \
    >/dev/null 2>&1 && echo 1 || echo 0)
fi

if [[ "$VOLUME_EXISTS" -eq 0 || "$PKG_HASH" != "$STORED_HASH" || "$VOLUME_DEPS_READY" -eq 0 ]]; then
  echo "📦 Building native deps for backend-core (linux/amd64) — runs only once or when package.json changes..."
  docker volume create "$NM_VOLUME" 2>/dev/null || true
  docker run --rm \
    --platform linux/amd64 \
    -v "$ROOT_DIR/node_modules/.cache/core-package.json:/app/package.json:ro" \
    -v "$NM_VOLUME:/app/node_modules" \
    -w /app \
    node:20-bookworm-slim \
    sh -c "apt-get update -qq && apt-get install -y -qq --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/* && npm install"
  echo "$PKG_HASH" > "$PKG_HASH_FILE"
  echo "✅ Native deps built and cached in volume: $NM_VOLUME"
else
  echo "✅ Using cached native deps (volume: $NM_VOLUME)."
fi

# ── Start main container ──
echo "Starting container $CONTAINER_NAME..."
docker run -d \
  --name "$CONTAINER_NAME" \
  $ENV_FILE_ARGS \
  --platform linux/amd64 \
  --net bridge \
  -p "127.0.0.1:${HOST_PORT}:8080" \
  --shm-size 1g \
  -v "$BACKEND_DIR/public:/repo/apps/api/public:ro" \
  -v "$CHROMIUM_DIR:/chromium:ro" \
  -v "$WORKSPACE_DIR/.botzvn-manager-data:/data" \
  -v "$ROOT_DIR/packages:/repo/packages:ro" \
  -v "$ROOT_DIR/scripts:/repo/scripts:ro" \
  -v "$BACKEND_DIR/src:/repo/apps/api/src:ro" \
  -v "$BACKEND_CORE_DIR/src:/repo/packages/backend/src:ro" \
  -v "$BACKEND_CORE_DIR/package.json:/repo/packages/backend/package.json:ro" \
  -v "$NM_VOLUME:/repo/packages/backend/node_modules" \
  -e DEFAULT_BOTZVN_TOKEN="${DEFAULT_BOTZVN_TOKEN:-}" \
  -e BROWSER_PATH="/chromium/botzvn" \
  -e MANAGER_DATA_DIR="/data" \
  -e NODE_ENV="development" \
  -e PORT=8080 \
  -w /repo/apps/api \
  "$IMAGE_NAME" \
  sh -c "
    mkdir -p node_modules/@botzvn &&
    ln -sfn /repo/packages/backend node_modules/@botzvn/backend &&
    ln -sfn /repo/packages/humanize node_modules/@botzvn/humanize &&
    ln -sfn /repo/packages/utils node_modules/@botzvn/utils &&
    mkdir -p /repo/packages/backend/node_modules/@botzvn &&
    ln -sfn /repo/packages/humanize /repo/packages/backend/node_modules/@botzvn/humanize &&
    ln -sfn /repo/packages/utils /repo/packages/backend/node_modules/@botzvn/utils &&
    node ../../scripts/dev-api-watcher.mjs
  "

echo "✅ Container $CONTAINER_NAME recreated successfully in dev mode."
echo "   Follow logs: docker logs -f $CONTAINER_NAME"
echo ""
echo "   💡 To rebuild native deps manually: rm $PKG_HASH_FILE && docker volume rm $NM_VOLUME"
