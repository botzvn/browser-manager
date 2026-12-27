# BotZVN Manager — Dockerfile
# Build: docker build --build-context chromium_bin=./browser --build-context botzvn_browser_base=docker-image://botzvn/browser-base:latest -t botzvn/browser-aio:latest .

ARG BOTZVN_RUNTIME_BASE=botzvn_browser_base

# ── Browser bundle cleanup ───────────────────────────────────────────────────
FROM node:20-bookworm-slim AS chromium-bundle

WORKDIR /chromium

COPY --from=chromium_bin . ./
RUN find . -type f \( -name "*.tar.gz" -o -name "*.tgz" -o -name "*.zip" \) -delete

# ── Core build: frontend build + production backend deps only ────────────────
FROM node:20-bookworm-slim AS core-build

WORKDIR /repo

COPY package.json ./package.json
COPY pnpm-lock.yaml ./pnpm-lock.yaml
COPY pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY tsconfig.base.json ./tsconfig.base.json
COPY .npmrc ./.npmrc
COPY apps/web/package.json ./apps/web/package.json
COPY apps/api/package.json ./apps/api/package.json
COPY packages/backend/package.json ./packages/backend/package.json
COPY packages/browser-tool-contracts/package.json ./packages/browser-tool-contracts/package.json
COPY packages/frontend/package.json ./packages/frontend/package.json
COPY packages/utils/package.json ./packages/utils/package.json

RUN apt-get update -qq \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

RUN corepack enable && pnpm install --frozen-lockfile

COPY apps/web ./apps/web
COPY packages/frontend ./packages/frontend
COPY packages/backend/src ./packages/backend/src
COPY packages/browser-tool-contracts ./packages/browser-tool-contracts
COPY packages/utils/src ./packages/utils/src
COPY apps/api/src/server.js ./apps/api/src/server.js

RUN pnpm --filter @botzvn/browser-tool-contracts build
RUN BOTZVN_RUNTIME=web pnpm --filter @botzvn/web build
RUN pnpm --filter @botzvn/api deploy --prod /app \
    && node -e "const fs=require('fs'); const p=require('/app/package.json'); p.type='module'; fs.writeFileSync('/app/package.json', JSON.stringify(p, null, 2) + '\\n')"
COPY docker/display-server-launcher.c /tmp/display-server-launcher.c
RUN cc -O2 -Wall -Wextra /tmp/display-server-launcher.c -o /app/display-server-launcher
RUN source_binding="$(find /repo/node_modules -path '*/better-sqlite3/build/Release/better_sqlite3.node' -print -quit)" \
    && target_package="$(find /app/node_modules/.pnpm -maxdepth 1 -type d -name 'better-sqlite3@*' -print -quit)" \
    && test -n "$source_binding" \
    && test -n "$target_package" \
    && mkdir -p "$target_package/node_modules/better-sqlite3/build/Release" \
    && cp "$source_binding" "$target_package/node_modules/better-sqlite3/build/Release/better_sqlite3.node"

# ── Core runtime ─────────────────────────────────────────────────────────────
FROM ${BOTZVN_RUNTIME_BASE} AS final

ENV DEBIAN_FRONTEND=noninteractive \
    NODE_ENV=production \
    MANAGER_DATA_DIR=/data \
    BOTZVN_PLUGIN_STORE_DIR=/data/ai-agent-plugins \
    PROFILES_DIR=/data/profiles \
    LOGS_DIR=/data/logs \
    BROWSER_PATH=/chromium/botzvn

WORKDIR /app

RUN apt-get update -qq \
    && apt-get install -y --no-install-recommends tini x11-xserver-utils xserver-xorg-core xserver-xorg-video-dummy xcvt \
    && rm -rf /var/lib/apt/lists/*

COPY --from=core-build /app ./
COPY --from=core-build /repo/apps/web/dist ./public
COPY --from=chromium-bundle /chromium/ /chromium/
COPY apps/api/.env.example ./.env.example
COPY docker/docker-entrypoint.sh ./docker-entrypoint.sh

RUN rm -f pnpm-lock.yaml pnpm-workspace.yaml .npmrc \
    && chmod +x /chromium/botzvn /chromium/chrome_crashpad_handler ./docker-entrypoint.sh ./display-server-launcher 2>/dev/null || true

VOLUME /data
EXPOSE 8080

WORKDIR /app

ENTRYPOINT ["/usr/bin/tini", "--", "/app/docker-entrypoint.sh"]
CMD ["node", "src/server.js"]
