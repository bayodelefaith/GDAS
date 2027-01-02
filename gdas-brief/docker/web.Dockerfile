# Builds the static web app and serves it with nginx, which also proxies /api to the API (docs/02 §6).
# Build context: repository root.   docker build -f docker/web.Dockerfile .

ARG NODE_VERSION=24
ARG PNPM_VERSION=12.14.0

FROM node:${NODE_VERSION}-bookworm-slim AS build
ARG PNPM_VERSION
ENV CI=true
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /repo

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @gdas/shared build \
 && pnpm --filter @gdas/web build

FROM nginx:1.27-alpine AS runtime
# Which nginx setup to bake in; docker-compose.dokploy.yml passes its own.
ARG NGINX_TEMPLATE=docker/nginx.conf.template
# The official image renders /etc/nginx/templates/*.template with envsubst at start-up.
COPY ${NGINX_TEMPLATE} /etc/nginx/templates/default.conf.template
# It also runs the scripts in this folder, before nginx.
COPY --chmod=755 docker/reload-nginx-daily.sh /docker-entrypoint.d/50-reload-daily.sh
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
ENV SERVER_NAME=localhost \
    API_UPSTREAM=api:3000
EXPOSE 80 443
