# 03. Security, roles and permissions

## 1. Access model

Every user has:
- **role** (one of `ADMIN`, `OPS_MANAGER`, `SALES_MANAGER`, `STORE_ATTENDANT`, `SUPPLY_OFFICER`, `FARM_MANAGER`)
- **scope**: `ADMIN` and `OPS_MANAGER` see all units and locations. `STORE_ATTENDANT` is limited to assigned store
  location(s). `FARM_MANAGER` is limited to their farm's unit and location. `SUPPLY_OFFICER` is limited to the
  `SUPPLY` unit and `LOC-SUP-HOLD`. `SALES_MANAGER` (D42) is limited to the store locations assigned (Cathedral and Oda).
- **flags**: `isAdvisor` (default true for ADMIN and STORE_ATTENDANT, true for OPS_MANAGER), `discountLimitPct`
  (attendants; default from setting `sales.attendantDiscountLimitPct`).

Abilities are built per request with CASL from role + scope + flags + active delegations. All checks are server-side.

## 2. Permission matrix (actions)

Legend: ✔ allowed · S = within own scope · ✖ not allowed · A = approve · Q = quantities/activities only (no money).

| Area / action | ADMIN | OPS_MANAGER | STORE_ATTENDANT | SUPPLY_OFFICER | FARM_MANAGER |
|---|---|---|---|---|---|
| **Users, roles, delegation, settings, tax rule sets, templates, number sequences** | ✔ | ✖ | ✖ | ✖ | ✖ |
| View audit log | ✔ | ✖ | ✖ | ✖ | ✖ |
| **Catalogue**: create/edit products, packs, categories | ✔ | ✔ | ✖ (view) | ✖ (view produce) | ✖ (view) |
| Change selling prices | ✔ | ✔ | ✖ | ✖ | ✖ |
| Update produce price per kg (daily) | ✔ | ✔ | ✖ | ✖ | ✖ |
| Reorder settings (min level, reorder qty) | ✔ | ✔ | ✖ | ✖ | ✖ |
| **Inventory** view stock on hand | ✔ | ✔ | S, Q | S (holding), Q | S, Q |
| Receive goods (GRN) | ✔ | ✔ | S (no cost) | ✖ | S (no cost) |
| Create transfer | ✔ | ✔ | S | ✖ | S |
| Dispatch / receive transfer | ✔ | ✔ | S | ✖ | S |
| Requisition: create | ✔ | ✔ | ✖ | ✖ | S |
| Requisition / transfer: approve | A | A | ✖ | ✖ | ✖ |
| Issue to Piggery: record | ✔ | ✔ | S | ✖ | ✖ |
| Issue to Piggery: approve | A | A | ✖ | ✖ | ✖ |
| Stock count: create, enter counts | ✔ | ✔ | S | ✖ | S |
| Adjustment / write-off / count variance: propose | ✔ | ✔ | S | ✖ | S |
| Adjustment / write-off / count variance: approve | A | A | ✖ | ✖ | ✖ |
| Block/unblock batch (recall) | ✔ | ✔ | ✖ | ✖ | ✖ |
| Stock valuation, cost, WAC | ✔ | ✔ | ✖ | ✖ | ✖ |
| **Sales / POS**: make sale, hold, receipts, reprint | ✔ | ✔ | S | ✖ | ✖ |
| Discount within own limit | ✔ | ✔ | S | ✖ | ✖ |
| Approve discount above attendant limit | A | A | ✖ | ✖ | ✖ |
| Void before completion | ✔ | ✔ | S | ✖ | ✖ |
| Return / refund ≤ refund threshold | ✔ | ✔ | S | ✖ | ✖ |
| Approve refund > threshold | A | A | ✖ | ✖ | ✖ |
| Open/close shift, day close | ✔ | ✔ | S | ✖ | ✖ |
| Approve cash variance / edit closed day | A (edit closed day: ADMIN only) | A (variance only) | ✖ | ✖ | ✖ |
| Sales cost, profit, margin | ✔ | ✔ | ✖ | ✖ | ✖ |
| **Customers**: create, edit basic details | ✔ | ✔ | ✔ | ✔ (buyers: name/contacts only) | ✖ |
| Credit approval, credit limits, pause/reinstate, write-off | ✔ | ✖ (view, flag for review) | ✖ | ✖ | ✖ |
| Credit exception (one-off over limit) | A | ✖ | ✖ | ✖ | ✖ |
| Record customer payment | ✔ | ✔ | S (at own store) | ✖ | ✖ |
| Customer statements, aging | ✔ | ✔ | S (view balance only) | ✖ | ✖ |
| Approve customer payment reminders for sending | A | ✖ | ✖ | ✖ | ✖ |
| **Advisory**: consultations, prescriptions, follow-ups (requires isAdvisor) | ✔ | ✔ | S | ✖ | ✔ (farm-side, own farm crop cycles; no customer prescriptions) |
| Knowledge base: edit, import, review | ✔ | ✔ | ✖ (flag a protocol) | ✖ | ✖ (flag) |
| Confirm restricted product on a prescription / sale | A | ✖ | ✖ | ✖ | ✖ |
| **Vendors**: view contacts and products | ✔ | ✔ | ✖ | ✖ | ✖ |
| Vendors: create/edit, prices, terms, bank details | ✔ | ✔ | ✖ | ✖ | ✖ |
| **Purchase orders**: draft (items and quantities) | ✔ | ✔ | S (no prices) | ✖ | ✖ (use requisitions) |
| PO: prices, approve, Send, amend, cancel, total ≤ PO threshold | ✔ | ✔ | ✖ | ✖ | ✖ |
| PO: approve, Send, amend, cancel, total > PO threshold | ✔ | ✖ | ✖ | ✖ | ✖ |
| Vendor invoices, vendor payments, vendor returns (credit notes) | ✔ | ✔ (routine payments; no write-offs) | ✖ | ✖ | ✖ |
| **Supply**: orders, sourcing, weighing, trips, waste, acceptance | ✔ | ✔ | ✖ | S, Q | ✖ |
| Supply money: purchase prices, delivery cost, supply prices, invoices, profit, source payments | ✔ | ✔ | ✖ | ✖ | ✖ |
| Send supply invoice | ✔ | ✔ | ✖ | ✖ | ✖ |
| **Farms**: plots, crop cycles, soil, nursery, planting, treatments, harvest, equipment, tasks | ✔ | ✔ | ✖ | ✖ | S, Q |
| Farm sale: record event (quantity, buyer, destination, agent) | ✔ | ✔ | ✖ | ✖ | S |
| Farm sale: price, agent fee, logistics, payment status | ✔ | ✔ | ✖ | ✖ | ✖ |
| **Expenses**: submit expense report (description, category, receipt photo; no amount) | ✔ | ✔ | S | S | S |
| Expenses: enter/confirm amounts, categorise, query | ✔ | ✔ | ✖ | ✖ | ✖ |
| Expenses: approve ≤ expense threshold | A | A | ✖ | ✖ | ✖ |
| Expenses: approve > expense threshold | A | ✖ | ✖ | ✖ | ✖ |
| **Finance**: revenue by unit and period (totals) | ✔ | ✔ | ✖ | ✖ | ✖ |
| Unit P&L summary | ✔ | ✔ | ✖ | ✖ | ✖ |
| Consolidated company P&L, month-end pack | ✔ | ✖ | ✖ | ✖ | ✖ |
| Receivables and payables: balances, aging | ✔ | ✔ | ✖ | ✖ | ✖ |
| Write-offs (customer or vendor balances) | ✔ | ✖ | ✖ | ✖ | ✖ |
| **Piggery basic**: pig sales, piggery expenses, headcount | ✔ | ✔ (enter and view; unit totals only) | ✖ | ✖ | ✖ |
| **Payroll**: employees, components, attendance, runs (prepare), advances, payslips | ✔ | ✔ | ✖ | ✖ | ✖ (enter attendance for weekly staff of own farm: ✔ S) |
| Payroll run: final approval | A | ✖ | ✖ | ✖ | ✖ |
| Payroll bank schedule export, mark paid | ✔ | ✔ (after Admin approval) | ✖ | ✖ | ✖ |
| **Reports / exports** | All | Operational + money reports allowed above | S, operational | S, operational Q | S, operational Q |
| **Dashboards** | Admin | Operations | Store | Supply | Farm |

### 2a. Sales Manager (D42)

The Sales Manager is not a column in the matrix above; their access, all within their own stores (S):

| Area | Sales Manager |
|---|---|
| Sales / POS, discounts, voids, returns, shifts | ✔ S, like the Operations Manager. Approves discounts above the attendant limit, refunds above the threshold, cash variances, and closes a cashier's shift. Editing a closed day stays ADMIN only. |
| Sales cost, profit, margin; stock value | ✔ S |
| Inventory: stock, transfers between their stores, counts, adjustments, write-offs | ✔ S, and approves them (A, S). Moving stock between their own stores needs no further approval. Requests from a farm stay with the ADMIN (D31). Requisitions and Issue to Piggery: ✖. |
| Catalogue: products, packs, categories, store selling prices, reorder settings | ✔. Farm produce prices (per kg and daily) and the restricted flag stay with ADMIN and OPS_MANAGER. |
| Vendors: view, create, edit, prices | ✔ |
| Purchase orders for their stores: draft, price, approve, Send, amend, cancel, total ≤ PO threshold | ✔ S. Above the threshold: ADMIN only. Orders for the piggery: ✖. |
| Receive goods (GRN) with cost, also without an order | ✔ S (not for the piggery) |
| LPO files and payment tracking (D41); vendor invoices, payments, returns, payables | ✖ |
| Customers: create, edit, balances, record payments | ✔ (payments S). Credit approval, limits, write-offs, reminders, statements and aging: ✖ (D09). |
| Advisory: consultations, prescriptions, follow-ups; knowledge base edit and review | ✔ (restricted products still need the ADMIN, D24) |
| Reports | Sales (incl. profit, voids, cash differences) and advisory reports, for their stores |
| Supply, farms, expenses, finance, piggery, payroll, users, settings, audit log | ✖ |
| Dashboard | Sales dashboard (their stores): sales and margin, stock value and health, approvals waiting, overdue invoices at their stores |

Sign-in rules treat the Sales Manager like the Operations Manager (short idle time-out, new-device alerts to Admins, and
two-step when `TWO_FACTOR=required`).

Attendance entry by the farm manager: they may enter days/hours worked for weekly-paid employees assigned to their
farm unit, without seeing any rates or pay. Store attendants have no payroll access.

## 3. Approval rules (single source)

| Action | Approver(s) | Setting key / value |
|---|---|---|
| PO total ≤ threshold: approve and Send | OPS_MANAGER or ADMIN; SALES_MANAGER for their own stores (D42) | `purchasing.poApprovalThreshold` = **₦200,000** |
| PO total > threshold: approve and Send | ADMIN only | same |
| Several POs to the same vendor on the same business day whose combined total > threshold | Flag to ADMIN (in-app + email); does not block | same |
| Requisitions, transfers, Issue to Piggery | OPS_MANAGER or ADMIN | |
| Stock adjustments, write-offs, count variances | OPS_MANAGER or ADMIN; SALES_MANAGER at their stores | |
| Discount above attendant limit | OPS_MANAGER or ADMIN, or SALES_MANAGER at their stores (PIN on the spot or remote approval) | `sales.attendantDiscountLimitPct` |
| Refund above threshold | OPS_MANAGER or ADMIN; SALES_MANAGER at their stores | `sales.refundApprovalThreshold` |
| Transfers between stores, cash variances | OPS_MANAGER or ADMIN; SALES_MANAGER when every place involved is theirs | |
| Restricted product on prescription/sale | ADMIN | |
| Credit approval, limits, write-offs, reinstating paused customer, credit exception | ADMIN | |
| Customer payment reminders (each batch) | ADMIN | |
| Expense ≤ threshold | OPS_MANAGER or ADMIN | `finance.expenseApprovalThreshold` |
| Expense > threshold | ADMIN | same |
| Payroll run final approval | ADMIN | |
| Edit a closed day or locked payroll run (via correction) | ADMIN, with reason | |
| Staff bank detail change | Applied immediately, **flagged to ADMIN** for review | |

**Self-approval:** a user may not approve their own request (requisition, adjustment, expense, discount,
refund, PO they created) except ADMIN. OPS_MANAGER-created POs ≤ threshold may be approved and sent by the
same OPS_MANAGER (decision: Ops Manager has full PO rights within threshold). The same applies to a SALES_MANAGER's own
orders for their stores (D42). Each approval request records the place it is about (`locationId`, and `toLocationId` for
transfers), and a SALES_MANAGER sees and decides only requests whose places are all theirs.

**Delegation:** ADMIN can delegate their approvals to a named user for a date range with an optional PO limit.
Delegation expires automatically. Every approval under delegation records `onBehalfOfId`.

**Highlight rule (safeguard):** on the payroll approval screen, any change to the OPS_MANAGER's own payroll line
(compared with the previous run or the draft calculation) is highlighted for ADMIN.

## 4. Field visibility (enforced by the field-filter interceptor)

Every response field that carries sensitive data is tagged with a field class. The interceptor removes fields whose
class the caller cannot see.

| Field class | Examples | ADMIN | OPS | ATTENDANT | SUPPLY | FARM | SALES (D42) |
|---|---|---|---|---|---|---|---|
| `SELLING_PRICE_STORE` | product selling price, sale line price, receipt totals, customer balances | ✔ | ✔ | ✔ (own store) | ✖ | ✖ | ✔ |
| `COST` | unit cost, WAC, line cost, COGS, stock value, batch cost, transfer cost | ✔ | ✔ | ✖ | ✖ | ✖ | ✔ |
| `PROFIT` | gross profit, margin %, profit per unit | ✔ | ✔ | ✖ | ✖ | ✖ | ✔ |
| `VENDOR_PRICE` | vendor price list, PO prices and totals, GRN cost, vendor invoice amounts | ✔ | ✔ | ✖ | ✖ | ✖ | ✔ |
| `SUPPLY_MONEY` | purchase price/kg, delivery cost, supply price/kg, invoice totals, supply profit, source payables | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ |
| `FARM_MONEY` | farm sale prices, totals, agent fee, logistics, expense amounts, crop cycle cost/profit | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ |
| `FINANCE_UNIT` | revenue totals by unit, unit P&L summary, receivables/payables balances | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ |
| `FINANCE_CONSOLIDATED` | company P&L, month-end pack, cash position | ✔ | ✖ | ✖ | ✖ | ✖ | ✖ |
| `PAYROLL` | salaries, components, deductions, net pay, advances, payslips | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ |
| `BANK_DETAILS` | staff and vendor/source bank account numbers | ✔ | ✔ | ✖ | ✖ | ✖ | ✖ |
| `CREDIT_CONTROL` | credit limit, available credit | ✔ | ✔ (view) | ✔ (available credit and status only, at POS) | ✖ | ✖ | ✔ (available credit and status only) |

Rules:
- Attendants see the **selling price** of products (needed at POS and for cost-per-treatment in Advisory), never cost.
- Advisory shows cost per treatment using **selling price** to everyone allowed to use Advisory.
- Farm managers and the supply officer never receive any money field, including in exports, PDFs, emails and
  notifications. PDFs generated for these roles (requisition slips, delivery notes, issue slips) omit prices.
- The amount on an approval request belongs to the field class of what is being approved (an adjustment or count is `COST`, a purchase
  order `VENDOR_PRICE`, an expense `FARM_MONEY`, a discount or refund `SELLING_PRICE_STORE`) and is removed for roles that cannot see
  that class, on their own requests too. The request's summary line is repeated in notifications, so it never states a cost.
- Reports and exports apply the same filtering. Report definitions list required field classes; a report needing a
  class the user lacks is not listed for that user.
- Emails/notifications to roles other than ADMIN/OPS use role-safe templates (no money fields), enforced by
  template metadata `allowedFieldClasses`.

## 5. Authentication and session security

| Setting | Value |
|---|---|
| Login identifier | email or phone (normalised E.164 `+234…`) |
| Password policy | min 10 chars, not in a common-password list (top 10k), not equal to email/phone |
| Hashing | argon2id (memory 64 MB, iterations 3, parallelism 1) |
| 2FA | TOTP required for ADMIN and OPS_MANAGER (enrolment forced at first login); optional for others; 10 recovery codes (hashed) |
| Lockout | 5 failed attempts → locked 15 minutes; ADMIN alerted after 2 lockouts in 24 h |
| Session idle timeout | ADMIN, OPS_MANAGER: 15 min. Others: 60 min. POS screen: lock after 5 min idle, resume with PIN |
| Absolute session lifetime | 12 hours |
| PIN | 4–6 digits, argon2id hashed, used for POS quick-switch and on-the-spot approvals; 5 wrong PINs → full re-login |
| Password reset | email link, single use, 30 min expiry; ADMIN can force reset |
| New device / location login | in-app + email notice to the user; ADMIN alert for ADMIN/OPS accounts |
| Login history | every attempt stored: user, time, IP, user agent, success, reason |
| Deactivation | immediate; all sessions revoked; user record retained |
| Admin continuity | System refuses to deactivate/demote the last active ADMIN; seed creates one ADMIN; open item recommends a second |
| CSRF | SameSite=Lax cookie + `X-CSRF-Token` header (double submit) on state-changing requests |
| Rate limiting | login 10/min/IP; API 300/min/user; SMS-triggering endpoints protected by business rules |
| Headers | Helmet defaults, strict CSP for the web app, HSTS |

## 6. Audit log

`AuditLog` is append-only. The database role used by the app has `INSERT, SELECT` only on `audit_log`
(grant set in a migration). Fields: `id, at, actorId, onBehalfOfId, action, entityType, entityId, before (json),
after (json), reason, ip, userAgent, requestId`.

Must be audited (minimum): login success/failure, lockout, 2FA changes, user/role/scope/flag changes, delegation,
settings and tax rule changes, template changes, product create/edit, price changes, reorder setting changes,
all stock movements' parent documents (GRN, transfer, requisition, issue, count, adjustment, write-off),
batch block/unblock, sale complete/void/return/refund/reprint, discount approvals, shift open/close, variance approval,
customer credit changes and exceptions, payments recorded, invoice issue/send/cancel/write-off,
prescription issue and restricted-product confirmation, knowledge-base edits and imports, vendor create/edit and
price changes, PO create/edit/approve/send/amend/cancel, vendor invoices/payments/returns, supply money entries and
invoices, farm sale pricing, expense submit/confirm/approve/query, payroll run create/edit/approve/lock/pay,
employee pay and bank detail changes, advances, payslip send/resend, exports of customer lists, payroll and finance data,
file downloads of payslips.

ADMIN can search/filter by user, entity, action, date range and export to Excel (export itself is audited).

## 7. Data protection

- Personal data minimisation: roles only see personal data needed for their work.
- Consent captured for customer SMS (`consentSms`) and email (`consentEmail`) with timestamp and capturing user.
  Receipts and invoices are transactional and may go to a provided email; thank-you SMS and reminders need consent.
- Opt-out honoured system-wide (`optedOutSmsAt`, `optedOutEmailAt`); inbound "STOP" handling if the SMS provider
  supports webhooks; otherwise opt-out recorded manually.
- Exports of customer lists, payroll, finance: ADMIN only (payroll exports also OPS_MANAGER), audited.
- Retention: business records retained indefinitely by default (setting); login history 2 years; outbound message
  bodies 2 years (metadata indefinitely). Confirm with GDAS adviser (open item).
