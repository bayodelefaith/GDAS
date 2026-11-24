# The web app for the Azure test site: same build as web.Dockerfile, served over plain HTTP (Azure ends HTTPS).
# Build context: repository root.   docker build -f docker/web.azure.Dockerfile .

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
COPY docker/nginx.azure.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
ENV API_UPSTREAM_URL=http://api:3000 \
    API_HOST=api \
    S3_PUBLIC_HOST=localhost
EXPOSE 80
