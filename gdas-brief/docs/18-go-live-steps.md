# 18. Going live on the VPS, step by step

For the person setting up the server. Work from top to bottom and do not skip a check: each step needs the one before it.
The reasons and the details are in `17-contabo-vps-runbook.md`; what GDAS itself still has to supply is in
`16-go-live-checklist.md`.

Replace everything in `<angle brackets>` with your own value. Never save a password or key in this repository: it is public.

**What is already done:** the VPS runs Dokploy, and the app's domain points at the VPS.

## Step 1. Get these ready

- [ ] **Password manager**, kept off the server. Every password and key below goes in it.
- [ ] **Storage for files** (photos, receipts, payslips). The steps below use Cloudflare R2 because it is set up entirely on its
      website; any S3-compatible storage works.
- [ ] **Storage for backups at a different company** from the first one and from the VPS, for example Backblaze B2.
- [ ] **Brevo account** for email, with GDAS's sending domain verified. Brevo shows the DNS records to add (SPF, DKIM, DMARC).
- [ ] **BulkSMSNigeria account** with money on it and the sender ID approved. Approval can take days, so start now. The app can be
      set up without it; texts just wait.

## Step 2. Merge the code

- [ ] On GitHub, wait until every check on the go-live pull request is green, then merge it into `main` with **Create a merge commit**.

The server must run `main`, so nothing below works before this.

## Step 3. Make the server safe

Anyone who can open the Dokploy panel can read every password in it. Do this before entering any real setting.

- [ ] Point a second name, such as `panel.<domain>`, at the VPS. Give the panel that domain in Dokploy, with HTTPS on.
- [ ] Open the panel at the new address. When it works, turn off port 3000 in Dokploy's server settings, change the Dokploy password if
      you ever used it over plain `http://`, and turn on two-factor sign-in.
- [ ] Sign in to the server with an SSH key. Test the key in a second window, then turn off SSH passwords (`docs/17` §2).
- [ ] As root on the server, run:

```
apt update && apt install -y fail2ban unattended-upgrades
systemctl enable --now fail2ban unattended-upgrades
timedatectl set-timezone Africa/Lagos
ufw default deny incoming && ufw allow 22 && ufw allow 80 && ufw allow 443 && ufw enable
```

- [ ] If `swapon --show` prints nothing, add 2 GB of swap, or building the app can run out of memory:

```
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

## Step 4. Set up file storage

In Cloudflare, under **R2 object storage**:

- [ ] Create a bucket named `gdas-files`. Leave it private.
- [ ] Open the bucket, then **Settings > CORS Policy > Add CORS policy**, and paste this with your domain. Without it, photo and Excel
      uploads fail.

```
[
  {
    "AllowedOrigins": ["https://<domain>"],
    "AllowedMethods": ["GET", "PUT"],
    "AllowedHeaders": ["Content-Type"],
    "MaxAgeSeconds": 3600
  }
]
```

- [ ] Back on the R2 overview, **API Tokens > Manage**, create a token with **Object Read & Write** for this bucket only. Save the Access
      Key ID and the Secret Access Key at once: the secret is shown only once.
- [ ] Note the S3 address it shows, like `<account id>.r2.cloudflarestorage.com`.

## Step 5. Create the app in Dokploy

- [ ] Create a project, then a service of type **Compose**, compose type **Docker Compose** (not Stack).
- [ ] Source: this Git repository, branch `main`, compose path `./gdas-brief/docker/docker-compose.dokploy.yml`.
- [ ] **Auto deploy: off.** Leave **Isolated Deployment** off and add no **Mounts**.
- [ ] Domain (a **Domains** tab or a card under **General > Networking**, depending on the Dokploy version): your domain, service `web`,
      container port `80`, HTTPS on, certificate Let's Encrypt.
- [ ] Write down the service's **app name**, like `gdas-app-x1y2z3`. The backups need it.

## Step 6. Fill in the settings

- [ ] Make the secrets on the server, and save the result in the password manager:

```
for n in POSTGRES_PASSWORD REDIS_PASSWORD SESSION_SECRET CSRF_SECRET BREVO_WEBHOOK_SECRET; do echo "$n=$(openssl rand -hex 32)"; done
echo "FIELD_ENCRYPTION_KEY=base64:$(openssl rand -base64 32)"
```

- [ ] Paste all of `docker/dokploy.env.example` into the app's **Environment** tab and fill it in:

| Setting | Value |
|---|---|
| `SERVER_NAME` | The domain, without `https://` |
| The six secrets | From the command above |
| `SEED_ADMIN_...` | The first Admin's name, email, phone (`+234...`) and a first password |
| `S3_PUBLIC_HOST` | The storage address from step 4, without `https://` |
| `S3_REGION` | `auto` for Cloudflare R2; otherwise what the storage company says |
| `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | From step 4 |
| `BREVO_API_KEY`, `EMAIL_FROM` | From Brevo; the sender must be on the verified domain |
| `EMAIL_ALLOWLIST` | **Your own email for now**, so nobody else gets a message while you test |
| `SMS_ALLOWLIST` | **Your own number for now** |

**Keep `FIELD_ENCRYPTION_KEY` for good.** Without it, saved bank details and the Admin's restore copies cannot be read.

## Step 7. Deploy and check

- [ ] Press **Deploy** and watch the log. The first build takes several minutes. `migrate` ending with "exited (0)" is right: it creates
      the database and stops.
- [ ] `https://<domain>/api/v1/health` shows `"status":"ok"`.
- [ ] Sign in as the first Admin and choose a new password.
- [ ] Open your sign-in history. It must show your own internet address. If it starts with `10.` or `172.`, stop: the security log would
      be wrong.
- [ ] Upload a photo to a product. This proves the file storage works.
- [ ] In Brevo, add a webhook for delivery reports to `https://<domain>/api/v1/webhooks/brevo?token=<BREVO_WEBHOOK_SECRET>`.
- [ ] In the app, **Settings > Text messages**: enter BulkSMSNigeria, the API key and the sender ID, then send a test text to yourself.

## Step 8. Turn on backups, and prove one works

- [ ] Follow `docs/17` §7: install the AWS tool, create `/root/gdas-backup.env`, run the backup by hand until it ends with `done:`, then
      add the nightly line to `crontab -e`.
- [ ] Run the restore test from the same section. **Do not enter real data until it passes.**
- [ ] Set up a free uptime monitor on the health address, with alerts to two phones.

## Step 9. Enter the setup data

Everything in this step is kept by the reset in step 10.

- [ ] **Settings > Business settings:** address, RC number, phones and bank details, as printed on receipts and
      invoices.
- [ ] **Settings > Users:** a second Admin first, then the staff. Each person gets a link that works once, for 30 minutes.
- [ ] **Settings > Imports**, in this order: products (the prepared file has the 134 products, their packs and a price column), reorder
      levels, vendors, vendor products, customers, employees.
- [ ] Press **Deploy** once more in Dokploy. This links the products to their active ingredients.

## Step 10. Rehearse, then clear the rehearsal

- [ ] With each role, try a real day: open a shift, make a cash sale and a credit sale, print a receipt, take a return, move stock between
      stores, close the day. Use a phone and a tablet, on the stores' own internet.
- [ ] Write down what goes wrong, and have it fixed before going on.
- [ ] **Settings > Backups and reset > Reset all data.** It waits 24 hours, then deletes every sale, stock movement and message. Users,
      products, prices, customers, vendors, employees and settings stay. Plan for this day.

## Step 11. Go live at the first store

- [ ] The evening before opening, count the stock. Import **opening stock** (quantity, cost, batch and expiry), then the opening amounts
      owed by customers and to vendors. Import these only after the reset, because it deletes them.
- [ ] Check ten products on the shelf against the app.
- [ ] Empty `EMAIL_ALLOWLIST` and `SMS_ALLOWLIST` in the Environment tab, run a backup, then press **Deploy**. **From now on, messages reach
      real customers and vendors.**
- [ ] Open the first shift.

## Step 12. After opening

- [ ] For 2 to 4 weeks, keep the spreadsheet beside the app and compare the totals every evening.
- [ ] Then add the second store, then the farms and supply.
- [ ] Payroll comes last: only after the accountant has approved the tax rules, and with one month run beside the old way.
- [ ] Advisory: only after the agronomist has checked what was entered.
- [ ] Every week: look at the end of `/root/gdas-backup.log` and the free disk space (`df -h`).

## If something goes wrong

| What you see | Look at |
|---|---|
| The page does not open, or the certificate is wrong | The domain in Dokploy: service `web`, port `80`, and the same name as `SERVER_NAME`. Deploy again after changing it |
| The deployment stops | The `migrate` and `gdas-api` logs. A missing setting is named there |
| The build is killed or hangs | Memory: add the swap from step 3 |
| Photos or Excel files will not upload | The CORS policy in step 4: the exact domain, with `https://` and no `/` at the end |
| Emails do not arrive | **Settings > Message log** gives the reason. While testing, only addresses in `EMAIL_ALLOWLIST` get email |
| A new version broke something | Going back to the version before: `docs/17` §6 |

**Never** use Dokploy's volume clean-up, and never tick "delete volumes": the database is in one.
