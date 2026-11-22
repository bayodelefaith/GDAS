# API + worker image (same code, two commands). Includes Chromium (PDF rendering) and qpdf (payslip encryption)
# because the worker needs them (docs/02 §3).
#   api:    node apps/api/dist/main.js
#   worker: node apps/api/dist/main.worker.js
# Build context: repository root.   docker build -f docker/api.Dockerfile .

ARG NODE_VERSION=24
ARG PNPM_VERSION=12.14.0
ARG PLAYWRIGHT_VERSION=1.65.1

FROM node:${NODE_VERSION}-bookworm-slim AS build
ARG PNPM_VERSION
ENV CI=true
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /repo

# Install dependencies first so this layer caches until a manifest changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @gdas/shared build \
 && pnpm --filter @gdas/api build

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ARG PLAYWRIGHT_VERSION
ENV NODE_ENV=production \
    TZ=Africa/Lagos \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN apt-get update \
 && apt-get install -y --no-install-recommends qpdf tzdata ca-certificates \
 && npx --yes playwright@${PLAYWRIGHT_VERSION} install --with-deps chromium \
 && rm -rf /var/lib/apt/lists/* /root/.npm \
 && chmod -R a+rX /ms-playwright

WORKDIR /repo
# Keep the workspace layout so pnpm's symlinked node_modules (including @gdas/shared) keep resolving.
COPY --from=build --chown=node:node /repo /repo
USER node
WORKDIR /repo/apps/api
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||3000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
