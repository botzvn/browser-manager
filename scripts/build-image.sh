#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BROWSER_DIR="${BOTZVN_CHROMIUM_DIR:-$ROOT_DIR/browser}"
LOCK_UPDATE_SCRIPT="$ROOT_DIR/scripts/update-core-lockfile.sh"

# Docker core-build consumes core.pnpm-lock.yaml rather than the full workspace
# lockfile. Keep it synchronized before frozen install validates the build.
"$LOCK_UPDATE_SCRIPT"

if [[ -n "${1:-}" ]]; then
  TAG="$1"
else
  read -rp "Enter image tag [latest]: " TAG
  TAG="${TAG:-latest}"
fi

IMAGE="${IMAGE:-botzvn/browser-aio:$TAG}"
BASE_IMAGE="${BOTZVN_BASE_IMAGE:-botzvn/browser-base:$TAG}"

mkdir -p "$BROWSER_DIR"
printf '%s\n' '*.tar.gz' '*.tgz' '*.zip' '*.DS_Store' > "$BROWSER_DIR/.dockerignore"

if [[ ! -x "$BROWSER_DIR/botzvn" ]]; then
  archives=("$BROWSER_DIR"/*.tar.gz)
  if [[ -f "${archives[0]}" ]]; then
    echo "[build-image] Extracting $(basename "${archives[0]}")"
    tar -xzf "${archives[0]}" -C "$BROWSER_DIR"
  fi
fi

if [[ ! -x "$BROWSER_DIR/botzvn" ]]; then
  echo "Error: BotZVN Linux x64 binary not found at $BROWSER_DIR/botzvn" >&2
  echo "Place botzvn-linux-x64.tar.gz in ./browser/ or set BOTZVN_CHROMIUM_DIR." >&2
  exit 66
fi

echo "[build-image] Image:        $IMAGE"
echo "[build-image] Runtime base: $BASE_IMAGE"
echo "[build-image] Browser:      $BROWSER_DIR/botzvn"

docker build \
  --platform linux/amd64 \
  --build-context chromium_bin="$BROWSER_DIR" \
  --build-context botzvn_browser_base="docker-image://$BASE_IMAGE" \
  --build-arg BOTZVN_RUNTIME_BASE=botzvn_browser_base \
  -f "$ROOT_DIR/docker/Dockerfile" \
  -t "$IMAGE" \
  "$ROOT_DIR"

echo "✅ Build complete: $IMAGE"

if [[ "${NO_PUSH:-}" != "1" ]]; then
  read -rp "Push to Docker Hub? [y/N]: " PUSH
  if [[ "$PUSH" =~ ^[yY]$ ]]; then
    docker push "$IMAGE"
  fi
fi
