# GDAS Operations Platform: specification index

Read in this order the first time. Afterwards, read only what the current phase needs.

| # | File | What it covers |
|---|---|---|
| 1 | `01-product-overview.md` | Business context, scope, version 1 vs version 2, units, locations, glossary |
| 2 | `02-architecture.md` | Stack, repo layout, modules, infrastructure, environments, conventions |
| 3 | `03-security-roles-permissions.md` | Roles, scopes, permission matrix, field visibility, approvals, auth, audit |
| 4 | `04-data-model.md` | Every entity, field, type, constraint and relation |
| 5 | `05-business-rules.md` | Every calculation and rule with worked examples (test vectors) |
| 6 | `06-api.md` | API conventions and endpoint list |
| 7 | `07-ui-and-screens.md` | Navigation per role, screen-by-screen specs, UI rules |
| 8 | `modules/inventory.md` | Catalogue, stock ledger, batches, transfers, requisitions, counts, alerts |
| 9 | `modules/sales-pos.md` | POS, payments, receipts, customers, credit, returns, shifts, thank-you SMS |
| 10 | `modules/advisory.md` | Knowledge base, consultation flow, ranking, dose calculator, prescriptions |
| 11 | `modules/purchasing.md` | Vendors, purchase orders, receiving, vendor invoices and payments |
| 12 | `modules/supply.md` | Produce supply orders, sourcing, deliveries, waste, invoicing |
| 13 | `modules/farms.md` | Farms, plots, crop cycles, nursery, treatments, harvest, farm sales, expenses |
| 14 | `modules/finance.md` | Revenue rollup, expenses, unit P&L, receivables, payables, basic piggery |
| 15 | `modules/payroll.md` | Staff, pay frequencies, payroll runs, tax, advances, payslips |
| 16 | `modules/notifications-jobs.md` | Email, SMS, in-app, templates, scheduled jobs, delivery tracking |
| 17 | `modules/dashboards-reports.md` | Dashboard per role, report catalogue, summary tables |
| 18 | `08-data-import.md` | Excel import templates and validation |
| 19 | `09-testing-acceptance.md` | Test strategy and acceptance criteria per phase |
| 20 | `10-delivery-plan.md` | Phases, ordered task checklists, definition of done |
| 21 | `11-decisions-log.md` | Every decision made by GDAS (authoritative) |
| 22 | `12-open-items.md` | Values still to be confirmed, with defaults to use meanwhile |
| 23 | `16-go-live-checklist.md` | What still stops a launch, and who has to act |
| 24 | `17-contabo-vps-runbook.md` | The production server: settings, releases, backups, risks |
| 25 | `18-go-live-steps.md` | Going live on the VPS, step by step |
| 26 | `PROGRESS.md` | Living progress log maintained by the developer (Claude Code) |

**Precedence when documents disagree:** `11-decisions-log.md` > `03-security-roles-permissions.md` >
`05-business-rules.md` > module docs > everything else. Record any conflict you find in `PROGRESS.md`.
