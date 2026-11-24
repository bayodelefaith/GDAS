#!/usr/bin/env bash
# Starts Redis, the api and the worker together in one container (the test site's Container Apps environment cannot
# run Redis as a separate app). If the api or the worker stops, this exits so the platform restarts the whole app.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends redis-server qpdf tzdata
redis-server --bind 127.0.0.1 --port 6379 --save "" --appendonly no --daemonize yes
cd /repo/apps/api
node dist/main.js &
# The worker renders PDFs with Chromium, which is installed first (the api is already serving meanwhile).
( npx --yes playwright@1.65.1 install --with-deps chromium && exec node dist/main.worker.js ) &
wait -n
echo "api or worker stopped; exiting so the app restarts"
exit 1
