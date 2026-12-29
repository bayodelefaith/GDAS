# 17. Production on a Contabo VPS (replaces the Azure and managed-database assumptions)

Written 2026-12-20. **Untested: nothing here has been run on a real server yet.** It supersedes the "One-time server setup"
in `PROGRESS.md`, which assumed managed Postgres. The Azure test site is not the launch route.

Topology: one VPS runs nginx (TLS), 2 api, 1 worker, Redis and PostgreSQL in Docker (`docker/docker-compose.vps.yml`).
Uploads, PDFs and restore points go to **S3-compatible storage outside the VPS**. Everything else is on the VPS disk,
so **off-server backups are not optional**: if the VPS is lost, only what is copied elsewhere survives.

## 1. What to order

| Item | Suggestion | Why |
|------|------------|-----|
| VPS | 4 vCPU, 8 GB RAM, NVMe (Contabo "Cloud VPS 10 or 20" class), Ubuntu 24.04 LTS | Chromium for PDFs, 2 api, Postgres and Redis together need more than 4 GB to be comfortable |
| Region | Closest EU region offered unless Contabo has a nearer one | Nigeria has no Contabo site; latency is the cost of this choice (Q21 still to confirm with GDAS) |
| Object storage | Contabo Object Storage (S3-compatible), a separate small subscription, **or** Backblaze B2 / Cloudflare R2 | App files must not live only on the VPS |
| Backup storage | A **second** provider or account (e.g. Backblaze B2) | Contabo VPS snapshots live in the same account; a locked account would take both |
| Domain | One name for the app, e.g. `ops.<gdas-domain>`; the DNS A record points at the VPS IP | TLS and email links |

## 2. Server set-up (one time)

1. Log in as root, create a normal user in the `sudo` and `docker` groups, copy your SSH key to it.
2. `/etc/ssh/sshd_config`: `PermitRootLogin no`, `PasswordAuthentication no`; restart `sshd` (keep a second session open while testing).
3. Firewall: `ufw default deny incoming`, `ufw allow 22/tcp`, `ufw allow 80/tcp`, `ufw allow 443/tcp`, `ufw enable`.
   Postgres (5432) and Redis (6379) are not published by the compose file and must stay closed.
   Docker bypasses ufw for published ports, which is why only 80 and 443 are published at all.
4. `apt install fail2ban unattended-upgrades`; enable both. Set the timezone: `timedatectl set-timezone Africa/Lagos`.
5. Install Docker Engine and the compose plugin from Docker's own apt repository.
6. Add 2 GB swap (`fallocate -l 2G /swapfile`, `mkswap`, `swapon`, add to `/etc/fstab`).
7. As root, make the folder the deploy user will own: `install -d -o <deploy-user> -g <deploy-user> /opt/gdas-repo`.
   Then, as the deploy user, `git clone <repository> /opt/gdas-repo`. The app is in the repository's `gdas-brief` folder, so
   point `/opt/gdas` at it (as root): `ln -s /opt/gdas-repo/gdas-brief /opt/gdas`. Every path below uses `/opt/gdas`.
8. Install the AWS CLI (used by the backups, with any S3-compatible provider) from Amazon's own installer:

   ```
   sudo apt install -y unzip && cd /tmp
   curl -fsSLO https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip
   unzip -q awscli-exe-linux-x86_64.zip && sudo ./aws/install && aws --version
   ```

   As the deploy user, run `aws configure` with the key of the **backup** storage (not the files storage).

## 3. Configuration

Create `/opt/gdas/.env.production` from `.env.example` and `chmod 600` it. Besides the usual variables:

```
SERVER_NAME=ops.example.com
S3_PUBLIC_HOST=<host part of S3_ENDPOINT, e.g. eu2.contabostorage.com>
S3_ENDPOINT=https://<that host>
S3_FORCE_PATH_STYLE=true
S3_BUCKET=gdas-files
S3_ACCESS_KEY_ID=...  S3_SECRET_ACCESS_KEY=...   (bucket private)
POSTGRES_PASSWORD=<random 32+ chars>
DATABASE_URL=postgresql://gdas:<POSTGRES_PASSWORD>@postgres:5432/gdas?schema=public
REDIS_PASSWORD=<random>
SESSION_SECRET (64 chars)  CSRF_SECRET (32+)  FIELD_ENCRYPTION_KEY=base64:<openssl rand -base64 32>
EMAIL_PROVIDER=brevo   BREVO_API_KEY=...   (D36)
SMS_PROVIDER=termii    SMS_ALLOWLIST=      (empty only when the sender ID is approved)
IMAGE_TAG=<git short hash>
BACKUP_DOCKER_CONTAINER=gdas-postgres-1
BACKUP_S3_BUCKET=<bucket in the second provider or account>
BACKUP_S3_ENDPOINT=https://<that provider's S3 address>
BACKUP_PASSPHRASE=<random 32+ letters and digits>
```

The backup script reads this file as shell, so put double quotes around any value with a space or a symbol in it.
Check the container name with `docker ps` after the first boot.

Back up `SESSION_SECRET`, `FIELD_ENCRYPTION_KEY` and `BACKUP_PASSPHRASE` in a password manager **off the server**. Losing
`FIELD_ENCRYPTION_KEY` makes bank details unreadable. The app refuses to start with any `change-me` placeholder.

Create the bucket and set a CORS rule that allows `PUT` and `GET` from `https://<SERVER_NAME>` (browsers upload photos
straight to storage through signed links). If the provider has no CORS setting, uploads from the browser will fail:
test one photo upload before relying on it.

## 4. First boot (TLS)

nginx needs certificates before it can start, so issue them first (DNS must already point here):

```
export SERVER_NAME=ops.example.com
docker run --rm -p 80:80 -v gdas_letsencrypt:/etc/letsencrypt certbot/certbot certonly \
  --standalone -d "$SERVER_NAME" -m <ops-email> --agree-tos --no-eff-email
cd /opt/gdas
export IMAGE_TAG=$(git rev-parse --short HEAD)
C="docker compose -f docker/docker-compose.vps.yml --env-file .env.production"
$C build
$C up -d postgres redis
$C --profile tools run --rm migrate
$C up -d
curl -fsS https://$SERVER_NAME/api/v1/health
```

The certificate renews by itself (the `certbot` service), and nginx picks up the new one within a day (`docker/reload-nginx-daily.sh`).

Then create the first Admin and load the base seed (roles, units, places, settings, templates) as in `PROGRESS.md`.
**Do not run `db:seed:demo` in production.** Demo knowledge-base rows must never be loaded (rule 8).

## 5. Deploying a release

```
cd /opt/gdas && git pull
export SERVER_NAME=ops.example.com IMAGE_TAG=$(git rev-parse --short HEAD)
C="docker compose -f docker/docker-compose.vps.yml --env-file .env.production"
scripts/ops/backup-db.sh                       # always before a release that has a migration
$C build && $C --profile tools run --rm migrate && $C up -d
curl -fsS https://$SERVER_NAME/api/v1/health
```

Migrations only go forward. To roll back code, redeploy the previous `IMAGE_TAG`, which is safe only if the migration was additive.

## 6. Backups (the part that protects GDAS)

Cron for the deploy user (`crontab -e`):

```
15 2 * * *  /opt/gdas/scripts/ops/backup-db.sh >> $HOME/gdas-backup.log 2>&1
```

It uses the `BACKUP_*` settings from §3 and the `aws configure` key from §2. Run it once by hand first: it must end with `done:`.
It keeps 35 days of nightly copies and 12 monthly ones, and exits with an error if the dump, the upload or the clean-up fails.
**Nobody is told when it fails**, so check it weekly (§7). The nightly restore points made by the app (D35) are an extra copy, not a replacement.
Also switch on Contabo's own snapshot as a third layer.
**Run the restore test once before go-live**, and every quarter; record it in the table in `PROGRESS.md`. It restores into a
throwaway container, so it can run on the server without touching the live database:

```
aws --endpoint-url <BACKUP_S3_ENDPOINT> s3 ls s3://<BACKUP_S3_BUCKET>/daily/
aws --endpoint-url <BACKUP_S3_ENDPOINT> s3 cp s3://<BACKUP_S3_BUCKET>/daily/<newest file> .
read -rs BACKUP_PASSPHRASE && export BACKUP_PASSPHRASE      # paste it from the password manager: that tests the saved copy too
/opt/gdas/scripts/ops/restore-test.sh <newest file> && rm <newest file>
```

## 7. Watching it

- Uptime check on `https://<SERVER_NAME>/api/v1/health` (a free external monitor, alert to two phones).
- `docker compose ... ps` shows unhealthy services; `df -h` weekly until alarms exist (a full disk stops Postgres and Redis).
- Weekly: `tail ~/gdas-backup.log` ends with `done:` and last night's date.
- Disk: Postgres, Redis and Docker images share one disk. Prune old images after each release: `docker image prune -f`.
- Sentry: still to wire (needs a DSN).

## 8. Known risks of this choice

- One server is one point of failure. Expect downtime when the VPS reboots or Contabo has an incident; backups cover data, not uptime.
- Latency from Europe to Nigeria is higher than a Cape Town region; check the till and day-close screens on a real Nigerian connection.
- The compose file has not been run, and the web image has not been built with its daily reload. The nginx template and the backup and
  restore scripts were tried on a Windows PC on 29 Dec 2026 (local Postgres and storage, no Docker), not on a server. Treat the first boot as a rehearsal on a throwaway VPS or a
  temporary subdomain before the real launch.
