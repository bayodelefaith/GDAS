#!/usr/bin/env bash
# One-off job: creates the file bucket, applies the migrations, loads the base seed and the demo data.
set -euo pipefail
# Keep the log plain ASCII: the Azure CLI on Windows cannot print some characters (pnpm's tick marks) when it streams logs.
exec > >(LC_ALL=C stdbuf -oL tr -cd '[:print:][:space:]') 2>&1
trap 'echo "MIGRATE FAILED"; sleep infinity' ERR
cd /repo/apps/api
node -e "$(cat /repo/deploy/azure/make-bucket.js)"
./node_modules/.bin/prisma migrate deploy
./node_modules/.bin/tsx prisma/seed/seed.ts
./node_modules/.bin/tsc -p tsconfig.seed.json
node dist-seed/prisma/seed/demo.js
# Added after the first demo load; each skips itself when its data is already there.
node dist-seed/prisma/seed/demo-payroll.js
node dist-seed/prisma/seed/demo-supply.js
echo "MIGRATE FINISHED"
sleep infinity
