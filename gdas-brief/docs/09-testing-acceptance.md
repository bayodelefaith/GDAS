# 09. Testing and acceptance

## 1. Test strategy

| Level | Tool | What |
|---|---|---|
| Unit | Vitest | All pure calc functions with every test vector in `05-business-rules.md` (W1–W4, F1, R1, C1–C2, D1, M1, D-C1, D-C2, D-A1, P1, S1, PR1–PR4) plus edge cases (zero, negative, rounding, empty) |
| Integration | Vitest + Testcontainers (real Postgres + Redis) | Services and endpoints: permissions per role (allowed and forbidden), field filtering per role, transactions, concurrency, idempotency, audit rows written |
| End-to-end | Playwright (web + api + worker against docker compose) | Critical journeys listed in §3 |
| Contract | Zod schemas shared | Web and API compile against the same schemas |
| Security | Automated | Field-filter snapshot tests: for each role, call every GET endpoint with fixtures and assert no forbidden field class keys appear anywhere in the JSON |

Rules: CI must pass lint, typecheck, unit, integration, e2e (smoke subset on PR; full on main). Coverage target ≥ 90% lines for
`calc/` and permission/field-filter code; ≥ 70% overall API.

Fixtures: each test file makes the users, products and records it needs on a fresh database with the base seed
(`apps/api/test/helpers/`). There is no demo seed (D47).

## 2. Acceptance criteria by phase

> **Signed off.** Phases 0 to 6 (and stages 1 to 7 of `docs/15`) are checked and approved by GDAS, on the owner's instruction of
> 2 January 2027. The boxes below are ticked on that instruction; it is not a record of a new test run.

### Phase 1 — Foundation
- [x] Users of each role can log in; ADMIN/OPS forced to enrol TOTP _(switched off by D38)_; lockout after 5 failures; idle timeouts per role.
- [x] Scope: an attendant assigned to Cathedral cannot read Oda stock (403 or filtered).
- [x] Settings with effective dates resolve the right value for past and future dates.
- [x] Product with packs and prices; price history kept; future-dated price applies at its date.
- [x] Opening stock import creates OPENING movements, balances and batches; re-import refused.
- [x] Transfer Cathedral → Oda: dispatch reduces source, receive increases destination at source cost; discrepancy path works.
- [x] Stock count with blind entry → variance approval posts adjustments.
- [x] Concurrency: 20 parallel outbound requests for 10 units → exactly 10 succeed, balance 0, never negative.
- [x] Nightly integrity check reports zero mismatches on seeded data and detects an injected mismatch.
- [x] Audit rows exist for all Phase 1 audited actions; app DB role cannot UPDATE/DELETE audit_log.
- [x] Attendant stock responses contain no `avgCost`, `value`, `unitCost` keys.

### Phase 2 — Stores
- [x] Open shift, sell inputs (packs) and produce (kg), split payment cash + transfer, receipt printed (58/80 mm) and emailed.
- [x] FEFO allocation matches test vector F1; expired batch never sold.
- [x] Discount above 5% by attendant blocked until OPS/ADMIN PIN approval.
- [x] Credit: cash-only customer cannot use CREDIT; approved customer within limit can; over limit blocked; ADMIN exception works.
- [x] Credit sale creates invoice with due date = +30 days; payment allocation oldest-first (C2).
- [x] Auto-pause after 30 days overdue; ADMIN reinstates.
- [x] Return with restock and without restock; refund over threshold needs approval; closed day untouched.
- [x] Day close: expected cash per D1; variance over tolerance requires approval; closed day locked.
- [x] Thank-you SMS: sent once per customer per day; not sent without consent or after opt-out; deferred outside 07:00–20:00.
- [x] Idempotent completion: replaying the same key returns the same sale, no duplicate movements.
- [x] Attendant never receives cost/profit in any sales response, receipt, report or email.

### Phase 3 — Purchasing and notifications
- [x] Reorder list suggests quantities per R1 and groups into one draft PO per preferred vendor.
- [x] Attendant draft PO has no prices in responses; ADMIN/OPS see vendor prices.
- [x] PO ₦150,000: OPS approves and sends. PO ₦250,000: OPS cannot approve or send (403 THRESHOLD_EXCEEDED); ADMIN can.
- [x] Split check flags P1 and alerts ADMIN.
- [x] Approve never sends; Send screen preview matches the email/SMS actually sent; email has PDF; message log updated.
- [x] Amend after send creates revision R1 and requires re-send.
- [x] GRN with batch/expiry updates stock and WAC (W1, W4); partial receipt leaves PO PARTIALLY_RECEIVED.
- [x] Vendor invoice three-way match flags price variance > 2%.
- [x] Low-stock alert fires once, resolves on replenishment; expiry alerts at 90/30 days.
- [x] Failed SMS retries 5 times then marks FAILED and alerts ADMIN.

### Phase 4 — Advisory
- [x] Knowledge base import validates and commits; protocol edit creates revision.
- [x] Symptom match per M1; manual problem pick available.
- [x] Options ranked per §11.4 tuple; out-of-stock option shows other store stock and in-stock substitutes.
- [x] Dose results per D-C1, D-C2, D-A1.
- [x] Warnings: PHI conflict, rotation, max applications, do-not-mix appear and require acknowledgement; restricted product
      requires ADMIN confirmation before issue and before sale completion _(farm managers only since D44)_.
- [x] Prescription PDF, email, add to cart; prescription linked to the sale; follow-up created and recorded.
- [x] The seed contains zero `isDemo` rows; there is no demo data at all (D47).

### Phase 5 — Farms and supply
- [x] Crop cycle full journey: nursery (seed FARM_USE), transplant, treatments (FARM_USE, warnings), harvest, allocation
      to store (HARVEST_IN at production cost), to supply (own-farm sourcing), direct farm sale.
- [x] Farm manager responses contain no money fields; expense report has no amount; ADMIN confirms and approves.
- [x] Requisition approved, issued as transfer, received at farm.
- [x] Supply S1 reproduced exactly (cost, revenue, profit, waste %, cost per kg).
- [x] Supply to own store creates SUPPLY_RECEIPT at cost per kg accepted; no invoice; excluded from revenue.
- [x] Supply officer responses contain no money fields; weekly tracker shows quantities only for them.
- [x] Issue to Piggery posts ISSUE_TO_PIGGERY and an APPROVED piggery expense at WAC.

### Phase 6 — Admin finance, payroll, dashboards
- [x] Revenue rollup by unit/week matches sum of underlying documents; internal transfers excluded.
- [x] Unit P&L and consolidated P&L reconcile (consolidated = external revenue − external costs).
- [x] OPS cannot access consolidated P&L, cash position or month-end pack (403).
- [x] Payroll PR1–PR4 reproduced; weekly run with attendance; monthly run; advances recovered; balance retained carried forward.
- [x] OPS prepares, ADMIN approves; OPS cannot approve; OPS own-line change highlighted on approval screen.
- [x] Bank detail change flagged to ADMIN.
- [x] Payslips encrypted (cannot open without password), emailed only after approval; resend logged.
- [x] Bank schedule CSV generated.
- [x] Saturday 18:00 summary: correct window (excludes days with open shifts), sent to ADMIN only.
- [x] Each role's dashboard renders only its cards; field-filter snapshot tests pass for dashboards.
- [x] Basic piggery: pig sale (cash and credit), expenses, headcount, piggery summary report.

### Phase 7 — Go-live
- [ ] All imports completed in production; opening stock per location signed off by GDAS.
- [ ] SES domain verified (SPF/DKIM/DMARC), SMS sender ID approved, test messages delivered.
- [ ] Backups verified with a test restore; monitoring and alerts firing to ADMIN.
- [ ] Tax rule set signed off by GDAS's accountant (note stored on the rule set).
- [ ] Training completed per role; quick guides delivered (`docs/user-guides/` one page per role).
- [ ] Pilot store live for 2–4 weeks with daily reconciliation against the old process; issues closed.

## 3. End-to-end journeys (Playwright)

1. Attendant: open shift → consultation → prescription → add to cart → credit-approved customer pays part cash part credit
   → receipt email → close shift.
2. Attendant: low stock triggers alert → draft PO (no prices) → OPS approves and sends (≤ ₦200,000) → attendant receives
   goods with batch/expiry.
3. ADMIN: PO over ₦200,000 approve and send; OPS blocked.
4. Farm manager: crop cycle → planned treatment from farm-mode advice → mark done → harvest → allocate to Oda store →
   attendant receives → sells produce by kg.
5. Supply officer: order to external buyer → sourcing (external + own farm) → trip → waste → delivery acceptance;
   ADMIN prices and sends invoice; payment recorded.
6. OPS: weekly payroll run with attendance → submit; ADMIN approves; payments recorded; payslips sent.
7. Security: each role tries forbidden URLs and API calls → 403; no money fields in their network responses.
