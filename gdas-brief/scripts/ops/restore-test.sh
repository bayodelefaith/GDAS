#!/usr/bin/env bash
# Restore test (before go-live, then quarterly): restores a dump into a throwaway Postgres container and counts what came back.
# It never touches the live database, and the container is removed at the end.
# Usage: BACKUP_PASSPHRASE=... restore-test.sh gdas-20261220-021500.dump.enc
# Needs docker and openssl. Prints the numbers to put in the "Restore test" table in docs/PROGRESS.md.
set -euo pipefail
dump="${1:?encrypted dump file}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is not set}"
export BACKUP_PASSPHRASE
image="${POSTGRES_IMAGE:-postgres:17-alpine}" # the same version as docker/docker-compose.dokploy.yml
start=$(date +%s)

# No network and no published port, so it needs no password.
box="$(docker run -d --rm --network none -e POSTGRES_USER=gdas -e POSTGRES_HOST_AUTH_METHOD=trust "$image")"
trap 'docker rm -f "$box" > /dev/null' EXIT
# Over TCP: while the image is still setting itself up it answers on its local socket only.
for _ in $(seq 60); do docker exec "$box" pg_isready -q -h 127.0.0.1 -U gdas && break; sleep 1; done

openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$dump" \
  | docker exec -i "$box" pg_restore --no-owner --exit-on-error -U gdas -d gdas
count() { docker exec "$box" psql -U gdas -d gdas -v ON_ERROR_STOP=1 -tAc "$1"; }
echo "tables:            $(count "select count(*) from information_schema.tables where table_schema='public'")"
echo "users:             $(count 'select count(*) from users')"
echo "stock movements:   $(count 'select count(*) from stock_movements')"
echo "audit rows:        $(count 'select count(*) from audit_logs')"
echo "newest audit row:  $(count 'select max(at) from audit_logs')"
echo "OK in $(( $(date +%s) - start ))s"
