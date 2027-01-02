# 17. Production on a Contabo VPS with Dokploy

Rewritten 2027-01-02 for Dokploy (owner's choice; the version before it set up nginx and certbot by hand). It replaces the Azure
and managed-database assumptions. **Not yet run on the real server.** Treat the first deployment as a rehearsal.

**Setting it up for the first time? Follow `18-go-live-steps.md`**; this file has the reasons, releases, backups and risks.

One VPS runs everything. Dokploy's proxy (Traefik) holds ports 80 and 443, gets the certificate and passes the domain to our `web`
container. Behind it, in `docker/docker-compose.dokploy.yml`: 2 api, 1 worker, Redis and PostgreSQL, none of them reachable from
outside. Uploads, PDFs and restore points go to **S3-compatible storage outside the VPS**. Everything else is on the VPS disk, so
**off-server backups are not optional**: if the VPS is lost, only what is copied elsewhere survives.

## 1. What is needed

| Item | Suggestion | Why |
|------|------------|-----|
| VPS | 4 vCPU, 8 GB RAM, NVMe, Ubuntu 24.04 LTS, with Dokploy | Chromium for PDFs, 2 api, Postgres, Redis and Dokploy itself, plus building the images on the server |
| Files storage | Contabo Object Storage, Backblaze B2 or Cloudflare R2; one private bucket | App files must not live only on the VPS |
| Backup storage | A bucket at a **second** provider | VPS snapshots live in the Contabo account; a locked account would take both |
| Two DNS names | One for the app, one for the Dokploy panel (e.g. `panel.<domain>`), both A records to the VPS | The panel needs HTTPS too |
| Email | Brevo account, sending domain with its SPF, DKIM and DMARC records (D36) | The app does not start in production without an email key |

## 2. Make the server and the panel safe (one time)

Whoever can open the Dokploy panel can read every password in it and delete the database. Do this before any real setting goes in.

1. In the panel's web server settings, enter a real address for Let's Encrypt, then give the panel its own domain with HTTPS on.
2. Open the panel at that domain. Once it works, close the plain port: **Infrastructure > Dokploy Server > Server > Disable Port 3000**
   (keep the recovery command it shows). If the panel was ever used over `http://<ip>:3000`, change its password now.
3. Turn on two-factor sign-in for the Dokploy account, and keep its password in the password manager.
4. SSH: sign in with a key, then set `PasswordAuthentication no` in `/etc/ssh/sshd_config` and restart `ssh` (keep a second session
   open while testing).
5. `apt install fail2ban unattended-upgrades`, enable both, and `timedatectl set-timezone Africa/Lagos`.
6. Firewall: `ufw default deny incoming`, allow 22, 80 and 443, `ufw enable`. **ufw does not cover ports that Docker publishes**, which
   is why step 2 closes port 3000 in Dokploy and why our compose file publishes none.
7. Add 2 GB of swap (`fallocate -l 2G /swapfile`, `chmod 600`, `mkswap`, `swapon`, add to `/etc/fstab`).

## 3. Settings

`docker/dokploy.env.example` lists every setting with a note on each. Fill it in inside Dokploy's **Environment** tab (§4), never in
the repository. The app refuses to start with a missing or placeholder value, and its log says which one.

- Keep `SESSION_SECRET`, `FIELD_ENCRYPTION_KEY`, `POSTGRES_PASSWORD` and the backup passphrase (§7) in a password manager **off the
  server**. Losing `FIELD_ENCRYPTION_KEY` makes bank details unreadable.
- `POSTGRES_PASSWORD` is fixed when the database is first created. Changing it here later does not change it in the database.
- **Rehearsal is the default:** `EMAIL_ALLOWLIST` keeps email away from real people. Put test addresses there; an **empty** list means
  everyone, so empty it only to go live.
- **Texts** need nothing here. None goes out until the Admin enters the SMS company, API key and sender ID in Settings > Text messages
  (D45). To rehearse with real texts first, list the only numbers that may get them in `SMS_ALLOWLIST`.
- Files bucket: private, with a CORS rule allowing `PUT` and `GET` from `https://<SERVER_NAME>`. Browsers upload photos straight to
  storage, so without that rule uploads fail.

## 4. Create the app in Dokploy (one time)

1. **Create a project, then a service of type Compose**, compose type **Docker Compose** (not Stack).
2. **Source:** the Git repository, branch `main`, compose path `./gdas-brief/docker/docker-compose.dokploy.yml`. For a private repository,
   make an SSH key in Dokploy and have the repository's owner add it as a read-only deploy key.
3. **Auto deploy: off.** A release is a person's decision, taken after a backup (§6).
4. **Environment:** paste `docker/dokploy.env.example` and fill it in.
5. **Domains:** the app's domain, service `web`, port `80`, HTTPS on, certificate Let's Encrypt. `SERVER_NAME` must be the same name.
6. Leave **Isolated Deployment** off and add no **Mounts** (they change what the file's paths are relative to).
7. Write down the service's **app name** (like `gdas-app-x1y2z3`): the backups need it.

## 5. First deployment

Press **Deploy**. The first build takes several minutes. In order: Postgres and Redis start, `migrate` creates the tables, loads the base
seed (roles, units, places, settings, templates, the first Admin) and stops, then the api, the worker and the web page start.
`migrate` showing as "exited (0)" is right.

Check, in this order:

1. `https://<SERVER_NAME>/api/v1/health` answers `"status":"ok"`.
2. Sign in as the first Admin and change the password when asked. The sign-in history must show **your own** address, not one starting
   `10.` or `172.`; if it does not, stop and fix it, because the audit log and the sign-in limits depend on it.
3. Make a sale with a receipt PDF, upload a photo, and make a payslip that opens only with its password.
4. Run the first backup and the restore test (§7).

There is no demo data to load (D47): the seed adds only the setup the app needs to start.

## 6. Deploying a release

Do it when the stores are closed: the app is away while the containers are replaced.

1. Merge to `main` with CI green. CI starts this same stack, signs in and makes a PDF.
2. On the server: `<path to backup-db.sh, §7>`. It must end with `done:`. Always, because migrations run by themselves in step 3.
3. Press **Deploy**, then check the health address and sign in.

To go back, revert the change on `main` and deploy again. Migrations only go forward, so that is safe only if the release's migration
just added things; otherwise restore the backup from step 2.

## 7. Backups (the part that protects GDAS)

Once, as root on the server:

1. Install the AWS CLI (it works with any S3-compatible provider), then `aws configure` with the key of the **backup** storage:

   ```
   apt install -y unzip && cd /tmp
   curl -fsSLO https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip
   unzip -q awscli-exe-linux-x86_64.zip && ./aws/install && aws --version
   ```

2. Create `/root/gdas-backup.env` and `chmod 600` it. It is kept apart from Dokploy so that the app never holds the backup key:

   ```
   BACKUP_DOCKER_CONTAINER=<app name>-postgres-1
   BACKUP_S3_BUCKET=<bucket at the second provider>
   BACKUP_S3_ENDPOINT=https://<that provider's S3 address>
   BACKUP_PASSPHRASE=<openssl rand -hex 32, also in the password manager>
   ```

3. Run it by hand; it must end with `done:`. Then add it to `crontab -e`:

   ```
   15 2 * * *  /etc/dokploy/compose/<app name>/code/gdas-brief/scripts/ops/backup-db.sh >> /root/gdas-backup.log 2>&1
   ```

It keeps 35 days of nightly copies and 12 monthly ones, and exits with an error if the dump, the upload or the clean-up fails.
**Nobody is told when it fails**, so check it weekly (§8). The nightly restore points made by the app (D35) are an extra copy, not a
replacement. Also switch on Contabo's own snapshot as a third layer.

**Run the restore test once before go-live**, and every quarter; record it in the table in `PROGRESS.md`. It restores into a throwaway
container, so it can run on the server without touching the live database:

```
aws --endpoint-url <BACKUP_S3_ENDPOINT> s3 ls s3://<BACKUP_S3_BUCKET>/daily/
aws --endpoint-url <BACKUP_S3_ENDPOINT> s3 cp s3://<BACKUP_S3_BUCKET>/daily/<newest file> .
read -rs BACKUP_PASSPHRASE && export BACKUP_PASSPHRASE      # paste it from the password manager: that tests the saved copy too
/etc/dokploy/compose/<app name>/code/gdas-brief/scripts/ops/restore-test.sh <newest file> && rm <newest file>
```

**The Admin's own copy (D46).** Settings > Backups and reset > Download everything gives one Zip: Excel workbooks, every file, and
`Restore copy/*.gdasbk`. To put the system back on a new server from it, deploy the same version with the **same**
`FIELD_ENCRYPTION_KEY`, copy the Zip's `Files/` folder into the storage bucket as it is, then from the api container:

```
pnpm db:restore-copy /path/to/gdas-<date>.gdasbk --replace-everything
```

It replaces everything in that database and refuses a copy made by a different version.

## 8. Watching it

- Uptime check on `https://<SERVER_NAME>/api/v1/health` (a free external monitor, alert to two phones).
- Weekly: `tail /root/gdas-backup.log` ends with `done:` and last night's date, and `df -h` shows room (a full disk stops Postgres and
  Redis). Dokploy's image and build-cache clean-up is safe to use.
- **Never use Dokploy's volume clean-up, and never tick "delete volumes" when deleting the app.** The database is a volume, and the
  clean-up removes every volume that no container is using at that moment.
- Sentry: still to wire (needs a DSN).

## 9. Known risks of this choice

- One server is one point of failure. Expect downtime when the VPS reboots or Contabo has an incident; backups cover data, not uptime.
- The Dokploy panel is a second way in, as powerful as root on the server. Keep Dokploy updated, and keep its accounts few.
- Latency from Europe to Nigeria is higher than a Cape Town region; check the till and day-close screens on a real Nigerian connection.
