# GDAS Operations Platform

Internal web application for **Green Development and Agro-Allied Services Limited (GDAS)**, Nigeria.
It runs two retail stores (Cathedral, Oda), two farms (Akure, Ibadan), a produce supply business,
a basic piggery record, purchasing, staff payroll, and a staff-assisted agro-chemical / veterinary
recommendation engine ("Advisory"). Internal staff only. No public or customer-facing access.

Full specification lives in `docs/`. Start every session by reading `docs/PROGRESS.md`,
then the docs for the phase you are working on (index: `docs/README.md`).

@docs/11-decisions-log.md

## Non-negotiable rules (never break these)

1. **Money visibility is enforced on the server.** Cost, profit, margin, stock value, vendor prices,
   purchase prices, delivery costs, payroll and finance data must be removed from API responses
   for roles not allowed to see them (see `docs/03-security-roles-permissions.md` §4). Hiding in the UI is never enough.
2. **Stock is never typed in.** Stock on hand is derived from an append-only `StockMovement` ledger.
   Movements are never updated or deleted; mistakes are fixed with reversing movements.
3. **Money is exact.** Use `Prisma.Decimal` / `decimal.js` for all money and quantities. Never JavaScript
   floating-point arithmetic for money. Money is `Decimal(18,2)` naira, unit costs `Decimal(18,4)`,
   quantities `Decimal(18,3)`. Serialize decimals as strings in JSON.
4. **Audit everything sensitive.** Every create/update/approve/send/void/export on a sensitive entity writes an
   `AuditLog` row (actor, action, entity, before, after, reason, IP, user agent). Audit rows are append-only.
5. **No WhatsApp.** Channels are email, SMS and in-app only.
6. **Nothing financial leaves the building automatically.** Purchase orders, supply invoices, bulk payslips and
   customer payment reminders require a human to press Send/approve (rules in `docs/modules/notifications-jobs.md`).
7. **Business timezone is `Africa/Lagos` (WAT).** All business dates, day-close, schedules and reports use it.
8. **Advisory content is never invented.** Do not seed real dosages, PHIs or withdrawal periods as production data.
   Demo knowledge-base rows are flagged `isDemo = true` and are never loaded by the production seed.
9. **Rules that may change are data, not code:** tax bands, rates, thresholds, approval limits, schedules,
   templates. They live in settings tables with `effectiveFrom` dates.
10. **Unknown business value?** Use the default in `docs/12-open-items.md`, mark the code with
    `// TODO(GDAS): <question>` and add the item to `docs/PROGRESS.md` under "Needs GDAS input". Do not stop work.

## Stack (details: `docs/02-architecture.md`)

- Monorepo: pnpm workspaces. Node.js Active LTS. TypeScript strict everywhere.
- `apps/api`: NestJS, Prisma, PostgreSQL, Redis, BullMQ, CASL, Zod (via shared schemas).
- `apps/api` also has a worker entrypoint (`src/main.worker.ts`) for queues and schedules.
- `apps/web`: React + Vite, React Router, TanStack Query, react-hook-form + Zod, Tailwind CSS, shadcn/ui, Recharts.
- `packages/shared`: Zod schemas, enums, permission constants, money/quantity helpers, date helpers.
- PDFs: HTML templates rendered with Playwright (Chromium) in the worker; `qpdf` encrypts payslips.
- Email: Amazon SES (behind `EmailProvider` interface). SMS: Termii (behind `SmsProvider` interface).
- Files: S3-compatible storage (behind `FileStorage` interface; MinIO in development).

## Commands (create these in Phase 0 and keep them working)

```
pnpm install
pnpm dev               # api + worker + web with hot reload (needs docker compose up for db/redis/minio/mailpit)
pnpm build
pnpm lint              # eslint, zero warnings
pnpm typecheck         # tsc --noEmit across workspaces
pnpm test              # unit tests (vitest)
pnpm test:int          # integration tests against a real Postgres (testcontainers)
pnpm test:e2e          # playwright end-to-end
pnpm db:migrate        # prisma migrate dev
pnpm db:seed           # base seed (roles, units, locations, settings, templates, admin user)
pnpm db:seed:demo      # demo data incl. demo advisory content (development only)
docker compose up -d   # postgres, redis, minio, mailpit
```

## How to work

- Work **one phase at a time** from `docs/10-delivery-plan.md`. Do not start a phase until the previous phase's
  acceptance criteria (`docs/09-testing-acceptance.md`) pass.
- Before coding a module, read its doc in `docs/modules/` plus `docs/04-data-model.md` and `docs/05-business-rules.md`.
- For any calculation (stock, weighted average cost, dose, credit, payroll, PO threshold, supply costing):
  write the unit tests first, from the worked examples in `docs/05-business-rules.md`.
- Every new endpoint: Zod validation, CASL permission check, field-level response filtering, audit where required,
  integration test for allowed and forbidden roles.
- Keep `docs/PROGRESS.md` updated at the end of every working session: what was done, what is next, open questions.
- If the spec is ambiguous, choose the simplest behaviour consistent with the decisions log, record the choice in
  `docs/PROGRESS.md` under "Assumptions made", and continue.
- Commit in small, logical commits with conventional commit messages (`feat(inventory): ...`).

## Code conventions

- NestJS module per domain: `auth`, `users`, `audit`, `settings`, `locations`, `catalogue`, `inventory`, `sales`,
  `customers`, `advisory`, `purchasing`, `supply`, `farms`, `finance`, `payroll`, `piggery`, `notifications`,
  `files`, `pdf`, `reports`, `dashboards`, `imports`, `jobs`.
- Business logic lives in services; controllers stay thin. Pure calculation functions live in
  `packages/shared/src/calc/` (or `apps/api/src/<module>/calc/`) with no I/O so they are easy to unit test.
- All multi-row writes that touch stock, money or approvals run inside a single Prisma transaction.
  Stock writes lock the affected `StockBalance` rows (`SELECT ... FOR UPDATE`).
- IDs: `cuid2` strings. Human-readable document numbers come from `NumberSequence` (see business rules §12).
- API: REST under `/api/v1`, JSON, consistent error shape (see `docs/06-api.md`).
- UI copy: plain English, sentence case, Nigerian Naira formatting `₦1,234,567.89`, dates `19 Nov 2026`.
- No secrets in code. All configuration via environment variables (`.env.example`).

## UI design (Leaf, since 30 Nov 2026)

- The UI follows the **Leaf** screen templates in `templates/` at the repository root: Inter, soft rounded surfaces, a
  forest-green top bar and icon rail, light and dark themes. Before building or changing a screen, open its template
  (`templates/<screen>.html`) and the shared styles in `templates/assets/css/gdas.css`.
- Theme tokens and component classes live in `apps/web/src/styles/gdas-leaf.css` (mapped to Tailwind in `src/index.css`).
  Use the semantic tokens (`bg-brand`, `text-ink-2`, `bg-surface`), never raw hex in components.
- The earlier **Neubrutalism** design (`design-system/gdas-operations-platform/MASTER.md`, `docs/design/ui-handoff.md`,
  `docs/design/ui-audit.md`, `docs/design/canvas-source/`) is **superseded**. Use those files only for screen content and
  behaviour (what a screen shows and does), never for styling. Do not bring back square corners, 3px borders or hard shadows.
- Use the `ui-ux-pro-max` plugin for UI decisions and reviews, with `--stack shadcn`. Treat its output as recommendations;
  the non-negotiable rules above win.
- Design rules that are also product rules, and still apply under Leaf: money fields the role can't see are removed by the
  API and shown as a lock note; Send buttons for POs, supply invoices, payslips and reminders wait for a person; money
  actions ask for confirmation first; status is always symbol + word + colour; contrast ≥ 4.5:1; touch targets ≥ 44px
  (48+ on tablet screens).
- Advisory screens show placeholders for rates, PHIs and withdrawal periods unless they come from approved KB rows.
