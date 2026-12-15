#!/usr/bin/env bash
# Runs INSIDE Azure (a one-off Container Apps job on the public node image), so no Docker is needed on the laptop.
# It builds the api and the web app from the source archive and uploads each as an archive to blob storage.
# The apps download their archive when they start. Environment: API_OUT_URL, WEB_OUT_URL (write links).
set -euo pipefail
# Keep the log plain ASCII: the Azure CLI on Windows cannot print some characters (pnpm's tick marks) when it streams logs.
# stdbuf -oL: tr writes each line at once; without it the last lines (the BUILD FINISHED marker) sit in tr's buffer
# because the container sleeps instead of exiting, and the caller waits for a marker that never arrives.
exec > >(LC_ALL=C stdbuf -oL tr -cd '[:print:][:space:]') 2>&1
# Express environments restart a finished container, so after the marker line this sleeps and the caller deletes the app.
trap 'echo "BUILD FAILED"; sleep infinity' ERR
cd /src
export CI=true

upload() { # file url
  curl -fsS -X PUT -H "x-ms-blob-type: BlockBlob" -H "x-ms-version: 2023-11-03" -H "Content-Type: application/gzip" -T "$1" "$2"
  echo "uploaded $1 ($(du -h "$1" | cut -f1))"
}

npm install -g pnpm@12.14.0

echo "== api"
pnpm install --frozen-lockfile --config.strict-dep-builds=false --filter "@gdas/api..."
pnpm --filter @gdas/shared build
pnpm --filter @gdas/api build
tar czf /tmp/api.tgz --exclude=./apps/web --exclude=./.git -C /src .
upload /tmp/api.tgz "$API_OUT_URL"
rm -f /tmp/api.tgz

echo "== web"
pnpm install --frozen-lockfile --config.strict-dep-builds=false
pnpm --filter @gdas/web build
tar czf /tmp/web.tgz -C /src/apps/web dist -C /src/docker nginx.azure.conf.template -C /src/deploy/azure run-web.sh
upload /tmp/web.tgz "$WEB_OUT_URL"
echo "BUILD FINISHED"
sleep infinity
