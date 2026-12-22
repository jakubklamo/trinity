# ---------- web UI ----------
FROM --platform=$BUILDPLATFORM node:24-alpine AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# ---------- server dependencies ----------
FROM node:24-alpine AS deps
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# ---------- runtime ----------
FROM node:24-alpine
# docker CLI + compose drive the stacks (buildx for those with `build:`), git the ones kept in a repository, restic does backups (in helper containers),
# tini reaps child processes, tzdata makes TZ work for schedules
RUN apk add --no-cache docker-cli docker-cli-compose docker-cli-buildx git tini restic tzdata iputils-ping ca-certificates \
 && printf '#!/bin/sh\nexec node /app/server/src/cli.ts "$@"\n' > /usr/local/bin/trinity \
 && chmod +x /usr/local/bin/trinity
ENV NODE_ENV=production \
    NODE_NO_WARNINGS=1 \
    TRINITY_DATA_DIR=/data \
    TRINITY_STACKS_DIR=/opt/stacks \
    TRINITY_WEB_DIR=/app/web/dist
WORKDIR /app/server
COPY --from=deps /app/server/node_modules ./node_modules
COPY server/package.json ./
COPY server/src ./src
COPY --from=web /app/web/dist /app/web/dist
EXPOSE 6482 6483
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:6482/api/version >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "src/index.ts"]
