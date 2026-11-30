# GDAS: setting up a new development PC (no Docker)

This file is written for an AI coding agent (or a developer) setting up the GDAS Operations Platform on a fresh
Windows PC, from `git clone` to a running app with demo data. Follow the steps in order. Each step says how to check
that it worked. Do not skip the checks.

**Docker is not used.** Postgres, Redis, S3 storage and the email catcher run as native Windows programs, managed by
`scripts/local/services.ps1`. Ignore `docker-compose.yml`, `docker/` and anything in the README that says
`docker compose up`.

---

## Rules for the agent doing the setup

1. Do not install or start Docker, WSL containers or Testcontainers.
2. Never commit `.env`, anything under `.local/`, or any secret. They are git-ignored; keep it that way.
3. Do not run `prisma migrate dev`, `prisma migrate reset` or `prisma db push` during setup. `migrate dev` can create
   new migration files and `reset` wipes data. Use `prisma migrate deploy` (step 7).
4. Do not delete `.local/pgdata` or drop databases without asking the person first.
5. Do not change application code to make setup work. If a step fails, use the troubleshooting section, then ask.
6. Run commands in **Windows PowerShell** unless a step says otherwise. In Windows PowerShell 5.1, `&&` does not work;
   run commands one at a time.

---

## 0. What the clone contains

Repository: **https://github.com/bayodelefaith/GDAS** (branch `main`).

The git repository root holds the project brief. **The application itself is in the `gdas-brief/` subfolder.**
Every command below runs from `gdas-brief/` unless it says otherwise.

```
GDAS/                        <- git repository root (this file, CLAUDE.md, README.md)
├─ templates/                static HTML screen previews for management approval (open index.html; not part of the app)
└─ gdas-brief/               <- the application: run everything from here
   ├─ apps/api/              NestJS API + background worker, Prisma schema, migrations, seeds
   ├─ apps/web/              React + Vite web app
   ├─ packages/shared/       shared Zod schemas, enums, money/date helpers
   ├─ scripts/local/         services.ps1, start-gdas.ps1, stop-gdas.ps1 (native services, no Docker)
   ├─ start-gdas.bat         one-click start (services + migrations + app + browser)
   ├─ stop-gdas.bat          one-click stop
   ├─ docs/                  full specification; docs/PROGRESS.md is the current status
   ├─ design-system/         the approved UI design system the screens follow
   ├─ gdas-ui-handoff/       design handoff from the UI sessions (reference; see its README-HANDOFF.md)
   ├─ .claude/skills/        the UI UX Pro Max skill used for UI work
   └─ .env.example           template for .env
```

`gdas-brief/gdas-ui-handoff/` and `templates/` are reference material. Setup does not need them. The handoff has
already been merged into the app (`design-system/`, `docs/design/`, `apps/web/src/styles/gdas-neubrutalism.css`), and
the app's copies have changed since. **Do not follow the copy steps in `README-HANDOFF.md`.** They would overwrite
newer files with older ones.

Not in the clone (created during setup): `node_modules/`, `.env`, `.local/` (service programs and their data),
`apps/api/src/generated/` (Prisma client), build outputs.

---

## 1. Prerequisites

Windows 10 or 11, 64-bit, with internet access (setup downloads from npm and GitHub). About 5 GB of free disk space;
the app misbehaves when the disk is nearly full.

Install these. `winget` commands are given; any equivalent installer is fine.

| Tool | Version | Install |
|---|---|---|
| Git | any recent | `winget install Git.Git` |
| Node.js | **24** (the repo's `.nvmrc`; 22.19+ minimum for integration tests) | `winget install CoreyButler.NVMforWindows`, open a new terminal, then `nvm install 24` and `nvm use 24` |
| pnpm | **12.14.0** exactly (pinned in `package.json`, and `engine-strict` is on) | `npm install -g pnpm@12.14.0` |
| PostgreSQL | 17 (what the spec and CI use) or 18 | `winget install PostgreSQL.PostgreSQL.17` |
| qpdf | any recent | `winget install QPDF.QPDF` (encrypts payslip PDFs) |

Notes:

- **PostgreSQL must be installed under `C:\Program Files\PostgreSQL\<version>\`** (the installer's default).
  `services.ps1` looks for `pg_ctl.exe` there. GDAS does not use the installer's own database server (port 5432) or
  its superuser password. It creates a separate database cluster in `.local\pgdata` on **port 5433**. The installer's
  own service can stay running; it does not conflict.
- Redis, S3 storage (RustFS, which speaks the MinIO/S3 API) and Mailpit are **not** installed by hand. Step 5
  downloads portable copies into `.local\`.

**Check** (open a new PowerShell window first so PATH updates apply):

```powershell
git --version
node -v          # v24.x
pnpm -v          # 12.14.0
Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\pg_ctl.exe'
Get-ChildItem 'C:\Program Files\qpdf*\bin\qpdf.exe'
```

If a check fails, fix it before continuing.

---

## 2. Clone the repository

```powershell
cd $HOME\Desktop
git clone https://github.com/bayodelefaith/GDAS.git GDAS
cd GDAS\gdas-brief
```

If the repository is private, the person's GitHub account must first be added as a collaborator
(GitHub → repository → Settings → Collaborators). On the first clone, Git Credential Manager (bundled with Git for
Windows) opens a browser window to sign in to GitHub. The person signs in there. Never ask for their password or a
token in chat. If the clone fails with `Repository not found`, the account does not have access yet.

Set the person's own name and email for commits if they are not set already. Ask them for these values:

```powershell
git config --global user.name   # prints nothing if not set
git config --global user.name  "<their name>"
git config --global user.email "<their GitHub email>"
```

**Check:** `Test-Path package.json`, `Test-Path scripts\local\services.ps1` and `Test-Path pnpm-lock.yaml` all print
`True`. `git remote -v` shows `https://github.com/bayodelefaith/GDAS.git`.

---

## 3. Create `.env`

```powershell
Copy-Item .env.example .env
```

Then edit `.env`:

1. **`QPDF_PATH`**: set it to the full path of `qpdf.exe`. Find it with
   `(Get-ChildItem 'C:\Program Files\qpdf*\bin\qpdf.exe').FullName`, for example
   `QPDF_PATH=C:\Program Files\qpdf 12.4.2\bin\qpdf.exe`. Without this, payslip PDFs fail.
2. Leave everything else as it is. The defaults match the local services exactly:

   | Setting | Value |
   |---|---|
   | `DATABASE_URL` | `postgresql://gdas:gdas@localhost:5433/gdas?schema=public` |
   | `REDIS_URL` | `redis://localhost:6379` |
   | `S3_ENDPOINT` | `http://localhost:9000` (user `minioadmin`, password `minioadmin`, bucket `gdas-files`) |
   | `SMTP_HOST` / `SMTP_PORT` | `localhost` / `1025` (Mailpit catches every email) |
   | `SMS_PROVIDER` | `log` (SMS are written to the log, never sent) |

The `change-me` secrets in `.env.example` are accepted in development and rejected when `NODE_ENV=production`, so they
are fine on a development PC. Do not put real SES or Termii keys in a development `.env`.

Keep the database settings at their defaults. The Prisma command line reads `apps\api\.env` (not the root `.env`) and
otherwise falls back to the default URL above. If you ever change `DATABASE_URL`, copy `.env` to `apps\api\.env` too.

---

## 4. Install dependencies

```powershell
pnpm install
```

This builds some native modules (`sharp`, `@node-rs/argon2`, Prisma engines, `@swc/core`, `esbuild`). They are
allowed in `pnpm-workspace.yaml`, so no extra approval is needed.

Then install the Chromium build that Playwright uses. The worker needs it to render PDFs (receipts, invoices, purchase
orders, payslips) and the end-to-end tests need it:

```powershell
pnpm exec playwright install chromium
```

**Check:** `pnpm install` ends without errors and `Test-Path node_modules\.pnpm` prints `True`.

---

## 5. Set up and start the local services (one time)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\local\services.ps1 setup
```

This:

- creates a Postgres cluster in `.local\pgdata` (user `gdas`, password `gdas`, port 5433, timezone `Africa/Lagos`)
  and a `gdas` database in it;
- downloads RustFS (S3 storage) and Mailpit into `.local\bin\`;
- downloads a portable Redis 5.0.14 into `.local\redis\`.

Then start them:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\local\services.ps1 start
```

`start` also creates the `gdas-files` bucket. It runs a script through pnpm, so step 4 must be done first. Windows
Firewall may ask about `rustfs.exe`, `mailpit.exe` or `redis-server.exe`. They only listen on this PC; allowing
private networks is enough.

**Check:**

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\local\services.ps1 status
```

Expected: every line says `up`.

```
Postgres       :5433  up
Redis          :6379  up
S3 storage     :9000  up
Mailpit SMTP   :1025  up
Mailpit inbox  :8025  up
```

---

## 6. Generate the Prisma client

The generated client (`apps\api\src\generated\`) is not committed, and `pnpm dev` does not create it.

```powershell
pnpm --filter @gdas/api db:generate
```

**Check:** `Test-Path apps\api\src\generated` prints `True`.

---

## 7. Create the database tables

```powershell
pnpm --filter @gdas/api exec prisma migrate deploy
```

This applies every migration in `apps\api\prisma\migrations\` in order. Prisma prints progress to stderr. Judge
success by the final message ("All migrations have been successfully applied") or by the exit code, not by red text.

**Check:** `pnpm --filter @gdas/api exec prisma migrate status` reports the database schema is up to date.

---

## 8. Seed the database

The base seed is required. It adds roles, units, locations, settings, templates and the first admin user:

```powershell
pnpm db:seed
```

The demo seed is for development only. It adds staff in every role, catalogue, stock, customers, sales, vendors,
purchase orders and flagged demo advisory content:

```powershell
pnpm db:seed:demo
```

The demo seed runs through the real services, so it takes a few minutes. It refuses to run twice on the same database,
and it refuses to run in production. Never run it against a production database.

**Check:** both commands finish without an error.

---

## 9. Start the app

The simplest way is to double-click `start-gdas.bat`, or run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\local\start-gdas.ps1
```

It starts any services that are down, applies any new migrations, opens a window named "GDAS: API, worker and web"
that runs `pnpm dev`, waits until the app answers, and opens the browser. The app's output goes to `.local\app.log`.
The first start takes a minute or two.

The manual equivalent, with services already running, is `pnpm dev`. It builds `packages/shared`, then runs shared
(watch), the API, the worker and the web app together.

| What | Address |
|---|---|
| Web app | http://localhost:5173 |
| API health | http://localhost:3000/api/v1/health |
| Mailpit (every email the app sends) | http://localhost:8025 |
| S3 storage | http://localhost:9000 (`minioadmin` / `minioadmin`) |

**Check:**

```powershell
(Invoke-WebRequest http://localhost:3000/api/v1/health -UseBasicParsing).StatusCode   # 200
(Invoke-WebRequest http://localhost:5173 -UseBasicParsing).StatusCode                 # 200
```

### Demo logins (after `pnpm db:seed:demo`)

The password for every demo account is `Demo-Pass-2026!`.

| Account | Notes |
|---|---|
| `admin@demo.gdas.test`, `ops@demo.gdas.test` | Need a two-step code. Run `pnpm --filter @gdas/api demo:code` and use it within 30 seconds |
| `attendant.cathedral@demo.gdas.test`, `attendant.oda@demo.gdas.test` | Store attendants, till PIN `1234` |
| `farm.akure@demo.gdas.test`, `supply@demo.gdas.test` | Farm and supply roles |

The base-seed admin comes from `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` in `.env`. That user must change the
password at first login.

**Final check:** sign in as `attendant.cathedral@demo.gdas.test`, then as `admin@demo.gdas.test` with a code from
`demo:code`. Both should reach their home screens.

---

## 10. Verify the toolchain

Run these from `gdas-brief/`. All should pass on a correct setup:

```powershell
pnpm lint          # zero warnings allowed
pnpm typecheck
pnpm test          # unit and component tests
```

### Integration tests without Docker (optional, slow)

Integration tests normally start Testcontainers (Docker). To use the local services instead, set these variables.
The tests create and drop their own throwaway databases (`gdas_t_*`). Use a Redis database other than 0, because the
dev worker uses database 0 and would take the test jobs.

```powershell
$env:TEST_PG_ADMIN_URL = 'postgresql://gdas:gdas@localhost:5433/postgres'
$env:TEST_REDIS_URL    = 'redis://localhost:6379/7'
$env:TEST_S3_ENDPOINT  = 'http://localhost:9000'
pnpm test:int
```

The full integration run can take 45 minutes or more on a slow PC. Stop the dev app (`stop-gdas.bat`) first if the
PC is short on memory.

### End-to-end tests (optional)

```powershell
pnpm test:e2e
```

---

## 11. Daily use

| Task | Command |
|---|---|
| Start everything | `start-gdas.bat` |
| Stop the app (API, worker, web) | `stop-gdas.bat`, or close the "GDAS: API, worker and web" window |
| Stop the app and the services | `stop-gdas.bat -All` |
| Services only | `scripts\local\services.ps1 start` / `stop` / `status` |
| Get the other builder's changes | Stop the app, `git pull`, `pnpm install`, `pnpm --filter @gdas/api db:generate`, then `start-gdas.bat` (it applies new migrations itself) |

The services do not start with Windows. After a reboot, run `start-gdas.bat`.

### Working alongside the other builder

Two people push to the same repository, so:

- Run `git pull` before starting work and before pushing.
- Commit in small, logical commits with conventional messages, such as `feat(inventory): ...` or `fix(pos): ...`
  (see `gdas-brief/CLAUDE.md`).
- Update `gdas-brief/docs/PROGRESS.md` at the end of each working session, as `CLAUDE.md` requires. It is how the
  other builder knows what changed and what is next. If you both edited it, merge both sets of notes by hand.
- Never edit a migration that is already on GitHub. Change `schema.prisma` and create a new migration with
  `pnpm db:migrate`, then commit the new folder under `apps/api/prisma/migrations/`. If both builders add a migration
  at the same time, the later one may need recreating: talk to each other before pushing schema changes.
- Each PC has its own database. Demo data and anything typed into the local app is not shared through git.
- Never commit `.env`, `.local/` or anything under `.azure/`. The `.gitignore` already excludes them; do not force-add
  them.

---

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `PostgreSQL is not installed (expected C:\Program Files\PostgreSQL\<version>)` | Postgres is missing or installed somewhere else. Install it to the default location (step 1). |
| `running scripts is disabled on this system` | Always call the scripts with `powershell -NoProfile -ExecutionPolicy Bypass -File ...`, or use the `.bat` files. |
| `Port 5433 is already in use` | Another Postgres (or old Docker container) is using 5433. Stop it. GDAS's cluster must own 5433. |
| Port 6379, 9000 or 1025 already in use | Another Redis, MinIO or mail catcher is running. Stop it, or check that it really is a leftover GDAS service (`services.ps1 status`). |
| `Cannot find module ... generated ...` when the API starts | The Prisma client is missing. Run step 6. |
| `ERR_PNPM_UNSUPPORTED_ENGINE` or wrong pnpm version | Install exactly `pnpm@12.14.0` and Node 24 (step 1). |
| BullMQ warns that Redis 6.2+ is recommended | Expected with the portable Redis 5.0.14 build. Everything works. Ignore it. |
| Payslip PDFs fail | `QPDF_PATH` in `.env` does not point at `qpdf.exe` (step 3). |
| PDFs fail with a Chromium or browser launch error | Run `pnpm exec playwright install chromium` (step 4). |
| Bucket errors on upload | S3 storage started without the bucket. Run `pnpm --filter @gdas/api exec tsx scripts/make-bucket.ts`. |
| App stops answering while `services.ps1 status` shows everything up | Usually a full disk. Free space, then run `start-gdas.bat`. Look in `.local\app.log`. |
| `db:seed:demo` says the demo data already exists | It only runs once per database. This is expected on a second run. |
| Lots of `gdas_t_*` databases | Left behind by integration test runs that were killed. They are safe to drop (`DROP DATABASE ... WITH (FORCE)` on port 5433). |

To start again with an empty database, ask the person first, because this deletes all local data. Then stop
everything (`stop-gdas.bat -All`), delete `.local\pgdata`, and repeat steps 5 and 7 to 8.

---

## If the new PC is not Windows

`scripts/local/*.ps1` and the `.bat` files are Windows-only. On macOS or Linux, install the same services natively
(Homebrew or the system package manager) with **the same ports and credentials**. Then `.env.example` works
unchanged:

- PostgreSQL 17: user `gdas`, password `gdas`, database `gdas`, **port 5433**, `timezone = 'Africa/Lagos'`
- Redis 6.2+ on 6379, with `maxmemory-policy noeviction`
- An S3-compatible server (RustFS or MinIO) on 9000 with `minioadmin` / `minioadmin`, then create the bucket with
  `pnpm --filter @gdas/api exec tsx scripts/make-bucket.ts`
- Mailpit: SMTP on 1025, web inbox on 8025
- qpdf on the PATH

After that, steps 4 and 6 to 10 are the same (use `pnpm dev` to start the app).

---

## Where to go next

Read `gdas-brief/CLAUDE.md` (the non-negotiable rules), then `gdas-brief/docs/PROGRESS.md` (what is built, what is
next, open questions) and `gdas-brief/docs/README.md` (the index of the specification).
