#!/usr/bin/env bash
# GDAS on Azure: a TEST site on Azure Container Apps. Not the production topology (docs/02 §6).
# No Docker is needed on this computer and no image is built: the apps run on public node images and download
# the built application (made by a temporary Azure app) from blob storage when they start.
# This subscription only offers Container Apps "express" environments: HTTP only, no jobs, no TCP ports, no file shares.
# So Redis, the api and the worker run together inside one app, and the build and migrate steps run as temporary apps.
#
#   bash deploy/azure/deploy.sh infra     # resource group, registry, Postgres, Container Apps environment
#   bash deploy/azure/deploy.sh build     # uploads the source, builds api and web in Azure, stores the results in blob storage
#   bash deploy/azure/deploy.sh apps      # redis, file storage, mail catcher, api, worker, web
#   bash deploy/azure/deploy.sh migrate   # applies the migrations and loads the seed and demo data (a one-off job)
#   bash deploy/azure/deploy.sh info      # prints the address and the sign-in details
#   bash deploy/azure/deploy.sh teardown  # deletes everything this script made
#
# Names and generated secrets are kept in .azure/test.env, which is git-ignored. Run from the repository root (gdas-brief).
# What differs from production, on purpose: SMS goes to the log and email cannot be delivered (no mail server), so NODE_ENV is "test";
# files are kept on the storage container's own disk and are lost when it restarts; Redis is not persisted;
# the download links for the built application expire after 30 days (run build again to renew them).
set -euo pipefail
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'

STATE=.azure/test.env
ARTIFACTS=.azure/artifacts.env
mkdir -p .azure

rand() { python -c "import secrets,string;print(''.join(secrets.choice(string.ascii_letters+string.digits) for _ in range($1)))"; }
hex() { python -c "import secrets;print(secrets.token_hex($1))"; }

if [ ! -f "$STATE" ]; then
  SUFFIX=$(python -c "import secrets;print(secrets.token_hex(3))")
  cat > "$STATE" <<EOF
RG=gdas-test-rg
LOC=francecentral
ACR=gdastest${SUFFIX}
PG=gdas-test-pg-${SUFFIX}
ENV_NAME=gdas-test-env
PG_ADMIN=gdasadmin
PG_PASSWORD=$(rand 28)
REDIS_PASSWORD=$(rand 24)
S3_ACCESS_KEY_ID=gdas$(rand 8)
S3_SECRET_ACCESS_KEY=$(rand 32)
SESSION_SECRET=$(hex 32)
CSRF_SECRET=$(hex 24)
FIELD_ENCRYPTION_KEY=base64:$(openssl rand -base64 32)
SEED_ADMIN_PASSWORD=$(rand 16)Aa1!
DEMO_USER_PASSWORD=$(rand 14)Aa1!
MAILPIT_USER=gdas
MAILPIT_PASSWORD=$(rand 16)
EOF
  chmod 600 "$STATE" 2>/dev/null || true
fi
# shellcheck disable=SC1090
source "$STATE"
# Added later than the first setup, so an existing state file gets it here (kept from then on).
if [ -z "${API_GATEWAY_SECRET:-}" ]; then
  API_GATEWAY_SECRET=$(hex 24)
  printf 'API_GATEWAY_SECRET=%s\n' "$API_GATEWAY_SECRET" >> "$STATE"
fi

ACR_SERVER="$ACR.azurecr.io"
ST="${ACR}st" # storage account for the build results (3-24 lower-case letters and digits)
NODE_IMG="$ACR_SERVER/node:24-bookworm"
domain() { az containerapp env show -g "$RG" -n "$ENV_NAME" --query properties.defaultDomain -o tsv; }

stage_infra() {
  az group create -n "$RG" -l "$LOC" -o none
  az acr create -g "$RG" -n "$ACR" --sku Basic --admin-enabled true -o none
  # Public images are copied into our registry so the apps pull from one place (and avoid Docker Hub limits).
  az acr import -n "$ACR" --source cgr.dev/chainguard/minio:latest --image minio:chainguard --force -o none
  az acr import -n "$ACR" --source docker.io/library/node:24-bookworm --image node:24-bookworm --force -o none
  if [ -z "$(az postgres flexible-server list -g "$RG" --query '[].name' -o tsv)" ]; then
    # Some subscriptions are not allowed the smallest size in a region, so try a few, cheapest first.
    local sku tier made=0
    for sku in ${PG_SKU:-Standard_B1ms Standard_B2s Standard_B2ms Standard_D2ds_v4}; do
      case "$sku" in Standard_B*) tier=Burstable ;; *) tier=GeneralPurpose ;; esac
      echo "trying Postgres size $sku"
      if az postgres flexible-server create -g "$RG" -n "$PG" -l "$LOC" --admin-user "$PG_ADMIN" --admin-password "$PG_PASSWORD" \
        --sku-name "$sku" --tier "$tier" --storage-size 32 --version 16 --public-access 0.0.0.0 --yes -o none; then made=1; break; fi
      # a failed create leaves a server that is being dropped; wait for it to go before the next try
      while [ -n "$(az postgres flexible-server list -g "$RG" --query '[].name' -o tsv)" ]; do sleep 15; done
    done
    [ "$made" = 1 ] || { echo "no Postgres size could be created in $LOC"; exit 1; }
    az postgres flexible-server db create -g "$RG" --server-name "$PG" --name gdas -o none
  fi
  az containerapp env show -g "$RG" -n "$ENV_NAME" -o none 2>/dev/null || az containerapp env create -g "$RG" -n "$ENV_NAME" -l "$LOC" -o none
  echo "infrastructure ready: $(domain)"
}

# Writes the secrets and environment lists to files, makes the definition with mkspec.py, and creates or replaces the app or job.
#   put_spec app|job NAME <mkspec flags...>      reads APP_SECRETS and APP_ENV (arrays of NAME=value)
put_spec() {
  local kind=$1 name=$2 env_id acr_pw
  shift 2
  env_id=$(az containerapp env show -g "$RG" -n "$ENV_NAME" --query id -o tsv)
  acr_pw=$(az acr credential show -n "$ACR" --query 'passwords[0].value' -o tsv)
  : > .azure/secrets.txt
  : > .azure/env.txt
  local x
  for x in ${APP_SECRETS[@]+"${APP_SECRETS[@]}"}; do printf '%s\n' "$x" >> .azure/secrets.txt; done
  for x in ${APP_ENV[@]+"${APP_ENV[@]}"}; do printf '%s\n' "$x" >> .azure/env.txt; done
  python deploy/azure/mkspec.py --kind "$kind" --name "$name" --env-id "$env_id" --location "$LOC" \
    --registry-server "$ACR_SERVER" --registry-user "$ACR" --registry-password "$acr_pw" \
    --secrets .azure/secrets.txt --env .azure/env.txt "$@" > ".azure/$name.json"
  if [ "$kind" = app ]; then
    if az containerapp show -g "$RG" -n "$name" -o none 2>/dev/null; then
      az containerapp delete -g "$RG" -n "$name" --yes -o none
    fi
    az containerapp create -g "$RG" -n "$name" --yaml ".azure/$name.json" -o none
  else
    az containerapp job delete -g "$RG" -n "$name" --yes -o none 2>/dev/null || true
    az containerapp job create -g "$RG" -n "$name" --yaml ".azure/$name.json" -o none
  fi
  rm -f .azure/secrets.txt .azure/env.txt ".azure/$name.json"
}

# Express environments have no jobs, so one-off work runs as an app that prints a marker line and then sleeps.
# Waits until the app's log shows the ok marker (return 0) or the failure marker (print the log, return 1).
wait_logs() { # app ok-marker fail-marker minutes
  local app=$1 ok=$2 bad=$3 tries=$(($4 * 3)) out i
  for i in $(seq 1 "$tries"); do
    out=$(az containerapp logs show -g "$RG" -n "$app" --tail 150 --format text 2>/dev/null || true)
    if printf '%s' "$out" | grep -q "$ok"; then echo "$app: done"; return 0; fi
    if printf '%s' "$out" | grep -q "$bad"; then printf '%s
' "$out" | tail -60; return 1; fi
    sleep 20
  done
  echo "$app: timed out"; printf '%s
' "$out" | tail -40; return 1
}

stage_build() {
  local KEY EXP
  az storage account show -g "$RG" -n "$ST" -o none 2>/dev/null \
    || az storage account create -g "$RG" -n "$ST" -l "$LOC" --sku Standard_LRS --kind StorageV2 --allow-blob-public-access false -o none
  KEY=$(az storage account keys list -g "$RG" -n "$ST" --query '[0].value' -o tsv)
  az storage container create --account-name "$ST" --account-key "$KEY" -n artifacts -o none

  echo "packing the source"
  tar czf .azure/source.tgz --exclude=./.azure --exclude=./.git --exclude=node_modules --exclude=dist --exclude=dist-seed \
    --exclude=coverage --exclude=playwright-report --exclude=test-results --exclude=./.local --exclude=./.claude \
    --exclude=./.env --exclude='./.env.*' --exclude='./apps/*/.env' --exclude=./apps/api/src/generated --exclude='*.log' .
  ls -l .azure/source.tgz | awk '{print "source archive: " $5 " bytes"}'
  az storage blob upload --account-name "$ST" --account-key "$KEY" -c artifacts -n source.tgz -f .azure/source.tgz --overwrite -o none
  rm -f .azure/source.tgz

  EXP=$(date -u -d '+30 days' +%Y-%m-%dT%H:%MZ)
  sas() { az storage blob generate-sas --account-name "$ST" --account-key "$KEY" -c artifacts -n "$1" --permissions "$2" --expiry "$EXP" --https-only --full-uri -o tsv; }
  local SRC_URL API_OUT WEB_OUT
  SRC_URL=$(sas source.tgz r)
  API_OUT=$(sas api.tgz cw)
  WEB_OUT=$(sas web.tgz cw)
  cat > "$ARTIFACTS" <<EOF
API_ARTIFACT_URL='$(sas api.tgz r)'
WEB_ARTIFACT_URL='$(sas web.tgz r)'
EOF

  APP_SECRETS=("source-url=$SRC_URL" "api-out=$API_OUT" "web-out=$WEB_OUT")
  APP_ENV=("SOURCE_URL=secretref:source-url" "API_OUT_URL=secretref:api-out" "WEB_OUT_URL=secretref:web-out")
  put_spec app gdas-build --image "$NODE_IMG" --cpu 2 --memory 4Gi     --script 'mkdir -p /src && curl -fsSL "$SOURCE_URL" | tar xz -C /src && exec bash /src/deploy/azure/remote-build.sh'
  local ok=0
  wait_logs gdas-build "BUILD FINISHED" "BUILD FAILED" 50 || ok=1
  az containerapp delete -g "$RG" -n gdas-build --yes -o none
  [ "$ok" = 0 ] || exit 1
}

# The settings the api, the worker and the one-off job all share.
build_settings() {
  local D WEB MINIO PG_HOST
  D=$(domain); WEB="https://gdas-web.$D"; MINIO="https://gdas-minio.$D"; PG_HOST="$PG.postgres.database.azure.com"
  # shellcheck disable=SC1090
  source "$ARTIFACTS"
  SECRETS=("database-url=postgresql://$PG_ADMIN:$PG_PASSWORD@$PG_HOST:5432/gdas?schema=public&sslmode=require"
    "session-secret=$SESSION_SECRET" "csrf-secret=$CSRF_SECRET" "field-key=$FIELD_ENCRYPTION_KEY"
    "s3-key=$S3_ACCESS_KEY_ID" "s3-secret=$S3_SECRET_ACCESS_KEY"
    "admin-password=$SEED_ADMIN_PASSWORD" "demo-password=$DEMO_USER_PASSWORD"
    "artifact-url=$API_ARTIFACT_URL" "gateway-secret=$API_GATEWAY_SECRET")
  ENVV=("NODE_ENV=test" "TZ=Africa/Lagos" "APP_URL=$WEB" "API_URL=$WEB" "API_PORT=3000" "LOG_LEVEL=info"
    "ARTIFACT_URL=secretref:artifact-url" "API_GATEWAY_SECRET=secretref:gateway-secret"
    "DATABASE_URL=secretref:database-url" "REDIS_URL=redis://127.0.0.1:6379"
    "SESSION_SECRET=secretref:session-secret" "CSRF_SECRET=secretref:csrf-secret" "FIELD_ENCRYPTION_KEY=secretref:field-key"
    "TOTP_ISSUER=GDAS-test"
    "SEED_ADMIN_NAME=GDAS Test Admin" "SEED_ADMIN_EMAIL=admin@gdas-test.example" "SEED_ADMIN_PHONE=+2348000000000"
    "SEED_ADMIN_PASSWORD=secretref:admin-password" "DEMO_USER_PASSWORD=secretref:demo-password"
    "S3_ENDPOINT=$MINIO" "S3_REGION=us-east-1" "S3_BUCKET=gdas-files"
    "S3_ACCESS_KEY_ID=secretref:s3-key" "S3_SECRET_ACCESS_KEY=secretref:s3-secret" "S3_FORCE_PATH_STYLE=true"
    "EMAIL_PROVIDER=smtp" "SMTP_HOST=127.0.0.1" "SMTP_PORT=1025" "EMAIL_FROM=GDAS test <notifications@gdas-test.example>"
    "SMS_PROVIDER=log" "QPDF_PATH=qpdf")
  # Real email through Brevo, once .azure/test.env has BREVO_API_KEY, BREVO_FROM (a verified sender) and EMAIL_ALLOWLIST.
  # The allowlist is required here: the test site is full of made-up addresses that must never be mailed.
  if [ -n "${BREVO_API_KEY:-}" ]; then
    : "${BREVO_FROM:?set BREVO_FROM in $STATE}" "${EMAIL_ALLOWLIST:?set EMAIL_ALLOWLIST in $STATE}"
    SECRETS+=("brevo-key=$BREVO_API_KEY")
    ENVV+=("EMAIL_PROVIDER=brevo" "BREVO_API_KEY=secretref:brevo-key" "EMAIL_FROM=$BREVO_FROM" "EMAIL_ALLOWLIST=$EMAIL_ALLOWLIST")
    if [ -n "${BREVO_WEBHOOK_SECRET:-}" ]; then
      SECRETS+=("brevo-hook=$BREVO_WEBHOOK_SECRET")
      ENVV+=("BREVO_WEBHOOK_SECRET=secretref:brevo-hook")
    fi
    # the later settings win over the mail-catcher ones above
    local kept=() v
    for v in "${ENVV[@]}"; do
      case "$v" in "EMAIL_PROVIDER=smtp"|"EMAIL_FROM=GDAS test <notifications@gdas-test.example>") ;; *) kept+=("$v") ;; esac
    done
    ENVV=("${kept[@]}")
  fi
}

FETCH_API='mkdir -p /repo && curl -fsSL "$ARTIFACT_URL" | tar xz -C /repo'

stage_apps() {
  local D
  D=$(domain)
  [ -f "$ARTIFACTS" ] || { echo "run the build stage first"; exit 1; }
  build_settings

  # File storage (S3 compatible). The browser uploads to it directly, so it has a public address.
  APP_SECRETS=("s3-key=$S3_ACCESS_KEY_ID" "s3-secret=$S3_SECRET_ACCESS_KEY")
  APP_ENV=("S3_KEY=secretref:s3-key" "S3_SECRET=secretref:s3-secret")
  put_spec app gdas-minio --image "$NODE_IMG" --cpu 1 --memory 2Gi --ingress external --port 9000     --script 'curl -fsSL https://github.com/seaweedfs/seaweedfs/releases/download/4.55/linux_amd64.tar.gz | tar xz -C /usr/local/bin && mkdir -p /data && printf "{\"identities\":[{\"name\":\"gdas\",\"credentials\":[{\"accessKey\":\"%s\",\"secretKey\":\"%s\"}],\"actions\":[\"Admin\",\"Read\",\"Write\",\"List\",\"Tagging\"]}]}" "$S3_KEY" "$S3_SECRET" > /tmp/s3.json && exec weed server -dir=/data -ip.bind=0.0.0.0 -s3 -s3.port=9000 -s3.config=/tmp/s3.json'

  # Redis, the api and the worker, together in one app (run-api.sh). 2 CPU / 4 GB.
  APP_SECRETS=("${SECRETS[@]}"); APP_ENV=("${ENVV[@]}")
  put_spec app gdas-api --image "$NODE_IMG" --cpu 2 --memory 4Gi --ingress external --port 3000     --script "$FETCH_API && { while true; do sleep 45; echo \"DIAG health=\$(curl -s -m 5 -w ' code=%{http_code}' localhost:3000/api/v1/health | head -c 300) procs=\$(pgrep -fc 'dist/main')\"; done & } && exec bash /repo/deploy/azure/run-api.sh"

  # Web: serves the screens and passes /api to the api.
  # shellcheck disable=SC1090
  source "$ARTIFACTS"
  APP_SECRETS=("artifact-url=$WEB_ARTIFACT_URL" "gateway-secret=$API_GATEWAY_SECRET")
  APP_ENV=("ARTIFACT_URL=secretref:artifact-url" "API_GATEWAY_SECRET=secretref:gateway-secret" "API_UPSTREAM_URL=https://gdas-api.$D" "API_HOST=gdas-api.$D" "S3_PUBLIC_HOST=gdas-minio.$D")
  put_spec app gdas-web --image "$NODE_IMG" --cpu 0.5 --memory 1Gi --ingress external --port 80     --script 'mkdir -p /web && curl -fsSL "$ARTIFACT_URL" | tar xz -C /web && exec bash /web/run-web.sh'
  echo "apps ready: https://gdas-web.$D (they take a few minutes to download and start)"
}

stage_migrate() {
  build_settings
  APP_SECRETS=("${SECRETS[@]}"); APP_ENV=("${ENVV[@]}")
  put_spec app gdas-migrate --image "$NODE_IMG" --cpu 2 --memory 4Gi     --script "export NODE_OPTIONS=--max-old-space-size=3072 && $FETCH_API && sed -i '/^exec > >/d' /repo/deploy/azure/run-migrate.sh && exec bash /repo/deploy/azure/run-migrate.sh"
  local ok=0
  wait_logs gdas-migrate "MIGRATE FINISHED" "MIGRATE FAILED" 30 || ok=1
  az containerapp delete -g "$RG" -n gdas-migrate --yes -o none
  [ "$ok" = 0 ] || exit 1
}

stage_info() {
  local D
  D=$(domain)
  echo "Site:            https://gdas-web.$D"
  echo "Sign in as:      admin@gdas-test.example"
  echo "Password:        $SEED_ADMIN_PASSWORD"
  echo "Demo users:      password $DEMO_USER_PASSWORD (see docs/PROGRESS.md for the addresses)"
  echo "Email:           not delivered in this test site (no mail server); sends show as failed in the message log"
}

stage_teardown() {
  az group delete -n "$RG" --yes --no-wait
  echo "deleting $RG; secrets stay in $STATE until you remove the file"
}

"stage_${1:?usage: deploy.sh infra|build|apps|migrate|info|teardown}"
