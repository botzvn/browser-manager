# BotZVN Manager Core — Pure Control Plane (Node.js slim, no Chromium/X11)
# Browser execution runs inside the separate botzvn/browser-worker container.

FROM node:20-bookworm-slim AS build

WORKDIR /repo

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json .npmrc ./
COPY apps/web/package.json ./apps/web/package.json
COPY apps/api/package.json ./apps/api/package.json
COPY packages/backend/package.json ./packages/backend/package.json
COPY packages/browser-tool-contracts/package.json ./packages/browser-tool-contracts/package.json
COPY packages/frontend/package.json ./packages/frontend/package.json
COPY packages/ui/package.json ./packages/ui/package.json

RUN apt-get update -qq \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable \
    && pnpm install --frozen-lockfile

COPY apps/web ./apps/web
COPY apps/api/src ./apps/api/src
COPY packages/frontend ./packages/frontend
COPY packages/ui ./packages/ui
COPY packages/browser-tool-contracts ./packages/browser-tool-contracts
COPY packages/backend/package.json packages/backend/tsconfig.json packages/backend/tsconfig.build.json ./packages/backend/
COPY packages/backend/scripts ./packages/backend/scripts
COPY packages/backend/src ./packages/backend/src

RUN pnpm --filter @botzvn/browser-tool-contracts build \
    && pnpm --filter @botzvn/backend build \
    && BOTZVN_RUNTIME=web pnpm --filter @botzvn/web-core build \
    && pnpm --filter @botzvn/api deploy --prod /app \
    && node -e "const fs=require('fs'); const p=require('/app/package.json'); p.type='module'; fs.writeFileSync('/app/package.json', JSON.stringify(p, null, 2) + '\n')"

FROM node:20-bookworm-slim AS final

ENV NODE_ENV=production \
    MANAGER_DATA_DIR=/data \
    PORT=8080

WORKDIR /app

COPY --from=build /app ./
COPY --from=build /repo/apps/web/dist ./public
COPY apps/api/.env.example ./.env.example
COPY docker/docker-entrypoint.sh ./docker-entrypoint.sh

RUN chmod +x ./docker-entrypoint.sh

VOLUME /data
EXPOSE 8080

ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["node", "src/server.js"]
