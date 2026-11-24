# 10. Delivery plan

Work strictly in phase order. Each phase ends when its acceptance criteria in `09-testing-acceptance.md` pass, CI is green,
and `PROGRESS.md` is updated. Phases 1–3 together form a usable store system that can be piloted at one store.

Rough effort for one full-time developer: ~7–9 months total (Phase 0: 2 wks, 1: 4–5, 2: 4–5, 3: 3–4, 4: 3–4, 5: 5–6,
6: 4–5, 7: 3–4).

**Definition of done (every task):** code + tests (unit for calc, integration for endpoints incl. forbidden roles and field
filtering) + audit where required + UI screen (mobile and desktop checked) + docs/PROGRESS updated + no lint/type errors.

## Phase 0 — Setup

- [ ] pnpm monorepo: `apps/api` (NestJS), `apps/web` (Vite React), `packages/shared`; strict TS; ESLint/Prettier; path aliases.
- [ ] `docker-compose.yml`: postgres, redis, minio (bucket auto-create), mailpit.
- [ ] `.env.example` complete; config module with validation (Zod) failing fast on missing env.
- [ ] NestJS bootstrap: pino logging with request IDs, Helmet, CSRF, global Zod pipe, error filter (error shape `06` §1), health endpoint.
- [ ] Worker entrypoint with BullMQ connection and a sample processor; Bull board protected (ADMIN) or Jobs screen stub.
- [ ] Web shell: router, auth pages placeholders, layout (sidebar/bottom tabs), theme, shadcn/ui setup, API client with CSRF.
- [ ] Shared packages: money/decimal helpers, date helpers (Africa/Lagos), enums, permission constants.
- [ ] Test setup: Vitest (unit), Testcontainers (integration), Playwright (e2e) with one passing smoke test each.
- [ ] GitHub Actions CI: install, lint, typecheck, unit, integration, build; Prisma validate.
- [ ] Dockerfiles (api/worker image with Chromium + qpdf; web nginx image), `docker-compose.prod.yml`, nginx config.
- [ ] Deployment runbook draft in `docs/PROGRESS.md` (VM setup, TLS, env, migrations, backups).
- [ ] Remind GDAS (record in PROGRESS "Needs GDAS input"): SMS sender ID registration, email domain DNS, company details, logo.

## Phase 1 — Foundation

- [X] Prisma schema for sections 1–4 and 13 of `04-data-model.md` (+ settings/sequences, files, approvals); migrations; audit_log grants (done as append-only triggers, stronger than a grant).
- [X] Base seed: units, locations (incl. hidden `LOC-PIG-RECV`), settings defaults (`12-open-items.md`), number sequences,
  expense categories (deferred to Phase 5: the table does not exist yet), templates, first ADMIN from env.
- [X] Auth: login, sessions (Redis), 2FA TOTP + recovery codes, PIN set/switch/unlock, lockout, password reset, login history,
  new-device notice, idle/absolute timeouts per role.
- [X] Users: CRUD, roles, location scopes, advisor flag, discount limit, deactivate/reactivate, last-admin guard; delegation.
- [X] CASL abilities + scope filters + field-filter interceptor + field-class annotations; snapshot test harness for roles.
- [X] Audit service + interceptor (services call the audit service explicitly; no generic interceptor); audit log screen (ADMIN) with filters and export.
- [X] Settings service (effective dated) + settings screens; number sequences. *(Edit-user, categories, message-template editor and sign-in history screens added 2026-11-23.)*
- [X] Approvals framework (`ApprovalRequest`, inbox, PIN on-the-spot approval, remote approval, self-approval rules).
- [X] Files: presign upload, signed download, image resize.
- [X] Catalogue: categories, products, packs, prices (history, future-dated), produce daily price, reorder settings,
  product ingredients (table only; KB comes in Phase 4).
- [X] Inventory core: StockBalance/BatchBalance/StockMovement services with locking, WAC (§4), FEFO (§5), reversals.
- [X] Transfers (full lifecycle), stock counts, adjustments/write-offs, batch block/unblock, stock views, product stock card.
- [X] Imports framework + templates: categories, products, packs, prices, reorder, opening-stock.
- [X] Integrity check job; dashboards placeholder per role.
- [ ] Acceptance Phase 1. Built and tested (see PROGRESS.md); waiting for GDAS to try it and for CI to run.

## Phase 2 — Stores

- [ ] Customers: CRUD, phone normalisation, consent/opt-out, duplicates, merge (ADMIN), credit status/limits (ADMIN). _(API and tests done 2026-11-21; screens built 2026-11-22; not ticked until GDAS accepts Phase 2.)_
- [ ] Receivables core: invoices, payments, allocations, aging, statements (used later by supply/farms/piggery). _(API and tests done 2026-11-21; invoice send and statement email done, screens built 2026-11-22; PDF buttons for invoices and statements built 2026-11-23.)_
- [ ] Shifts: open/close, expected cash, variance approval, day close + lock. _(Backend and screens done 2026-11-22.)_
- [ ] POS UI (tablet first): search/scan (ZXing + keyboard wedge), favourites, produce weight dialog, cart, holds, discounts +
  approvals, customer chip, payments modal (split, credit rules, exceptions), completion (idempotent), receipt screen. _(Built 2026-11-22 and 2026-11-23, including camera scan (ZXing), quick-pick favourites and the produce weight keypad; the camera has only been tried against a fake reader.)_
- [ ] Receipts: HTML print 58/80 mm; PDF via worker; email receipt; reprint with reason. _(Print, reprint and PDF done 2026-11-21; emailing the receipt done 2026-11-22; screens built 2026-11-22.)_
- [ ] Returns/refunds with approvals and restock/no-restock. _(API and screens done 2026-11-22.)_
- [ ] PDF service (Playwright) + templates: receipt, payment receipt, invoice, statement. _(Done and tested end to end through the worker 2026-11-21, except the Docker image, which has never been built.)_
- [ ] Notifications foundation: templates (seed defaults), OutboundMessage, email provider (SES/Mailpit), SMS provider
  (Termii/log), in-app bell, preferences; thank-you SMS with dedupe and quiet hours. _(Backend done and tested 2026-11-22; the bell and preference screens built 2026-11-22; SES and Termii are untested against the real services.)_
- [ ] Credit jobs: overdue scan, auto-pause, reminder drafts + ADMIN approval + send. _(Backend done and tested 2026-11-22: the daily scan, auto-pause, drafted reminders, and the Admin approving them; review screen built 2026-11-22.)_
- [ ] Store dashboard v1; sales reports (§3 catalogue `sales.*`, `receivables.*`). _(Backend done and tested 2026-11-22: dashboards for every role and nine reports with Excel export; screens built 2026-11-22; no PDF output or produce-source report.)_
- [ ] Acceptance Phase 2. **Pilot candidate after Phase 3.**

## Phase 3 — Purchasing and alerts

- [X] Vendors, vendor products (prices, lead time, MOQ, preferred), vendor statement; imports `vendors`, `vendor-products`. _(Done and tested, screens included, 2026-11-23.)_
- [X] Reorder list with suggestions (§6) and draft POs grouped by vendor. _(Done and tested, screens included, 2026-11-23.)_
- [X] PO lifecycle with threshold rules, split check, revisions, cancel; Send screen (preview, edit, confirm); PO PDF;
  email + SMS sending; message tracking; resend. _(Done and tested, screens included, 2026-11-23.)_
- [X] GRN _(done and tested, screens included, 2026-11-23)_: receive with batches/expiry/condition/photos, partial, close short, cost confirmation (`CostAdjustment`), receive
  without PO (ADMIN/OPS); GRN PDF (no prices for staff copy).
- [X] Vendor returns + credit notes; vendor invoices with three-way match; vendor payments; payables aging. _(Done and tested, screens included, 2026-11-23. The overdue marker runs in the daily vendor-payments job.)_
- [X] Alerts: low stock (event + daily scan), expiry 90/30/expired, PO late, approved-unsent, vendor due; AlertState dedupe. _(Done and tested 2026-11-23. Alerts reach people through the bell and email and link to the stock card, order, invoice or payables screen; there is no separate list of open alerts, and the alert's "Create draft PO" and "Write off" shortcuts are not built: the reorder list and the stock screens do those jobs.)_
- [X] Message log screen, SMS balance check, webhooks (SES bounces, SMS DLR if available), retry/failure handling. _(Done and tested 2026-11-23; retry and failure handling was Phase 2. The webhooks have only run against fakes.)_
- [X] Jobs screen (ADMIN): status, run-now. _(Done and tested 2026-11-23.)_
- [ ] Acceptance Phase 3. → Pilot at one store (Phase 7 activities for that store can run in parallel with Phase 4).

## Phase 4 — Advisory

- [X] KB models, CRUD screens, protocol editor with live dose preview, revisions, review dates, flags. _(Tables, database rules, calculations, API and screens done 2026-11-23.)_
- [X] KB imports (all `kb-*` templates) with validation; demo seed (dev/staging only).
- [X] Consultation stepper UI (store) and API: match problems (§11.1), confirm, options (§11.4) with dose (§11.2–11.3),
  substitutes, other-location stock, warnings (§11.5) with acknowledgements.
- [X] Prescriptions: restricted confirmation (ADMIN), issue, PDF, email, add to cart, purchased vs prescribed. _(API and screens done 2026-11-23.)_
- [X] Follow-ups: due lists, outcome recording, repeat-problem flag; outcome stats per protocol. _(API and screens done 2026-11-23.)_
- [ ] Farm-mode interface (used in Phase 5).
- [X] Advisory reports and dashboard cards. _(API and screens done 2026-11-23.)_
- [X] Acceptance Phase 4. _(Built and covered by tests 2026-11-23, mapped in `docs/PROGRESS.md`; GDAS's own acceptance is still to do.)_

## Phase 5 — Farms and supply

- [ ] Farms, plots (import), crop cycles, soil records + applications, seed lot attributes on batches, nursery, transplanting.
- [ ] Treatments (planned/done, FARM_USE, warnings, farm-mode Advisory), equipment + logs + service reminders.
- [ ] Harvest + allocations (store via HARVEST_TO_STORE transfer at production cost §16, supply sourcing, direct sale, waste).
- [ ] Farm sales (manager records; ADMIN/OPS price; invoice for credit buyers).
- [ ] Requisitions (farm) end-to-end; farm stock views; attendance entry for weekly staff (farm managers).
- [ ] Expense reports (all roles) + confirm/query/approve flow (Phase 6 finance views reuse it).
- [ ] Tasks and calendar; daily farm digest.
- [ ] Traceability view; farm reports; farm dashboard.
- [ ] Supply: sources, orders, sourcing, prices (ADMIN/OPS), trips + cost allocation, waste, delivery acceptance (signature),
  own-store receipt (SUPPLY_TO_STORE transfer at cost), holding location, invoice + send, source payments, weekly tracker,
  supply reports, supply dashboard.
- [ ] Issue to Piggery (+ PO deliver-to-piggery path) and automatic piggery expenses.
- [ ] Acceptance Phase 5.

## Phase 6 — Admin finance, payroll, dashboards

- [ ] Finance: revenue rollup, expenses screens (incl. recurring, duplicate guard), unit P&L, consolidated P&L with
  reconciliation, cash position, month close, month-end pack (PDF + XLSX).
- [ ] Basic piggery: pig sales (+ invoices), headcount, piggery summary.
- [ ] Payroll: employees (import), components, attendance confirm, tax rule sets (seed values + ADMIN editor), runs (monthly,
  weekly), adjustments, advances, approval (ADMIN), OPS own-line highlight, bank schedule export, payments, balance
  carry-forward, payslip PDFs (qpdf), payslip send/resend, remittance summary, payroll reports, automatic payroll expenses.
- [ ] Dashboards for all roles with summary tables and preferences (`DashboardPreference`); report catalogue complete with
  exports.
- [ ] Saturday weekly summary job (window rule §15) + end-of-day summary + month-end pack schedule.
- [ ] Acceptance Phase 6.

## Phase 7 — Go-live

- [ ] Staging with production-like config; GDAS user acceptance testing by role (script = Playwright journeys in plain English).
- [ ] Production infra, TLS, backups (managed + nightly off-site dump), restore test, monitoring, alerting.
- [ ] Data imports (catalogue, vendors, customers, opening stock per location, opening receivables/payables, employees,
  components, KB content), each signed off by GDAS.
- [ ] Tax rule set sign-off; SES/SMS live checks; templates reviewed (company details, logo, wording).
- [ ] One-page user guide per role in `docs/user-guides/`; training sessions.
- [ ] Pilot: one store 2–4 weeks with parallel spreadsheet; then second store; then farms and supply; then payroll
  (run one month in parallel with the old method before relying on it).
- [ ] Hypercare: daily error review for 2 weeks; close issues.
