#!/usr/bin/env bash
# Nightly encrypted database dump to an off-site bucket (docs/17-contabo-vps-runbook.md §6).
#
# Needs: openssl, the AWS CLI, and either docker (BACKUP_DOCKER_CONTAINER) or pg_dump.
# Reads /opt/gdas/.env.production unless ENV_FILE is set. Required variables:
#   BACKUP_DOCKER_CONTAINER the Postgres container (gdas-postgres-1); on the single VPS Postgres is not published to the host
#   DATABASE_URL            the database to dump, used only when BACKUP_DOCKER_CONTAINER is not set
#   BACKUP_S3_BUCKET        a bucket in a DIFFERENT account or provider from the files bucket
#   BACKUP_PASSPHRASE       encrypts the dump (keep it in the password manager, NOT only on this server)
# Optional: BACKUP_S3_ENDPOINT, BACKUP_RETENTION_DAYS (35), BACKUP_MONTHLY_KEEP (12)
# Exits 0 only when the copy was uploaded and the old ones were pruned.
set -euo pipefail
PATH="$PATH:/usr/local/bin" # where the AWS CLI installs itself; cron does not look there

ENV_FILE="${ENV_FILE:-/opt/gdas/.env.production}"
if [ -f "$ENV_FILE" ]; then set -a; . "$ENV_FILE"; set +a; fi

if [ -z "${BACKUP_DOCKER_CONTAINER:-}" ]; then : "${DATABASE_URL:?DATABASE_URL is not set}"; fi
: "${BACKUP_S3_BUCKET:?BACKUP_S3_BUCKET is not set}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is not set}"
export BACKUP_PASSPHRASE
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-35}"
MONTHLY_KEEP="${BACKUP_MONTHLY_KEEP:-12}"

s3() { aws ${BACKUP_S3_ENDPOINT:+--endpoint-url "$BACKUP_S3_ENDPOINT"} "$@"; }
# The dumps kept under a folder, oldest first. An empty folder is not an error ("aws s3 ls" says it is).
kept() {
  s3 s3api list-objects-v2 --bucket "$BACKUP_S3_BUCKET" --prefix "$1/gdas-" --query 'Contents[].[Key]' --output text \
    | sed '/^None$/d' | sort
}

stamp="$(TZ=Africa/Lagos date +%Y%m%d-%H%M%S)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
name="gdas-$stamp.dump.enc"

echo "[$(date -Is)] dumping"
if [ -n "${BACKUP_DOCKER_CONTAINER:-}" ]; then
  dump_cmd=(docker exec "$BACKUP_DOCKER_CONTAINER" pg_dump --format=custom --no-owner -U gdas -d gdas)
else
  # Prisma's own settings (?schema=public) are not known to pg_dump, which refuses the whole address because of them.
  url="$(printf %s "$DATABASE_URL" \
    | sed -E 's/([?&])((schema|connection_limit|pool_timeout|pgbouncer)=[^&]*(&|$))+/\1/g; s/[?&]$//')"
  dump_cmd=(pg_dump --format=custom --no-owner "$url")
fi
"${dump_cmd[@]}" \
  | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "$tmp/$name"

s3 s3 cp --only-show-errors "$tmp/$name" "s3://$BACKUP_S3_BUCKET/daily/$name"
# First night of the month: also keep a monthly copy.
if [ "${stamp:6:2}" = "01" ]; then
  s3 s3 cp --only-show-errors "$tmp/$name" "s3://$BACKUP_S3_BUCKET/monthly/$name"
fi

# Prune: daily older than RETENTION_DAYS, monthly beyond MONTHLY_KEEP. Names sort by date.
cutoff="daily/gdas-$(TZ=Africa/Lagos date -d "-$RETENTION_DAYS days" +%Y%m%d)"
kept daily > "$tmp/daily"
kept monthly > "$tmp/monthly"
{ awk -v cutoff="$cutoff" '$0 < cutoff' "$tmp/daily"; head -n "-$MONTHLY_KEEP" "$tmp/monthly"; } > "$tmp/prune"
while read -r key; do
  s3 s3 rm --only-show-errors "s3://$BACKUP_S3_BUCKET/$key" < /dev/null
  echo "pruned $key"
done < "$tmp/prune"

echo "[$(date -Is)] done: $name ($(wc -c < "$tmp/$name") bytes)"
