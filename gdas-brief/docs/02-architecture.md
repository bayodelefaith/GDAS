# 02. Architecture and stack

## 1. Shape

**Modular monolith.** One NestJS API process (HTTP) and one worker process (queues and schedules) built from the
same codebase, sharing one PostgreSQL database and one Redis. One React single-page app. No microservices.

```
Staff devices (phone, tablet, desktop)
        │ HTTPS
   Nginx (TLS, static web app, reverse proxy /api)
        │
   API (NestJS)  ──enqueue──►  Redis (BullMQ queues, sessions, rate limits)  ◄──consume── Worker (NestJS)
        │                                                                         │
   PostgreSQL (Prisma)  ◄────────────────────────────────────────────────────────┘
        │                                                                         │
   S3-compatible storage (PDFs, photos, imports) ◄────────────────────────────────┤
                                                                                  ├── Amazon SES (email)
                                                                                  └── SMS company (D45)
```

Principles:
- Requests that serve a user never call an external provider synchronously. Email, SMS, PDF rendering,
  imports, scheduled scans and summary refreshes run in the worker.
- Module boundaries match the docs in `docs/modules/`. A module may call another module only through its
  exported service, never through its repository/Prisma models directly, except read-only reporting queries
  in the `reports` and `dashboards` modules.
- Server-side permission enforcement (CASL abilities + field filtering) on every endpoint.

## 2. Technology choices

| Concern | Choice | Notes |
|---|---|---|
| Runtime | Node.js Active LTS | Pin in `.nvmrc` and `engines` |
| Language | TypeScript, `strict: true` | No `any` without a comment explaining why |
| Package manager | pnpm workspaces | |
| API framework | NestJS | Modules, guards, interceptors, pipes |
| ORM | Prisma | Migrations committed; `prisma validate` in CI |
| Database | PostgreSQL (current stable major) | Managed service in production |
| Queue / scheduler | BullMQ (`@nestjs/bullmq`) on Redis | Repeatable jobs for schedules (cron, `tz: Africa/Lagos`) |
| Validation | Zod schemas in `packages/shared`, used by API (pipe) and web (forms) | One source of truth |
| Permissions | CASL (`@casl/ability`, `@casl/prisma`) | Abilities built from role + scope + flags |
| Auth | Session cookie (httpOnly, Secure, SameSite=Lax) with session store in Redis | No JWT in browser storage |
| Password hashing | argon2id | |
| 2FA | TOTP (`otplib`), QR enrolment, 10 one-time recovery codes | Required for ADMIN, OPS_MANAGER |
| Field encryption | AES-256-GCM, key from `FIELD_ENCRYPTION_KEY` | Bank account numbers, TOTP secrets |
| Decimal | `Prisma.Decimal` (decimal.js) | Helper library in `packages/shared/src/money.ts` |
| Dates | `date-fns` + `date-fns-tz` | Business TZ `Africa/Lagos` |
| IDs | `@paralleldrive/cuid2` | |
| Frontend | React + Vite + React Router | SPA |
| Data fetching | TanStack Query | |
| Forms | react-hook-form + `@hookform/resolvers/zod` | |
| Styling / UI | Tailwind CSS + shadcn/ui (Radix) | Mobile-first |
| Charts | Recharts | |
| Tables | TanStack Table | Server-side pagination/sort |
| Barcode scanning | `@zxing/browser` (camera) + keyboard-wedge scanners | |
| PDF | HTML templates (Handlebars) rendered with Playwright Chromium in the worker | |
| PDF encryption | `qpdf` CLI in worker image | Payslips only |
| Excel import/export | `exceljs` | |
| Email | Amazon SES (SDK v3) behind `EmailProvider` | Mailpit in development |
| SMS | BulkSMSNigeria or Termii behind `SmsProvider`, set up by the Admin (D45) | Console/log provider in development |
| Storage | S3 API behind `FileStorage` | MinIO in development |
| Logging | pino (`nestjs-pino`), JSON logs | Request ID on every log line |
| Errors | Sentry (api, worker, web) | DSN via env |
| Testing | Vitest (unit), Testcontainers Postgres (integration), Playwright (e2e) | |
| Lint/format | ESLint + Prettier | Zero warnings in CI |
| CI/CD | GitHub Actions | lint, typecheck, test, build, migrate, deploy |
| Containers | Docker, docker compose | |

## 3. Repository layout

```
/
├─ CLAUDE.md
├─ docs/
├─ .env.example
├─ docker-compose.yml               # dev: postgres, redis, minio, mailpit
├─ docker/
│  ├─ api.Dockerfile               # api + worker image (includes chromium + qpdf for worker)
│  ├─ web.Dockerfile               # builds static web and serves via nginx
│  ├─ nginx.conf
│  └─ docker-compose.prod.yml
├─ .github/workflows/ci.yml, deploy.yml
├─ packages/
│  └─ shared/
│     └─ src/
│        ├─ enums.ts               # all enums mirrored from Prisma for the web
│        ├─ schemas/<module>.ts    # zod request/response schemas
│        ├─ permissions.ts         # actions, subjects, field classes
│        ├─ money.ts               # Decimal helpers, formatting ₦
│        ├─ dates.ts               # business-date helpers (Africa/Lagos)
│        └─ calc/                  # pure calculation functions (see 05-business-rules)
│           ├─ wac.ts, fefo.ts, reorder.ts, credit.ts, dose.ts, ranking.ts,
│           ├─ payroll.ts, supply-costing.ts, po-threshold.ts, units.ts
├─ apps/
│  ├─ api/
│  │  ├─ prisma/schema.prisma, migrations/, seed/
│  │  ├─ templates/                # handlebars: pdf/*.hbs, email/*.hbs, sms/*.txt (defaults; DB overrides)
│  │  └─ src/
│  │     ├─ main.ts                # HTTP
│  │     ├─ main.worker.ts         # BullMQ processors + schedulers
│  │     ├─ common/                # guards, interceptors (audit, field filter), pipes, errors
│  │     └─ modules/<module>/      # controller, service, dto, calc, processors, tests
│  └─ web/
│     └─ src/
│        ├─ app/                   # router, layout, auth context, ability context
│        ├─ components/            # shared UI
│        ├─ features/<module>/     # pages, components, hooks per module
│        └─ lib/                   # api client, formatters, permissions helpers
```

## 4. Backend modules

| Module | Responsibility |
|---|---|
| `auth` | Login, logout, sessions, PIN switch, 2FA, password reset, lockout, login history |
| `users` | Users, roles, scopes, advisor flag, discount limits, delegation |
| `audit` | Append-only audit log write and query |
| `settings` | Typed settings with effective dates; number sequences |
| `locations` | Units and locations |
| `catalogue` | Categories, products, packs, prices, reorder settings, active ingredients link |
| `inventory` | Stock ledger, balances, batches, transfers, requisitions, counts, adjustments, write-offs, valuation, alerts |
| `customers` | Customers, consent, credit status/limits |
| `sales` | POS, held carts, payments, receipts, returns, voids, shifts, day close |
| `receivables` | Invoices, customer payments, allocations, aging, statements, reminders (used by sales, supply, farms, piggery) |
| `advisory` | Knowledge base, consultations, ranking, dose calc, prescriptions, follow-ups, flags |
| `purchasing` | Vendors, vendor products, POs, GRNs, vendor returns, vendor invoices, vendor payments |
| `supply` | Sources, supply orders, sourcing, trips, waste, acceptance, source payments |
| `farms` | Farms, plots, crop cycles, soil, seed lots, nursery, transplanting, treatments, equipment, harvest, farm sales, tasks |
| `finance` | Expenses, revenue rollup, unit P&L, consolidated P&L, payables view, month-end pack, piggery basic |
| `payroll` | Employees, salary components, attendance, tax rule sets, runs, advances, payslips, bank schedules |
| `notifications` | Templates, outbound messages, in-app notifications, preferences, opt-outs, providers |
| `files` | Upload (presigned), download (signed URLs), image resizing |
| `pdf` | Render templates to PDF, store, encrypt |
| `jobs` | Scheduler registration, job monitoring endpoint for Admin |
| `reports` | Report queries and exports (Excel/PDF) |
| `dashboards` | Dashboard endpoints per role; summary tables refresh |
| `imports` | Excel templates download, upload, validate, preview, commit |

## 5. Worker queues

| Queue | Jobs |
|---|---|
| `email` | send email (with attachments) |
| `sms` | send SMS |
| `pdf` | render receipt, PO, GRN, invoice, prescription, payslip, statement, delivery note, summaries |
| `alerts` | low-stock scan, expiry scan, overdue scans, late PO scan, approval reminders |
| `reports` | weekly summary, month-end pack, end-of-day summary |
| `summaries` | refresh dashboard summary tables |
| `imports` | parse/validate/commit Excel imports |
| `payroll` | compute run, generate payslips, send payslips |

All processors: idempotent (use a job key), retries with exponential backoff (5 attempts: 30 s, 2 m, 10 m, 30 m, 2 h),
on final failure mark the related record's delivery status `FAILED` and raise an Admin in-app alert.

## 6. Environments and infrastructure

| Environment | Purpose | Data |
|---|---|---|
| Development | Local, docker compose | Base seed (no demo data, D47) |
| Staging | GDAS user testing and training | Base seed + anonymised data; SMS goes to an allowlist only |
| Production | Live | Base seed + imports from GDAS |

Production (version 1):
- One Linux VM (2 vCPU / 4 GB RAM minimum; 4 GB+ recommended because of Chromium) running
  `docker-compose.prod.yml`: nginx (TLS via Let's Encrypt / certbot), api (2 replicas), worker (1), redis.
- Managed PostgreSQL with automated daily backups and point-in-time recovery enabled.
- S3 bucket (private) for files, with lifecycle rules (keep everything; move older than 1 year to infrequent access).
- Nightly encrypted `pg_dump` to a separate bucket/account (off-site copy), retained 35 days, plus monthly kept 12 months.
- Quarterly restore test (documented in `docs/PROGRESS.md` runbook section when performed).
- Region: AWS Cape Town (`af-south-1`) or a European region. Confirm data-residency expectations (open item).
- Firewall: only 80/443 public; SSH restricted by IP or via SSM; database not public.
- Monitoring: Sentry, uptime monitor on `/api/v1/health`, disk/CPU alarms, BullMQ failed-job alarm to Admin.

## 7. Environment variables

See `/.env.example` for the full list. Required groups: app (`NODE_ENV`, `APP_URL`, `API_URL`, `TZ=Africa/Lagos`),
database, redis, session secret, field encryption key, S3, email provider, Sentry, seed admin credentials.

## 8. Cross-cutting implementation details

- **Request context:** a request-scoped context holds `user`, `role`, `locationIds`, `unitIds`, `ability`,
  `requestId`, `ip`, `userAgent`. Services read it; never pass user IDs from the client for authorization.
- **Field filtering interceptor:** every response DTO declares field classes (see `03` §4). The interceptor removes
  fields the caller may not see, recursively, before serialization. Unit tests must prove removal for each role.
- **Audit interceptor + explicit audit calls:** controllers annotated `@Audited('entity', 'action')` capture before/after;
  services call `audit.record()` for multi-entity operations.
- **Idempotency:** `POST` endpoints that complete sales, record payments, receive goods, send POs or approve runs
  accept an `Idempotency-Key` header; repeated keys within 24 h return the first result.
- **Optimistic concurrency:** editable aggregate roots carry `version Int`; updates must send the version; mismatch → 409.
- **Pagination:** `?page=1&pageSize=25` (max 200), response `{ items, page, pageSize, total }`.
- **Soft state, hard history:** business records are never hard-deleted. Use `isActive`, `status` or `cancelledAt`.
- **Files:** upload via presigned PUT URL (max 10 MB, images and PDFs only); images resized to max 1600 px;
  downloads via short-lived signed URLs checked against the parent record's permissions.
- **Number formatting:** server returns raw decimal strings; the web formats.
- **Internationalisation:** English only; keep strings in one place per feature to allow later translation.
