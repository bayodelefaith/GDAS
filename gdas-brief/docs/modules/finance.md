# Module: Finance (revenue, expenses, P&L, receivables, payables) and basic piggery

ADMIN full; OPS_MANAGER partial (see `03` §2 and §4). Rules: `05-business-rules.md` §16, §17, §19.

## 1. Revenue rollup (replaces the Revenue tracker sheet)

- Units: Cathedral store, Oda store, Supply, Akure farm, Ibadan farm, Piggery. Rows by week (Mon–Sun) within month;
  columns by unit; week totals and source totals — the sheet's layout, computed.
- Revenue per §17 (external only; internal transfers excluded). Also show "cash collected" per unit and period (payments
  received, by date) next to revenue, so revenue and cash are never confused.
- Filters: period (week/month/custom), unit. Drill-down to documents (ADMIN/OPS).
- OPS sees unit totals and unit P&L summary; not the consolidated P&L, cash position or month-end pack.

## 2. Expenses

Flow:
```
Manager/officer/attendant submits report (no amount) → SUBMITTED
ADMIN/OPS: confirm amount, category, links → CONFIRMED (or QUERIED with note → submitter edits → SUBMITTED)
Approval: ≤ finance.expenseApprovalThreshold → OPS or ADMIN; > threshold → ADMIN → APPROVED (or REJECTED)
ADMIN/OPS-entered expenses with amount skip CONFIRMED (go straight to approval; ADMIN's own ≤ any amount auto-approved)
```
- Categories: seed list in data model §11, editable by ADMIN.
- Links: unit (required), location, farm, crop cycle, plot, vendor, equipment.
- Automatic expenses (APPROVED on creation): piggery issues, payroll cost per unit per run (on approval), recurring rules
  (generated on the scheduled day), purchase price variance (from GRN cost confirmation), bad debt (invoice write-off).
- Duplicate guard: same unit + amount + date + vendor within 7 days → warning before saving.

## 3. Unit P&L and consolidated P&L

- Unit P&L (ADMIN/OPS): revenue, cost of sales, gross profit, expenses by category, payroll cost, internal transfers out at
  cost, operating result; period comparison (previous period, same period last year when available).
- Consolidated P&L (ADMIN): Σ units with internal lines cancelling (§17); reconciliation check shown at the bottom
  ("Consolidated equals external revenue minus external costs: ✓").
- Export to Excel and PDF.

## 4. Receivables and payables

- Receivables: all customer invoices (store credit, supply, farm sales, piggery sales) with aging; by customer and by unit.
- Payables: vendor invoices and source sourcings unpaid; aging; due this week.
- Cash position (ADMIN): cash in (customer payments, cash sales) vs cash out (vendor payments, source payments, payroll
  payments, paid expenses where marked paid) per period. Version 1 tracks recorded payments only (no bank reconciliation).

## 5. Month-end pack (ADMIN)

Generated on the last calendar day at 20:00 WAT (and on demand): revenue by unit, consolidated and unit P&L, receivables and
payables aging, payroll cost and remittance summary (PAYE, pension, NSITF, NHF), stock valuation by location, top products,
waste summary. PDF + Excel, emailed to ADMIN.

## 6. Closing a month (light)

ADMIN can mark a month "closed": documents dated in a closed month cannot be created or edited except by ADMIN with reason
(`CLOSED_DAY_EDIT` style approval). Store day-close locks still apply independently.

## 7. Basic piggery (version 1)

Admin-only (OPS partial: enter and view piggery sales/expenses, see unit totals). No animal tracking.
- **Pig sales**: date, buyer (customer or name), number of pigs, optional total weight, amount, payment status. Credit sales
  create an invoice (source PIGGERY_SALE) subject to customer credit rules; payments via receivables.
- **Expenses**: feed and drugs arrive automatically from Issue to Piggery and PO deliveries to the piggery; other expenses
  (casual labour not on payroll, utilities, transport, maintenance) entered as normal expenses in unit PIGGERY.
- **Payroll**: employees with unit PIGGERY → payroll cost allocated automatically.
- **Headcount**: optional month-end number with note.
- Reports: piggery revenue, expenses by category, result; feed and drug cost by month and item (from issues).

## 8. Version 2 upgrade path for piggery (do not build)

- Add stock location for the piggery; Issue to Piggery becomes a transfer; usage recorded through feeding/treatment entries.
- Add pens, batches, animals, breeding, weights, FCR, health/withdrawal tracking, biosecurity, piggery manager role.
- Existing `PigSale`, piggery expenses and issues remain as history; new sales link to batches.
