# PROGRESS (living log — update at the end of every session)

## Current phase

**Phases 0 to 6 are built, checked and approved by GDAS (signed off 2027-01-02 on the owner's instruction), and so are decisions D29
to D47.** Phase 7 (go-live) is next: `docs/16-go-live-checklist.md` says what is left. The sign-off does not cover the accountant's
check of the tax rules (A2) or the agronomist's review of the advisory content (A8): those are named people's own checks.

| Phase | State on 2027-01-02 |
| ----- | ------------------- |
| 0 Scaffold | Done |
| 1 Foundation (auth, users, catalogue, inventory, imports) | Built and tested. **Accepted by GDAS 2027-01-02** |
| 2 Stores (POS, customers, receivables, returns, notifications, dashboards, reports) | Built and tested, screens included. **Accepted by GDAS 2027-01-02** |
| 3 Purchasing and alerts (vendors, orders, send, receiving, invoices, payments, alerts, message log, jobs) | Built and tested, screens included; LPOs and payment tracking added (D41). **Accepted by GDAS 2027-01-02** |
| 4 Advisory (knowledge base, imports, consultation, prescriptions, follow-ups, reports, screens) | Built and tested, screens included. **Accepted by GDAS 2027-01-02**; the real knowledge base is still needed from GDAS |
| 5 Farms and supply | Built and tested, screens included; field mode (D37), approval to abandon a cycle (D39) and water pumped (D40) added. **Accepted by GDAS 2027-01-02** |
| 6 Finance, payroll, piggery, dashboards | All 8 slices done (see "Phase 6" below). **Accepted by GDAS 2027-01-02** |
| GDAS feedback (docs/15 stages 1 to 7, feedback stages A to C, D29 to D41) | Done, **accepted by GDAS 2027-01-02** (session log, 2026-12-02 to 2026-12-09) |
| 7 Go-live | Under way (`docs/16-go-live-checklist.md`) |

**Where the numbers are** (2027-01-02): shared unit 468, API unit 268 (+2 skipped), web 507; lint, format and typecheck clean.
**API integration suite:** last run in full on 2026-12-10 on the local services (`TEST_PG_ADMIN_URL`, Redis database 5): every
file passed except `files-s3`, which needs Docker (the counts were not written down). Since then only the files for changed
endpoints have been run. **CI** (`.github/workflows/ci.yml`, moved to the repository root on 2026-12-15) runs lint, format,
types, unit, the whole integration suite on Testcontainers, the build, Playwright and the Docker image builds, on `main`, on
pull requests and on `ci/**` branches; first green run on branch `ci/full-ci` (see the session log, 2026-12-15).
**Branch:** `feat/stage-7` was merged into `main` on 2026-12-10 (merge commit `067a203`, done locally without a pull request); work continues from `main`.
**Azure test site:** `main` at `454457d` (the Sales Manager role, D42) was deployed by hand on 2026-12-14 with
`deploy/azure/deploy.sh build`, `migrate` (applied `20261218000000_sales_manager` and loaded `sales@demo.gdas.test`) and `apps`
(sign-in details: `deploy.sh info`). On a flaky connection `apps`
can stop between deleting an app and creating it again, leaving it missing (it did, for `gdas-api`, and a late re-run did it to `gdas-minio`): never leave a second `apps` run going, and check `az containerapp list`
afterwards and re-run. Interrupted runs also leave `.azure/<app>.json`, `secrets.txt` and `env.txt` holding secrets; delete them.
In Git Bash `az` is not on the PATH: add `/c/Program Files/Microsoft SDKs/Azure/CLI2/wbin` first. The migrate job now gets 4 GB: with 2 GB
Node ran out of memory compiling the demo seed. The GitHub deploy on pushes to `main` is still off (`AZURE_CLIENT_ID` not set).
**Running it** (Windows, no Docker): double-click `start-gdas.bat` (stop with `stop-gdas.bat`). The app is at
http://localhost:5173 and emails land in Mailpit at http://localhost:8025. There are no demo accounts (D47): sign in as the Admin in
`.env` (`SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`; the password must be changed the first time) and add people in Settings > Users.

### Phase 6 — Finance, payroll, piggery, dashboards

Started 2026-11-24. Built in slices, calculations first (CLAUDE.md).

**Azure test site, 2026-11-30:** the owner lifted the "do not deploy to Azure" hold and asked for automatic deploys of the
**test** site on every push to `main`. The workflow is `.github/workflows/deploy-azure-test.yml` at the **repository root**
(GitHub ignores `gdas-brief/.github/`; `ci.yml` was moved to the root on 2026-12-15). It runs typecheck and unit tests, then
`deploy/azure/deploy.sh build`, `migrate`, `apps`. The deploy job stays off until the repository variable `AZURE_CLIENT_ID`
is set. **Blocked:** the Azure for Students subscription is disabled (read-only), so the deploy identity could not be
created; the test database shows `Disabled` and the apps are stopped. The one-time setup steps are in the workflow's header.

| Slice | Contents | State |
| ----- | -------- | ----- |
| 1 | Pure calculations with tests written first: `packages/shared/src/calc/payroll.ts` (progressive PAYE, pension, NHF, NHIS, NSITF, rent relief, absence, overtime, advance recovery, salary due and balance carried forward, run totals, remittances, payroll cost per unit; worked examples PR1 to PR4) and `calc/finance.ts` (unit P&L, consolidated P&L with the reconciliation check, period change, the Monday-to-Sunday revenue grid). 48 new shared tests; shared total 346 | Done |
| 2 | Tables and migration `20261205000000_phase6_finance_payroll` (18 tables: employees, salary components, attendance, tax rule sets, payroll runs, lines, adjustments, advances and repayments, payslips, payments, bank schedule exports, pig sales, headcount, closed periods, recurring expense rules, weekly summary runs, dashboard preferences); the base seed adds the tax rule set, unsigned. Applied to a fresh database by the integration harness (32 tests re-run, passing) | Done |
| 3 | Finance API under `/api/v1/finance`: revenue by week and unit with cash collected beside it; unit P&L with period comparison (Admin and Operations Manager); consolidated P&L with the reconciliation check (Admin only); cash position (Admin only); recurring expense rules and their generation (exactly once per date, audited); month close and reopen (Admin only, audited), enforced on expenses so far. Shared calcs: `recurringDueDates`. 19 integration tests (roles, figures, reconciliation, recurring, month close); shared 353 | Done |
| 4 | Payroll API under `/api/v1/payroll`: employees (bank account and payslip password encrypted, password shown once), salary components, weekly attendance with confirm, tax rule sets (Admin edits and records the accountant's sign-off), runs (create, adjust, recalculate, comment, submit, review, Admin approve or send back, cancel, payments with carry-forward, Admin lock), advances (request, approve, cash repayment, recovery on approval), bank schedule (masked preview and audited CSV), remittances by month. Migration `20261206000000_phase6_payroll_rules` (one live run per period, database guards). Shared: run numbers, period and tax band checks, schemas; shared 363. 36 integration tests (PR1 and PR2 end to end, roles, secrets, audit) | Done |
| 5 | Payslips: encrypted PDF per employee (AES-256 by qpdf, password from the employee record, never stored or sent unprotected), generate, list, Send for a whole run (a person presses it), Resend, short-lived download for printing; payroll email template (no amounts, no password). Jobs: recurring expenses 06:25, approved-but-unpaid payroll 08:30, weekly attendance reminder Thursday 12:00. Basic piggery under `/api/v1/piggery`: pig sales (credit needs an approved customer within limit and raises an invoice for the rest), month-end headcount, summary with feed and drug cost by month and item; pig sale cash counts in the cash position. 15 integration tests (real renderer and real qpdf) plus 4 qpdf unit tests | Done |
| 6 | Screens (web): **Finance** (`/finance`: revenue sheet with cash beside it, profit and loss with comparison and, for the Admin, the all-units view and its check, cash position, recurring expense rules, close a month, piggery with pig sales, headcount and feed and drug costs); **Payroll** (`/payroll`: runs with create, adjust, recalculate, send for approval, the Admin's review and approve or send back, part payments, bank schedule and CSV, payslips make and send and resend; employees with pay components, bank and payslip password; attendance with confirm; advances; tax and pension totals; tax rules with the accountant's confirmation). The "coming soon" placeholders are gone. The run detail response now includes the run's adjustments. 14 new web tests (finance 5, payroll 9); web total 234 | Done |
| 7 | Dashboards: money and payroll cards for the Admin and Operations Manager (the Admin also gets the company-wide result and its check), attention items for payroll and expenses, cards can be hidden and reordered and the choice is saved on the server (`/dashboards/preferences`). Reports: 13 finance, piggery and payroll reports added to the catalogue (the company-wide ones are the Admin's), exports audited. Summaries to the Admin by email: the Saturday 18:00 weekly summary (a date with a till still open waits for next time and is never covered twice; a Send now button), the end-of-day summary for each closed store day (every 10 minutes, once per day), and the month-end pack as PDF and Excel on the last evening of the month (and on demand). New document kinds `WEEKLY_SUMMARY` and `MONTH_END_PACK` (Admin only). Migration `20261207000000_phase6_summaries`. Summaries page at `/finance/summaries`. 9 shared tests (summary window), 15 API integration tests, 7 web tests | Done |
| 8 | Phase 6 acceptance map (below), a full local run of every suite (results below), and what GDAS must try before Phase 7. Lint now ignores `deploy/` (plain Node helper scripts for the Azure test site, which had been failing `pnpm lint`) | Done |

Assumptions made in the payroll run UI pass (25 Nov 2026):
- A draft run sits at the "Calculated" step (its hours are in and its pay is worked out). "Send payslips" stays the current step from approval until the run is locked, because payslips can go out at any time after approval.
- The design's checks "overtime spike", "rate change" and "missing bank details" are decided by the server for each line. A rate change is net pay up or down by 10% or more against the same person in the previous paid run (`payroll.reviewPayChangePct`, Q31); an overtime spike is 20 or more extra overtime hours than that run (`payroll.reviewOvertimeSpikeHours`, Q32). A new starter has nothing to compare with, so neither check applies to them.
- "Missing bank details" means no bank name or account number on file. It replaces the "new bank details" check for that person, since there is nothing to confirm.
- A draft run's totals are worked out when the run is read (the same sums stored when it is sent for approval), so the totals show before submission.
- Gross change and joined/left are against the previous paid run of the same frequency (the one the review already used).
- "PAYE · pension" is PAYE plus the employee's pension; the employer's pension and NSITF are in the "Cost to GDAS" line beneath.
- There is no "Export register" button: the API has no register export, and the bank schedule CSV already exists for approved runs.

Assumptions made in the purchase order UI pass (25 Nov 2026):
- "Last paid" is the unit price on the vendor's most recent non-cancelled invoice line for the same product and pack (by invoice date). It is flagged ▲ only when today's price is higher beyond the tolerance (`purchasing.priceVariancePct`); a fall or no history shows no flag.
- The audit trail on the order is built from the audit log (create, submit, approve, send, resend, confirm, cancel) and from rejected approvals with their note, in plain words. It is sent to managers only. Actions outside that list are never shown.
- Reject from the order screen needs a note and uses the approval's existing reject endpoint, so the Approvals page and this page do the same thing.
- The phone number shown for the vendor SMS is masked (first four digits and last four); an international +234 number is shown as the local 0 form.
- The approval limit shown in the warning is read from the setting with its effective date (`purchasing.poApprovalThreshold`), not written into the page.
- The order has no delivery line: delivery cost belongs to the vendor invoice. Unit prices keep two places.

Assumptions made in the stock page UI pass (25 Nov 2026):
- Each stock line has a level from the server (out, out soon, low, or fine), by the same rule as the dashboard alerts and the till tiles. A line with no reorder level set is "fine". The status tiles are All, OK, Low and "Out or out soon" (nothing left counts as out).
- A product with a reorder level and nothing on hand now appears in the list as "Out". Before, only products with a stock balance were listed unless the low-stock filter was on.
- The tile counts are worked out over what matches the other filters (search, location, category, expiring), whichever status is chosen.
- "Draft purchase order" from the stock page goes through the existing reorder list, so a draft is still made per vendor and place, and only for products at their reorder level; the page says how many chosen products were not.
- "Set reorder level" reads each product's current settings first and sends them back with only the ticked places changed, because the server replaces a product's reorder settings as a whole.

Assumptions made in the dashboard UI pass (25 Nov 2026, after Phase 6):
- The average sale is takings (before returns) over the number of completed sales in the period, to the kobo, rounded half up.
- The 14-day trend is money in after returns per store per business day, built from the same sales and returns as the "Money in" card
  (the integration test checks the last day against that card). It is built for attendants too, for their own store only, because
  it uses selling prices only.
- "Margin this month" is month to date whatever period is chosen, so the bar always means the same thing; the period's own gross
  profit stays in the tile beside it. Margin and stock value are built only for the Admin and Operations Manager.
- Stock alerts rank worst first (out, out soon, low, then fewest left) and show five; the count beside them is every alert.
- Dashboard cards are still worked out when asked for, not read from summary tables.

Assumptions made in slice 7:
- The weekly summary starts from the first date the system ever considered and covers every date not yet covered whose tills are all closed, so a date left out because a till was open comes back by itself once it closes.
- A summary's content is saved with it (the weekly run, the month-end pack), so its PDF and any re-send always show what was sent. Both go to every active Admin, or to the people named in `reports.weeklySummaryRecipients`. The end-of-day summary follows `reports.endOfDayRecipients` (new, default all Admins).
- The end-of-day summary is sent from a job that looks for closed store days every 10 minutes, rather than from inside the day-close transaction, so a mail problem can never block closing a day.
- The month-end pack is made on the last evening of the month at 20:00 (the job runs every evening and acts only on the last day) and again on demand. Making it again replaces the stored content and workbook.
- Summaries carry cost, profit and payroll, so their email template allows those field classes and the documents are Admin only.
- Dashboard cards are not read from summary tables: like the earlier cards they are worked out when asked for. If this gets slow with real data, the 15-minute summary refresh in the spec is the fix.
- Reports not built in this phase: the inventory, purchasing and payables reports listed in docs/modules/dashboards-reports section 3 that belong to earlier phases and were not asked for here.

Assumptions made in slice 6:
- Finance and payroll sit under `/finance` and `/payroll`, each with a tab strip. The Operations Manager does not see the Admin-only tabs (cash position, close a month); the server refuses them anyway. Expenses stay at `/finance/expenses` with their own screens from Phase 5 and are linked from the strip.
- Money on these screens is added with the shared exact-decimal helper (never floating point), and rates are typed as percentages and sent as fractions.
- Tax bands on the tax rules screen are typed one per line (the limit, then the rate in %) with the last line starting "above". A proper table editor can replace this if GDAS wants one.
- A farm manager entering their own staff's attendance is still not built; attendance is entered by the Operations Manager or Admin for now (see slice 4 notes).
- Web tests run slowly on this machine; `pnpm exec vitest run --maxWorkers=1 <files>` is the reliable way here.

Assumptions made in slice 5:
- A payslip is regenerated whenever the email worker attaches it, and the stored copy is replaced. The email never names an amount or the password; the password is told to the employee in person (docs/modules/payroll.md section 2).
- Send queues only payslips that exist and have not been sent. An employee with no email is marked `NO_EMAIL` and the payslip can be downloaded for printing. Resend works for any one payslip and is audited.
- The email worker, not the web request, renders the PDF for an email, so the web request never waits for Chromium. In tests the same code runs in the API process.
- A piggery credit sale needs a registered customer whose credit is approved and whose outstanding balance plus the credit part stays within the limit. What the buyer pays at the sale is cash in for the piggery; the rest is an invoice paid through the normal receivables screens. A pig sale cannot be voided in version 1 (the spec has no void); a mistake is a note to the Admin.
- The attendance reminder goes to every active Admin and Operations Manager once per week; the unpaid-run reminder goes to every active Admin once per run per day.
- Local qpdf: `winget install QPDF.QPDF` puts it in `C:\Program Files\qpdf 12.4.2in`; set `QPDF_PATH` in `.env`. The container image installs qpdf already (docs/02).
- `TEST_HOOK_TIMEOUT` (milliseconds) raises the integration test setup allowance on a slow machine; the default is 180000.

Assumptions made in slice 4:
- Payroll cost reaches the P&L straight from approved runs (gross plus employer pension plus NSITF, by the unit on each line), as docs/05 section 17 defines it. No `AUTO_PAYROLL` expense rows are written, because they would count the same cost twice; the unit P&L is the single place payroll cost shows.
- A run needs a tax rule set. If nobody has signed it off, the Admin must tick "approve anyway" to approve; the screens show it as unconfirmed. Only `ANNUALISE_52` is accepted for weekly staff.
- Only attendance the Operations Manager or Admin has confirmed counts. A daily or hourly employee with none gets a zero line flagged `NO_ATTENDANCE`. Farm managers entering their own staff's attendance is left for the screens slice (it needs a narrow ability, not the whole employee record).
- The Operations Manager's own line is highlighted for the Admin when the employee is linked to an Operations Manager account and the line has an adjustment, a new bank detail, no previous run, or a different net pay. A change to such a record also notifies the Admin.
- New bank details count as a change: the Admin sees them on the review screen and approval clears the flag.
- A cancelled run frees its period; the new run takes the number with `-R2`, `-R3` and so on. Overlapping periods for one frequency are refused.
- An approved run applies the advance repayments the lines scheduled. If an advance changed meanwhile, approval stops and the run goes back to be recalculated.
- Payments can be part payments. A run is PAID when every line is settled; whatever is left is carried into the next run as brought forward, and the Admin may lock a part-paid run.
- The bank schedule CSV is the generic five-column layout; the bank's own template is still an open item. The `BankScheduleExport` table is not used yet: each export is an audit row (counts and total, never account numbers).
- Payroll routes check the role in the service as well as the ability, so a mistake in one place does not open payroll to the wrong people.

Assumptions made in slice 3:
- Receivables and payables views already exist (Phase 2 and 3), so the finance module does not duplicate them; the month-end pack will pull from them.
- Revenue per unit: store sales completed less completed returns; supply invoices issued; farm sales priced; pig sales. Cost of sales: store line cost less restocked returns; supply order cost for invoiced orders; for a farm, the agent fee and transport cost of the sale (growing costs are expenses).
- Internal transfers at cost: farm harvest allocated to a store or supply (quantity times the unit cost it was allocated at), and supply orders to an own store (the order cost). The sending unit shows the cost recovered; the receiving side is totalled so the reconciliation can check the two agree.
- Cash collected per unit is paid-now less change at the till, plus customer payments taken at a store, less cash handed back on returns. Customer payments with no store are shown as unattributed. Cash out is vendor, source and payroll payments (no bank reconciliation).
- A recurring expense is written approved, with the person who created the rule as approver. A closed month is skipped (and the rule waits behind it) until the Admin reopens it and generates by hand.
- A closed month blocks creating, editing or confirming an expense dated in it. The Admin must reopen the month first (the spec's "with a reason" path is the reopen). Other documents (pig sales, payroll runs, stock documents) will use the same check as they are built; store day-close locks are unchanged.
- The scheduler for recurring generation is not wired yet; `RecurringExpensesService.generateDue()` is ready for the jobs slice.

Assumptions made in slice 2:
- A payroll run number is built from the period (`PAY-M-2026-11`, `PAY-W-2026-W47`), not from a sequence; one run per frequency and period start.
- A payroll line keeps the employee's unit at the time of the run, so moving an employee later does not rewrite old cost allocation.
- `Employee.bankDetailsChangedAt` marks a bank change for the Admin's review; the review itself uses the existing `BANK_DETAIL_REVIEW` approval type.
- The seeded tax rule set has no sign-off (`approvedNote` empty). The payroll screens must show it as unconfirmed until GDAS's accountant confirms it.
- Integration tests can run on the local Windows services by setting `TEST_PG_ADMIN_URL` (the admin database URL) and `TEST_REDIS_URL`; without them they need Docker. Use a separate Redis database for the tests (for example `redis://localhost:6379/7`): the dev worker listens on database 0 and takes the jobs the jobs tests queue. `files-s3.int.test.ts` needs Docker or `TEST_S3_ENDPOINT`.
- Full API integration run on 2026-11-24 after slice 4: 982 of 983 tests pass locally (the 15 jobs tests pass on a separate Redis database); `files-s3` needs a container runtime and was not run.

Assumptions made in slice 1:
- The consolidated P&L is the sum of the units. The reconciliation check compares it with external revenue minus external costs
  (cost of sales, expenses and payroll, less costs recovered on internal transfers) and also checks that transfers out at cost equal
  transfers in at cost across units, so a missing side shows up. Stock moved to a store but not yet sold sits in inventory, not in the result.
- Only the `ANNUALISE_52` weekly method is implemented; `CUMULATIVE_MONTH` is refused with a clear error until GDAS chooses.
- A monthly fixed employee's absence is deducted at (fixed components / 22) per day; weekly and daily or hourly staff are paid by attendance only.
- An overtime amount entered as an adjustment replaces overtime hours times the rate rather than adding to it.

### Phase 6 acceptance map (docs/09)

Each criterion, and the test that proves it. All are local and automated; GDAS has not tried any of them yet.

| Criterion | Where it is proved |
| --------- | ------------------ |
| Revenue rollup by unit and week matches the documents; internal transfers excluded | `finance.int.test.ts` ("revenue"), `shared/test/finance.test.ts` (revenue grid), `summaries.int.test.ts` ("works out the figures") |
| Unit P&L and consolidated P&L reconcile | `finance.int.test.ts` ("consolidated P&L"), `shared/test/finance.test.ts` ("consolidated P&L") |
| The Operations Manager gets 403 on the consolidated P&L, cash position and month-end pack | `finance.int.test.ts` ("who may see finance"), `summaries.int.test.ts` ("the month-end pack is the Admin's alone") |
| Payroll PR1 to PR4; weekly run with attendance; monthly run; advances recovered; balance carried forward | `shared/test/payroll.test.ts` (PR1 to PR4), `payroll.int.test.ts` (PR1 and PR2 end to end, advance recovery, part payment carried into the next run) |
| The Operations Manager prepares and the Admin approves; own-line change highlighted | `payroll.int.test.ts` ("is approved by the Admin alone", "highlights the Operations Manager's own line"), `payroll.test.tsx` (web: only the Admin sees Approve) |
| A bank detail change is flagged to the Admin | `payroll.int.test.ts` ("flags a bank detail change to the Admin") |
| Payslips are encrypted, emailed only after approval and only when Send is pressed; resend is logged | `qpdf.test.ts`, `payslips-piggery.int.test.ts` (opens only with the password, nothing emailed before Send, resend audited) |
| Bank schedule CSV | `payroll.int.test.ts` ("the bank schedule") |
| Saturday summary: correct window, Admin only | `shared/test/summaries.test.ts`, `summaries.int.test.ts` ("the Saturday weekly summary") |
| Each role's dashboard shows only its cards; money fields filtered | `summaries.int.test.ts` ("dashboards"), `dashboard-cards.test.tsx`, the field-filter tests from earlier phases |
| Basic piggery: sale (cash and credit), expenses, headcount, summary report | `payslips-piggery.int.test.ts` ("the piggery"), `summaries.int.test.ts` (`piggery.summary`) |

**Full local run, 2026-11-25** (local Postgres and Redis, real qpdf, no Docker):

| Suite | Result |
| ----- | ------ |
| Shared unit tests | 25 files, 372 tests, all pass |
| API unit tests | 23 files, 214 tests, all pass |
| API integration tests | 59 of 60 files pass: 1,013 tests passed, 5 skipped. The one failing file is `files-s3.int.test.ts`, which needs Docker (Testcontainers) and cannot run on this machine; it is not related to Phase 6 |
| Web tests | 22 files, 241 tests, all pass |
| `pnpm typecheck`, `pnpm lint` | Clean (lint had failed on `deploy/azure/make-bucket.js`; `deploy/` is now ignored) |

Not run here: Playwright end-to-end (no Phase 6 spec has been written), the S3 test, and CI (it has never run).

**What GDAS must try before Phase 7** (on the test site, once Phase 6 is deployed; it is not deployed yet and stays so until the owner says):

1. The Admin and Operations Manager each open Finance: revenue sheet, profit and loss, and (Admin only) the all-units view with its check and the cash position. The Operations Manager must not see the Admin-only tabs.
2. Enter the real employees, bank details and payslip passwords; make a monthly run and a weekly run with attendance. The Operations Manager prepares and sends for approval, the Admin approves. Check each payslip figure against the accountant's own working.
3. Send payslips to one test employee and open the PDF with the password.
4. Record a pig sale (cash and credit) and a month-end headcount.
5. Press "Send it now" on the weekly summary and "Make and send the pack" for a month; check the email, PDF and Excel.
6. Close a month and try to add an expense inside it.

**The accountant must sign off the tax rules** (PAYE bands, pension, NHF, NHIS, NSITF, rent relief) before any real payroll is run; they are seeded unsigned and approving a run with unsigned rules asks the Admin to acknowledge it.

Still open: someone at GDAS has to try each journey above, the accountant has to confirm the tax rules, and CI has to run for the first time once the repository is on GitHub.

### Phase 5 — Farms and supply

Farm records (plots, crop cycles, nursery, treatments, harvests, farm sales, tasks, equipment), expense reports, and the supply
business (sources, orders, sourcing, trips, waste, delivery, own-store receipt, invoices) (`docs/modules/farms.md`,
`docs/modules/supply.md`, `docs/05` §14, §16, §19). **Farm managers and the supply officer see quantities and activities, never
money**: every price, cost, trip cost and profit is the Admin's and the Operations Manager's.

| Slice | Contents | State |
| ----- | -------- | ----- |
| 1 | Tables and migration for farms, expenses and supply; the base seed (the two farms, the own-farm supply sources, the expense categories); the pure calculations with their unit tests written first: supply costing S1, trip-cost sharing, yield, germination, production cost per kg (§16), cycle results | **Done and tested** (19 shared unit, 18 integration). No API or screens yet |
| 2 | Farm structure API: farms, plots (and the `plots` import), crop cycles and their lifecycle, soil records and applications, nursery batches and transplanting (seed leaves farm stock as FARM_USE), seed lot attributes | **Done and tested** (19 integration, 2 shared unit). No screens yet |
| 3 | Treatments (planned and done, FARM_USE, the Advisory warnings, farm-mode advisory), equipment and logs, tasks and the calendar | **Done and tested** (28 integration, 7 shared unit). No screens yet |
| 4 | Expense reports (submit with receipts and no amount, confirm, query, approve), harvest and allocations (to store as a HARVEST_TO_STORE transfer at production cost, to supply, direct sale, waste), farm sales and their pricing | **Done and tested** (23 integration, 7 shared unit). Invoicing a farm sale waits for Phase 6. No screens yet |
| 5 | Supply: sources, orders, sourcing, prices, trips and cost allocation, waste, delivery and acceptance, own-store receipt, holding, invoice and send, source payments | **Done and tested** (32 integration in three files, 6 shared unit). Delivery-note and invoice PDFs, sending the invoice by email, and the supply digests and jobs wait for slice 6. No screens yet |
| 6 | Farm requisitions end to end, Issue to Piggery and its automatic expense, attendance entry for weekly farm workers (waits for employees, Phase 6), traceability, reports, dashboards, daily jobs and digests | **Done and tested** (30 integration, 3 shared unit), except attendance entry, which waits for employees (Phase 6). No screens yet |
| 7 | All Phase 5 screens, then acceptance (`docs/09` Phase 5) | **Built and tested** (21 screen tests, 11 acceptance journey tests). **Not seen in a browser; GDAS has not signed off acceptance** |

What already exists from earlier phases: `Unit`, `Location` (farm stores `LOC-AKR` and `LOC-IBD`, `LOC-SUP-HOLD`), the stock ledger
with `FARM_USE`, `HARVEST_IN`, `SUPPLY_RECEIPT` and `ISSUE_TO_PIGGERY` movement types, `Transfer` kinds `HARVEST_TO_STORE` and
`SUPPLY_TO_STORE`, the `Requisition` and `PiggeryIssue` tables (no services yet), seed lot attributes on `Batch`, the
`Farm`, `SupplyOrder` and `Expense` permission subjects, the `FARM_MONEY` and `SUPPLY_MONEY` field classes, `Customer.isSupplyBuyer`,
`Invoice` sources `SUPPLY` and `FARM_SALE`, and the number sequences for every Phase 5 document.

### Phase 4 — Advisory

Staff-assisted recommendations from a knowledge base that GDAS owns: **rule-based and deterministic, every recommendation
traceable to a protocol a person entered and reviewed** (`docs/modules/advisory.md`, `docs/05` §11). **No advisory content
is ever invented** (CLAUDE.md rule 8): the production database starts with an empty knowledge base, and there is
no demo content to load anywhere (D47).

| Slice | Contents | State |
| ----- | -------- | ----- |
| 1 | Knowledge base tables and migration; the pure calculations with their unit tests written first from the worked examples: symptom match M1, crop dose D-C1 and D-C2 (with area conversion), animal dose D-A1, option ranking (§11.4), safety warnings (§11.5) | **Done and tested** (48 shared unit, 21 integration). No API or screens yet |
| 2 | Knowledge base API: crops, stages, species, classes, problems and hosts, symptoms and weights, ingredients, do-not-mix, protocols with revisions, flags, review queue; who may edit (Admin and Operations Manager) | **Done and tested** (20 integration, 9 shared unit). No screens yet |
| 3 | Knowledge base imports (the eight `kb-*` templates) with validation, and the dev-only demo content | **Done and tested** (7 integration tests, 2 files of existing import tests still pass). Demo content loads with `pnpm --filter @gdas/api db:seed:demo:advisory` |
| 4 | Consultation API: start and details, `match-problems` behind a `ProblemMatcher` interface, `options` with dose, stock here and elsewhere, substitutes and warnings; farm-mode inputs | **Done and tested** (19 integration, 8 unit; 4 more database-rule tests). History-based warnings wait for slice 5 (see log). No screens yet |
| 5 | Prescriptions: acknowledgements, Admin confirmation for restricted products (before issue and before the sale completes), issue and number, PDF, email, add to cart as a held sale, purchased versus prescribed | **Done and tested** (18 integration, 5 unit; 2 more database-rule tests). The rotation and maximum-applications warnings now work. No screens yet |
| 6 | Follow-ups and outcomes, repeat-problem flag, outcome statistics per protocol, advisory reports and dashboard cards | **Done and tested** (13 integration, 2 shared unit). No screens yet |
| 7 | All Phase 4 screens (knowledge base editor with live dose preview, consultation stepper, prescriptions, follow-ups, review queue), then acceptance (`docs/09` Phase 4) | **Built and tested** (31 component tests, 5 API contract tests, 4 acceptance tests). Awaiting GDAS's own acceptance, and a browser run (see the log) |

What already exists from earlier phases: the `ActiveIngredient` and `ProductIngredient` tables (to be extended with the
mechanism-of-action fields), `Product.isRestricted`, the `Consultation` and `KnowledgeBase` permission subjects, the six
`advisory.*` settings, `Sale.prescriptionId` and `SaleLine.prescriptionLineId` (no foreign keys yet), and the approvals
framework that restricted-product confirmation will use.

### Phase 2 — Stores

Phase 2 is being built in slices (each ends with tests passing):

| Slice | Contents                                                                                                                                                                                 | State                                                                                                                                                                              |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Customers (CRUD, phone, consent/opt-out, duplicate check, merge, credit control) and receivables core (invoices, payments, allocation, aging, statements)                                | **Backend done and tested** (23 unit + 27 integration tests, lint and types clean). **No screens yet**: customer and receivables UI comes with the POS slice                       |
| 2     | Shifts, sale lifecycle and completion (FEFO, payments, credit, idempotency), discounts and approvals, day close                                                                          | **Backend done and tested** (18 unit + 45 integration tests for this slice; full API and shared regression green, see the session log). **No screens yet**                         |
| 3     | Returns and refunds, PDF service (Playwright) and templates, receipts                                                                                                                    | **Backend done and tested** (15 + 11 unit, 33 integration for this slice). **No screens yet**; receipt email waits for slice 4                                                     |
| 4     | Notifications delivery (email, SMS, in-app bell), thank-you SMS                                                                                                                          | **Backend done and tested** (15 shared + 20 API unit, 29 integration for this slice). **No screens yet.** SES and Termii written but never run against the real services           |
| 5     | Credit jobs (overdue, auto-pause, reminders), store and manager dashboards, sales and receivables reports                                                                                | **Backend done and tested** (14 shared unit, 42 integration for this slice). No schema change. **No screens yet**                                                                  |
| 6     | All the Phase 2 screens: POS (tablet first), customers, receivables, shifts and day close, returns, receipts, reminders, reports, dashboard cards, the notification bell and preferences | **Screens built and tested** (68 web component tests, 4 Playwright till tests, an API-to-screen contract test). Gaps in the log below. **Phase 2 acceptance needs GDAS to try it** |

**Phase 3 — Purchasing and alerts: started 2026-11-23, at the owner's request, while Phase 1 and 2 acceptance are still
open** (the same deliberate exception as Phase 2; if GDAS finds problems in earlier phases, fix those first).
Nothing of Phase 3 existed before this: no vendor or purchase-order tables, only a placeholder `preferredVendorId` on
products, the `purchasing.*` settings, the `PO` document sequence, the `PO` approval type, `PURCHASE_RECEIPT` and
`RETURN_TO_VENDOR` movement types, and the `AlertState` table.

| Slice | Contents | State |
| ----- | -------- | ----- |
| 1 | Vendors and vendor products (effective-dated prices, one preferred vendor per product, encrypted bank details, VENDOR_PRICE and BANK_DETAILS hidden from other roles), vendor imports | **Backend done and tested** (20 integration tests). The vendor statement arrived with slice 5. **No screens yet** |
| 2 | Reorder suggestions (R1) and draft POs grouped by vendor; PO lifecycle (submit, approve with the ₦200,000 threshold, split check, confirm, amend with revisions, cancel) | **Backend done and tested** (32 shared unit, 18 API unit, 39 integration). **No screens yet** |
| 3 | PO PDF, Send (preview, edit, confirm; email with PDF and SMS), message tracking, resend, approved-not-sent reminder | **Backend done and tested** (5 unit, 27 integration). The approved-not-sent reminder and the revised-order SMS arrived with slice 6. **No screens yet** |
| 4 | Goods received notes (batches, expiry, condition, partial, close short, over-receipt, no-PO), cost confirmation (`CostAdjustment`), vendor returns and credit notes, GRN PDF | **Backend done and tested** (40 integration). **No screens yet** |
| 5 | Vendor invoices with three-way match, vendor payments and allocation, credit-note use, write-off, payables aging and vendor statement | **Backend done and tested** (21 shared unit, 46 integration). The overdue marker now runs in the slice 6 daily job. **No screens yet** |
| 6 | Alerts (low stock event and daily scan, expiry 90/30/expired, PO late, approved-not-sent, vendor due), message log with resend, SMS balance, webhooks (SES bounces through SNS, SMS delivery reports), Jobs API with run history and run-now | **Backend done and tested** (13 unit, 108 integration). **No screens yet.** The webhooks and the SMS balance have only been run against fakes |
| 7 | All Phase 3 screens, then acceptance (`docs/09` Phase 3) | **Screens built and tested** (81 web component tests, 2 Playwright journeys on desktop and phone, an API-to-screen contract test). Every acceptance line has an automated test (see the log). **Phase 3 acceptance needs GDAS to try it** |

Phase 1 — Foundation: **built and tested; acceptance not signed off.** Every item in `docs/10` Phase 1 exists and is
covered by tests (list below). Two things stop me calling the phase accepted: GDAS has not tried it (acceptance is a
people decision), and CI has never run (see "Not yet verified").

What exists (all verified by tests on 2026-11-20 unless noted):

| Plan item                                                                       | State                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prisma schema §1–4 and 13, migrations, append-only protection                   | Done. 2 migrations. Append-only is enforced by **database triggers** on `audit_logs`, `stock_movements`, `login_events` (blocks UPDATE, DELETE and TRUNCATE for every role, including the owner), stronger than the grant the spec describes                                                                                                                                                                     |
| Base seed                                                                       | Done, idempotent: units, locations (hidden `LOC-PIG-RECV`), 55 settings, 27 number sequences, categories, 5 templates, first Admin. Expense categories wait for the Phase 5 table                                                                                                                                                                                                                                |
| Auth                                                                            | Done: login by email or phone, Redis sessions with idle (15 min Admin/Ops, 60 min others) and absolute (12 h) limits, TOTP with encrypted secret and 10 hashed recovery codes (forced for Admin/Ops), PIN set/switch/unlock with 5 strikes, lockout (5 failures, 15 min, Admin alert after 2 in 24 h), password reset by single-use token, forced password change, login history, new-device notice, rate limits |
| Users, roles, scopes, delegation                                                | Done: CRUD, role/location/flag changes (sessions revoked), deactivate/reactivate, last-admin guard (row-locked), force reset, 2FA reset, invites, delegations                                                                                                                                                                                                                                                    |
| CASL abilities, scope filters, field-filter interceptor                         | Done. Role snapshot harness; field filter driven by `FIELD_NAME_CLASSES`, snapshot-pinned; a sweep test calls 25 GET endpoints as all 5 roles and asserts no forbidden key or secret appears                                                                                                                                                                                                                     |
| Audit service and screen                                                        | Done: service writes in the caller's transaction, secrets redacted, screen with filters and Excel export (the export is audited). **No generic audit interceptor**: services call the audit service explicitly, which captures before/after properly                                                                                                                                                             |
| Settings (effective-dated) and sequences                                        | Done, with screens. Gap-free numbers under concurrency, yearly reset, rollback does not burn a number                                                                                                                                                                                                                                                                                                            |
| Approvals framework                                                             | Done: requests, inbox, remote and PIN approval, self-approval rule, delegation with PO limit, atomic claim (double click safe), cancel, expiry job. Domain modules register handlers                                                                                                                                                                                                                             |
| Files                                                                           | Done: presigned upload, magic-byte checks, image resize + thumbnail + EXIF strip, signed download, access by purpose. **S3 adapter verified against a real RustFS server**                                                                                                                                                                                                                                       |
| Catalogue                                                                       | Done: categories, products, packs, prices (history, future-dated), daily produce prices, reorder levels, ingredients (table only), POS lookup                                                                                                                                                                                                                                                                    |
| Inventory core                                                                  | Done: one posting service with row locks, WAC, FEFO, batch rules, reversals; verified under concurrency (20 requests for 10 units: exactly 10 succeed)                                                                                                                                                                                                                                                           |
| Transfers, counts, adjustments, batch block, stock views, stock card, valuation | Done, including transit-loss approval, blind counts, count-time variance, Idempotency-Key on dispatch/receive                                                                                                                                                                                                                                                                                                    |
| Imports                                                                         | Done: categories, products, packs, prices, reorder, opening stock; templates; preview; all-or-nothing commit; idempotent re-run                                                                                                                                                                                                                                                                                  |
| Integrity job, dashboards placeholder                                           | Done: nightly 02:00 (Africa/Lagos) check and approval expiry on the worker; per-role dashboard route                                                                                                                                                                                                                                                                                                             |
| Web screens                                                                     | Done (see below)                                                                                                                                                                                                                                                                                                                                                                                                 |

Web screens: sign-in (password, two-step, enrolment, recovery codes, forced change), forgot/reset password, profile
(change password, PIN), role dashboard, approvals inbox, stock list, stock card, batches, valuation, transfers (list,
new, detail with every action), counts, adjustments (with photo upload), catalogue (list, create, edit, packs, prices,
reorder, ingredients, daily produce prices), settings hub, users, delegations, business settings, locations, document
numbers, audit log, imports, background jobs. Navigation, pages and money columns depend on the role.

Not built in Phase 1 (decided or left for later): notification **delivery** (email rows are created and stay QUEUED
until the Phase 2 workers and providers exist, so password-reset and invite links are shown to the Admin and not yet
emailed), template editing screen, location switcher and notification bell in the header, edit-user screen
(role/flags/locations have API but no form), category management screen, login-history screen, requisitions and
piggery issues (Phase 3 and 5 in the plan).

Test totals: unit and component 223 (shared 53, api 129, web 41), integration 172 over 14 files against real Postgres,
Redis and S3, Playwright 15 (desktop and phone) plus 1 skipped by design. Lint, Prettier, typecheck, build and
`prisma validate` clean.

## Next steps

0. **Launch (since 2027-01-02):** merge `feat/dokploy-deploy` once its CI run has started the stack, then follow `docs/17-contabo-vps-runbook.md`
   from §2 as a rehearsal. `docs/16-go-live-checklist.md` has everything else that stops a launch.
1. **Go-live list** (`docs/16`): the phases are signed off; what is left is the server, the accounts and GDAS's real data.
   The three open decisions that most change what staff see are under "Needs GDAS input".
2. **Keep CI green.** It runs on every push to `main` and on pull requests. Before pushing, run the unit tests with `CI=true`
   (obsolete snapshots fail there). The Azure test site got the 2026-12-15 fixes on 2026-12-16; making payslips there has not
   been tried yet.
3. **Dashboard redesign** (critique of 2026-12-16): all nine steps are on `main` (re-critique 32/40, was 25). The three
   leftovers (short cards stretching, no export or own dates, no layout reset) are fixed on `feat/dashboard-followups`.
   Next: GDAS looks at it, then merge and deploy. The critiques are in `apps/web/.impeccable/critique/`.
4. **Phase 4: a first browser run** (phone and tablet widths included), the Playwright spec for the advisory journey, and GDAS entering
   or importing its real knowledge base. Then Phase 5.
5. Before any real phone or inbox is used: the SMS account and sender ID (D45), the email sending domain, and the delivery webhooks (Q10, Q11 and
   the slice 6 notes).

## Phase 0 checklist (docs/10-delivery-plan.md)

| Item                                                                                      | State                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| pnpm monorepo, strict TS, ESLint/Prettier                                                 | Done. `apps/api`, `apps/web`, `packages/shared`; zero lint warnings                                                                                                                                                                                    |
| `docker-compose.yml` (postgres, redis, minio + bucket, mailpit)                           | Postgres 17, Redis 7 and the S3 store (RustFS) run and are used by the tests; Mailpit and the bucket-init job were started once and not used since                                                                                                     |
| `.env.example` + Zod config that fails fast                                               | Done, tested (9 tests); fail-fast boot checked by hand                                                                                                                                                                                                 |
| NestJS bootstrap: pino + request IDs, Helmet, CSRF, global Zod pipe, error filter, health | Done, tested through the real HTTP pipeline (supertest)                                                                                                                                                                                                |
| Worker entrypoint, BullMQ, sample processor, Jobs stub                                    | Done. The worker now runs against real Redis in the integration tests (sample job, nightly schedules, processor)                                                                                                                                       |
| Web shell: router, auth placeholders, layout, theme, shadcn/ui, CSRF-aware API client     | Done; 16 component/unit tests                                                                                                                                                                                                                          |
| Shared: money/decimal, Africa/Lagos dates, enums, permission constants                    | Done; 27 tests incl. field-class matrix                                                                                                                                                                                                                |
| Vitest, Testcontainers, Playwright with one passing smoke test each                       | All pass locally. The integration harness uses the dev Postgres/Redis when `TEST_PG_ADMIN_URL` and `TEST_REDIS_URL` are set (this machine cannot reach Docker from Windows) and **Testcontainers otherwise, which has never run** (it is what CI uses) |
| GitHub Actions CI                                                                         | Written, **never run**                                                                                                                                                                                                                                 |
| Dockerfiles, `docker/docker-compose.prod.yml`, nginx                                      | Written, **never built**                                                                                                                                                                                                                               |
| Deployment runbook draft                                                                  | Below                                                                                                                                                                                                                                                  |
| Remind GDAS of SMS sender ID, email DNS, company details, logo                            | Recorded under "Needs GDAS input"                                                                                                                                                                                                                      |

## Not yet verified

What has still not been run anywhere:

- CI, the Testcontainers path of the integration tests and the two Docker image builds now run in GitHub Actions (2026-12-15).
  Still not run: the built images themselves (booting the api image, PDFs with its Chromium, payslips with its `qpdf`).
- **`pnpm dev` all together** (shared watch + api + worker + web). The api and worker both run `nest start --watch`
  into the same `dist/`; if the two compilers fight, switch the worker to `tsc` output plus `node --watch`.
- **Hand testing in a real browser against the real API.** The browser tests fake the API at the network layer, and
  the API tests use no browser. Nobody has yet clicked through sign-in, a transfer and an import with both running.
- **SES, SMTP and SMS**: nothing is sent yet (Phase 2).

**Disk space on the dev machine (2026-11-23):** the C: drive was down to about 0.1 GB free. When it fills, Redis cannot write its
append-only file (`MISCONF Errors writing to the AOF file`), the worker's queue calls fail and the worker exits, and
`pnpm dev` (which uses `concurrently -k`) then stops the API and the web app too. Symptom: the app suddenly does not answer
while Postgres and Redis still show as up. Fix: free space, then run `start-gdas.bat`. Freed so far: the npx download cache
and leftover throwaway test databases (`gdas_t_*`, left behind when a test run is killed). The largest remaining items are the
VS Code, pnpm and Playwright caches and the Windows installer cache.

Dev environment (changed 2026-11-21): **Docker is no longer used on this machine.** The services run natively with
`powershell -ExecutionPolicy Bypass -File scripts/local/services.ps1 setup|start|stop|status` (Postgres 18 from the
existing install, Redis 5.0.14 portable build, RustFS for S3, Mailpit; data under git-ignored `.local/`). Same ports and
credentials as `docker-compose.yml`, so `.env` is unchanged. Caveats: Postgres 18 and Redis 5 are older/newer than the
17 and 7 the spec and CI use, and MinIO's binaries are no longer published, hence RustFS. CI still uses containers.

Older note (Docker in WSL, no longer used): Docker ran inside WSL (Debian) and **stopped when no WSL session was open**.
To run the integration tests locally:
`TEST_PG_ADMIN_URL=postgresql://gdas:gdas@localhost:5433/postgres TEST_REDIS_URL=redis://localhost:6379/5 pnpm test:int`
(add `TEST_S3_ENDPOINT=http://localhost:9000` after `docker compose up -d minio` to use the running S3 store).
The tests create and drop their own databases; the dev database holds two throwaway rows in `audit_logs` and
`login_events` that cannot be deleted (append-only), so reset the dev volume to clear them.

## Session log

<!-- newest first: date, what was done, tests added, decisions/assumptions, blockers -->

### 2027-01-02 — Sign-off, SMS settings, download everything, no demo data, selling prices on the templates (branch `feat/go-live-setup`)

All asked for by the owner.

- **Sign-off.** Phases 0 to 6 and stages 1 to 7 recorded as checked and approved by GDAS (`docs/09`, `10`, `15`, `16` A1). Lines that
  later decisions changed are marked (D38, D44, D47). The accountant (A2) and the agronomist (A8) still have their own checks.
- **Selling price on the templates.** The Products template has `packName`, `packUom`, `unitsPerPack` and `sellingPrice`, and the Packs
  template `sellingPrice`. A price counts from the import and is added to the price history. A price on a product with no pack, held in
  ML, G, L or KG, gives a warning, because it would be the price of one millilitre. The Add product form already had the price; it now
  refuses a pack name without its size, which used to drop the pack and save the price as the price of one unit.
- **SMS (D45).** Settings > Text messages: company, API key, sender ID, balance, test text, off. New table `sms_accounts` (migration
  `20261220000000_sms_accounts`), API `/sms-settings`. `SMS_PROVIDER`, `TERMII_*`, `SMS_SENDER_ID` and `SMS_WEBHOOK_SECRET` are gone
  from the server settings; only `SMS_ALLOWLIST` is left. BulkSMSNigeria was written from its public description and **has not sent a
  real text yet**: the first test text on the live system is that check.
- **Key rotation repaired.** `db:reencrypt` only covered two-step codes; bank accounts and payslip passwords would have become unreadable
  after changing `FIELD_ENCRYPTION_KEY`. It now covers every encrypted column, and a test fails when a new one is missed.
- **Download everything (D46).** New table `system_exports` (migration `20261221000000_system_exports`), API `/system/exports`, made by the
  worker. `pnpm db:restore-copy` puts the copy inside it back. Assumptions: "the whole system" means all data and files, not the
  program's code; one Zip at a time; storage takes at most 5 GB for it.
- **No demo data (D47).** The demo seed and its commands are deleted. The local database was replaced by a clean one holding the 134 real
  products, 95 packs, their ingredients and the crop Tatashe; the old one is kept beside it as `gdas_demo_backup_20270102`.
- **Database ready for Dokploy:** checked on an empty database (`docs/16` B10).
- **Tests:** every unit and web test, and the integration files for what changed (imports, SMS settings, webhooks, messages, orders by
  text, backups, the Zip and restoring from it, key rotation, file storage). **Not run:** the whole integration suite, Playwright and
  the Docker builds on this branch; CI does those once it is pushed.

### 2027-01-02 — Excel imports checked end to end for products and the Advisory (branch `fix/excel-imports`)

- **Asked by the owner:** product uploads must update the database, and the Advisory must be filled by the Excel templates or the add
  forms. Both were already built; this checked them and fixed what was wrong. CSV was left alone at the owner's request.
- **Blank cells no longer wipe a product or pack.** Re-importing a product with only the required cells filled in used to clear its
  brand, barcode, NAFDAC number, notes and withdrawal days, and switch off its **restricted** mark. Blank now keeps what is saved
  (`docs/08` §3). Vendors, vendor products, reorder levels and plots still overwrite with a blank; not changed.
- **Formatted cells.** Words with mixed formatting (pasted from a label or web page) were saved as "[object Object]". They are now read as
  their words, in every import.
- **Lists refresh after an import.** The Advisory pages could show the old list for up to 30 seconds after one.
- **Sales Manager:** no longer shown the Advisory Import tab, which the server refuses them (imports are for the Admin and Operations
  Manager, see D42's assumptions). They still add and edit by hand.
- Tests: the eight real Advisory templates downloaded, filled in, uploaded and saved by the Operations Manager, then seen on each
  Advisory list; blank and formatted cells for products and packs; 2 web tests.

### 2027-01-02 — Deployment files adapted to Dokploy (branch `feat/dokploy-deploy`)

- **Why:** the VPS runs Dokploy (owner's choice), whose proxy holds ports 80 and 443, so the 2026-12-20 setup could not start there.
- **Compose:** `docker-compose.vps.yml` is now `docker-compose.dokploy.yml`. No published ports, no certbot; Dokploy connects the domain to
  `web` on port 80. `migrate` runs the migrations and the base seed on every deploy before the api starts. The addresses of the app,
  database, Redis and storage are worked out from a few settings (`docker/dokploy.env.example`), and a missing one stops the deploy.
- **nginx:** `nginx.vps.conf.template` is now `nginx.dokploy.conf.template`, baked into the web image (`NGINX_TEMPLATE` build setting), because
  Dokploy deletes the checkout on each deploy. It passes on the visitor's address from Dokploy's proxy; with the old template the audit
  log would have recorded the proxy's, and all tills would have shared one sign-in limit. It also finds replaced api containers by itself.
- **Also fixed:** the worker no longer shows as unhealthy (the image's check asks for the api's port); container logs are capped at 50 MB each.
- **Backups:** `backup-db.sh` now reads `/root/gdas-backup.env` by default, so the app does not hold the backup key.
- **Runbook 17** rewritten for Dokploy, with securing the panel first; checklist 16 updated.
- **Checked on this PC:** the compose file with Compose 5.8.1 after the same rewriting Dokploy 0.32.3 does to it; the settings against the app's
  production rules; the template in nginx 1.27.5 with two stand-in api copies (addresses, headers, both copies used, a replaced copy
  found in 9 seconds). **Not checked here (no Docker):** building and starting the real stack. CI has a new step that does it, signs in
  and makes a PDF and a locked payslip. **It has not run yet**, nor has anything been put on the server.

### 2026-12-29 — Cost no longer shown on approval requests; sessions stay ended (branch `fix/approval-cost-leak-and-session-race`)

- **Approval amounts follow the role (rule 1, D08, D12).** Each kind of request now says what kind of money its amount is
  (`AMOUNT_CLASS` in `approval-rules.ts`), and `visibleTo` removes it from every answer (list, one request, approve, reject, cancel) for
  roles that may not see that kind, on their own requests too. An unclassified kind is hidden from everyone. Besides adjustments,
  write-offs and counts this closes two more: an expense a farm manager reported, once a manager enters its amount, and a priced
  purchase order an attendant submits.
- **No cost in the wording.** The summary of an adjustment, write-off or count no longer states its value, so neither do the
  notifications made from it. Approvers read the value in the Amount box. Requests and notifications made before this keep their
  old wording; only demo data has any.
- **Sessions.** A request that finishes late can no longer bring back a session that was signed out, or unlock a locked till:
  `touch` writes only if the session is unchanged since it was read, and `save` only if it still exists.
- **Assumption:** someone lent the Admin's approvals (a delegation) sees amounts by their own role, as docs/03 §4 says, so an
  attendant or farm manager acting as a delegate decides a purchase order or expense without seeing its amount. Tell us if GDAS wants
  delegates to see it.
- Tests: 12 new integration tests (each failed before the fix) plus one that attendants still see discounts, refunds and cash
  differences; 4 new unit tests.
- **Full local run with these fixes:** all 74 integration files (1,171 tests), web 497, API unit 259 (+2 skipped); types, lint and format
  clean. Two files need settings here: `payslips-piggery` needs `qpdf` on `PATH`, `files-s3` needs
  `TEST_S3_ENDPOINT=http://localhost:9000`.

### 2026-12-29 — Backup scripts, nginx and the VPS runbook corrected

- **`backup-db.sh`:** old copies are pruned and it exits 0 only when the dump, the upload and the pruning all worked; an empty folder is
  not an error; Prisma's `?schema=public` is taken off the address for `pg_dump`; it finds the AWS CLI when run from cron.
- **`restore-test.sh`** restores into a throwaway Postgres container, so it needs only Docker and openssl and cannot touch the live
  database. Usage is now `restore-test.sh <dump file>`.
- **nginx (all three templates):** the security headers now reach the app's own pages, not only `/api`. The general template also
  allows uploads to S3 (`connect-src`), which its policy would have blocked. Assets no longer say `immutable` (still cached a year).
- **Certificates:** the web image reloads nginx once a day (`docker/reload-nginx-daily.sh`), so a renewed certificate is used.
- **Runbook 17:** the app is one folder down in the repository, so `/opt/gdas` is now a link to `gdas-brief`; AWS CLI install; the
  `BACKUP_*` settings live in `.env.production`, so the backup before a release works too; a log file the deploy user can write; how to
  run the restore test; a weekly look at the backup log, because nobody is told when a backup fails.
- **Checked on this PC:** both scripts against local Postgres and storage (pruning, empty folder, wrong passphrase, database or storage
  down, first of the month) and the restore of a real dump, with a stand-in for `docker`; the templates in nginx 1.27.5; the built app
  in Chromium behind the VPS template as Admin (21 pages, photo upload) and store attendant (7 pages, receipt frame): nothing it needs
  is blocked. **Not checked, because there is no Docker here:** building the web image, the daily reload inside it, the compose file.
- The scripts are committed as executable, so cron can run them. A new script added from Windows needs `git add --chmod=+x`.

### 2026-12-29 — Project review

- **Checks on `main` (`6ed012f`):** types, lint and format clean; unit tests shared 468, API 255 (+2 skipped), web 496 of 497. The one
  web failure (`advisory.test.tsx`, "symptoms are weighted") passes alone; it times out when this machine is short of memory. The
  integration suite was not run in full here; CI passed on this commit on 2026-12-16.
- **Fixed the same day, see above (rule 1, D08, D12):** an approval request for a stock adjustment, write-off or count carried its
  value at cost in `amount` and in the summary text. The store attendant or farm manager who raised it could read it from
  `GET /approvals` and in the "Request approved" notification.
- **Fixed the same day, see above:** `SessionService.touch` could bring back a session that was just signed out, or unlock a till that
  was just locked, when another request was in flight.
- **Fixed the same day, see above (files of 2026-12-20):** `backup-db.sh` exits 1 after pruning daily copies, so monthly copies are
  never pruned; its `DATABASE_URL` mode fails on `?schema=public`; the cron line logs to `/var/log`, which the deploy user cannot write;
  nginx is never reloaded after a certificate renewal; the nginx security headers are lost on
  the app's own pages because `location` blocks set their own `add_header` (all three templates).
- **Needs the owner:** the GitHub repository is public and shows the demo password. No keys, workbooks or staff details were found in it.

### 2026-12-20 — Go-live review and checklist

- Reviewed readiness: not ready for a full launch. Every blocker is now one row in `docs/16-go-live-checklist.md`, with an
  owner (A = GDAS has to act, B = engineering and infrastructure) and a tick box.
- Added `scripts/ops/backup-db.sh` (nightly encrypted `pg_dump` to an off-site bucket, 35 days daily and 12 months monthly) and
  `scripts/ops/restore-test.sh` (quarterly restore into a scratch database). Both only syntax-checked (`bash -n`); **neither has
  been run against a real database or bucket**.
- **Hosting decision (owner, 2026-12-20): launch on a Contabo VPS, not Azure.** Added `docker/docker-compose.vps.yml` (Postgres
  and Redis in containers, nothing but 80 and 443 published), `docker/nginx.vps.conf.template` (CSP names one `S3_PUBLIC_HOST`),
  and `docs/17-contabo-vps-runbook.md`; `backup-db.sh` can dump from the Postgres container. None of it has been run or built.
  The older "managed Postgres" runbook text in this file no longer applies. Open: object storage provider and its CORS, a second
  provider for backups, region and latency (Q21).
- Not done, and why: test-site redeploy (needs the owner's go-ahead and an enabled Azure subscription), production server,
  image boot test (no Docker on this machine), Sentry wiring, and everything under A (needs GDAS).

### 2026-12-16 — KPI dashboard of its own; the test site was not being updated

- **Why the owner could not see it:** the Azure test site still runs the build deployed by hand at 02:41 on 2026-12-16.
  The "Deploy test site (Azure)" workflow passes, but its deploy job is **skipped** because the repository variable
  `AZURE_CLIENT_ID` is not set, so the pushes of the KPI work (`0902973`) and D44 (`39aceff`) never reached it. A deploy
  has to be run by hand (`deploy/azure/deploy.sh build`, `migrate`, `apps`) until that variable is set.
- **And on a normal screen the Admin would not have found it:** the menu listed Scorecards last, below Reports, and the
  Admin's menu scrolls, so it was out of view. It is now **KPI dashboard**, second in the menu for every role (after the
  business Dashboard), also reachable at `/kpi`.
- The page opens with the month at a glance for the people the viewer sees: average score, how the scores spread
  (green, yellow, red, each with symbol and word), how many wait for a rating (and how many for you), open appeals, and
  the average by role.
- Tests: 1 web test (menu position for every role, `/kpi`, the summary figures).

### 2026-12-16 — Restricted products no longer need the Admin at the stores (D44)

- Store attendants, the Sales Manager and the Operations Manager prescribe and sell restricted products without the
  Admin's approval (owner, D44, narrowing D24). One rule in `packages/shared/src/calc/advisory.ts`
  (`confirmsRestrictedThemselves`) is used by prescriptions (no `AWAITING_CONFIRMATION` hold, no approval request) and by
  the till (`needsRestrictedApproval` is false for these cashiers). The restricted warning stays and now reads "Check the
  dose and the safety advice carefully"; the prescription step offers issue, print and send to the till straight away.
  Farm treatments with a restricted product still need the Admin (unchanged).
- Tests: shared 1 new and 1 changed; integration: 3 old tests (held for the Admin, refusal, till approval) replaced by 3
  for D44 (attendant prescribes, issues and sells; Operations Manager prescribes; attendant sells at the till); web 1
  changed.
- **Assumption made:** a prescription already waiting for the Admin when this went live stays waiting; the Admin can
  confirm it, or the advisor can save it again, which no longer holds it.

### 2026-12-16 — Staff scorecards (KPI, D43)

- Built the owner's staff KPI proposal into the app (D43, `docs/modules/kpi.md`): a monthly scorecard for everyone below the
  Admin, staff without the app included, worked out from the records (compliance 45%, performance 35%, supervisor rating
  20%). 32 KPIs across six role groups, each showing the records behind it; supervisor ratings with a required comment;
  appeals (supervisor comments, Admin decides); Admin-only targets and rules effective from a month; a trial marker; a
  nightly job (`kpi-scorecards`, 03:15). Pages: Scorecards (nav, every role), a scorecard, Targets and rules.
- Data: `kpi_scorecards`, `kpi_ratings`, `kpi_appeals` (cleared on reset), `kpi_targets` (kept); migration
  `20261219000000_staff_kpi`; settings `kpi.*` in the base seed. New permission subject `Scorecard` (everyone; the service
  decides whose cards).
- Tests: 23 shared (scoring, worked examples from the proposal, months), 7 integration (who works out, sees, rates,
  appeals and decides; rules and targets Admin only; audit rows), 5 web. Ability snapshots updated (Scorecard row only).
  Numbers: shared 467, API unit 255 (+2 skipped), web 496; lint and typecheck clean.
- **Assumptions made:**
  - Working hours for approval speed: Monday to Saturday, 08:00 to 17:00 WAT (`kpi.workingHours`).
  - Trial: January to March 2027 (`kpi.trial`); first scored month January 2027 (`kpi.firstMonth`).
  - Approval speed is the median working hours from request to decision, leaving out the person's own requests.
  - Stock count accuracy is weighted by the product's current average cost.
  - Gross margin is measured from sale lines only (returns and write-offs are not taken off).
  - Farm records count as on time within 48 hours of the end of the day of the activity; a record made without signal
    is judged by when it was recorded on the phone.
  - Farm attendance counts as sent in if recorded before the month's payroll run was created.
  - Supply invoicing within 5 working days is credited to the supply officer, though the Admin or Ops raises the invoice.
  - A month in progress is compared with the whole month's sales target.
  - Payroll on time counts monthly runs only.
  - The Admin may decide an appeal before the supervisor has commented.
- **Needs GDAS input:** the sales targets for each store and attendant (to be set by the Admin, per the proposal), group
  sales and margin targets, expected yield per crop, and working hours. Until a target is set, its KPI is left out.

### 2026-12-16 — Prescriptions finish in one place; the Admin's own requests need no approval

- **Prescription step** (consultation step 5): the products picked on the options step are kept for the consultation
  (session storage), so the steps bar or a reload no longer leaves step 5 empty. Every "cannot go on" message has a button to
  the step that fixes it (farm visit, no customer, nothing picked); before, these were dead ends. The step now finishes in
  one press: **Issue and send to the till** (save, issue, make the cart, open the till), **Issue and print** (save, issue,
  open the prescription with its PDF started) or **Save as a draft**. Only a non-Admin with a restricted product gets
  "Send for Admin confirmation"; the Admin's own is confirmed as it is saved (D24, already so on the server). On the
  prescription, "Add to cart" reads "Send to the till".
- **The Admin's own requests are approved as they are raised** (`ApprovalsService.request`): stock adjustments and write-offs,
  count differences, requisitions, transfers and transit losses, farm produce requests, till exceptions and cash
  differences. The same approval handler runs in the same transaction, so the work moves on at once; the request is kept
  as APPROVED by that Admin with an `APPROVAL_APPROVED` audit row (`raisedByAdmin: true`), and nobody is notified. The
  Admin could already approve their own requests (only a second press). Buttons read "Save and approve" / "Approve now"
  for the Admin on adjustments, requisitions and transfers. Unchanged: payroll runs (D22, their own approval), purchase
  orders (the Admin already approves them directly; Send still needs a press, D11), vendor returns (approving asks for the
  credit amount, so it stays one more step).
- Tests: 4 web (no dead end, products kept, save-issue-till in order, the Admin is not asked to confirm their own), 1 new
  and 2 changed integration tests. Integration run: everything passes except the payslip PDFs (no `qpdf` on this machine)
  and the S3 test (no Docker), both local set-up, not this change.

### 2026-12-16 — Dashboard: your own dates, Excel export, layout reset, no stretched short cards

- **Your own dates** (Admin and Operations Manager): a Dates button beside Today / This week / This month opens From and To.
  Both days are included, up to today and at most 366 days (`DASHBOARD_MAX_DAYS`), and the figures are compared with the same
  number of days just before (`customRange` in `packages/shared/src/calc/periods.ts`). `GET /dashboards/me?period=custom&from&to`;
  the API refuses it for other roles (403) and refuses an end date after today (400). The 14-day trend and the month-to-date
  margin keep their own fixed spans.
- **Export** (Admin and Operations Manager): `GET /dashboards/me/export.xlsx` with the same filters gives a workbook built only
  from what the screen shows (`apps/api/src/dashboards/dashboard-export.ts`): a Summary sheet of figures, and sheets for Needs
  attention, Sales by day, Sales by store, By unit and Stock alerts. Numbers are stored as numbers. Each export writes a
  `DASHBOARD_EXPORTED` audit row. Other roles get 403.
- **Customise** has "Back to the usual layout": every card shown again in the usual order; Save keeps it.
- **Short cards:** a manager's one-line Tills card sits under Advisory in the same column instead of stretching beside a taller
  card; Margin this month takes the whole row when nothing shares it. Also fixed: the By store card read the wrong field and
  would have shown blank amounts once there were sales (`netAfterReturns`).
- Tests: 3 shared (custom range and its checks), 4 integration (custom period, refusals, workbook and audit, managers only),
  6 web (dates, wrong dates, not for attendants, export, reset, Tills under Advisory).

### 2026-12-16 — Dashboard step 9: polish and re-critique

- "Open supply" and the other card links no longer wrap onto two lines in narrow columns; the margin chart's "Target 20%" sits
  under its tick (it was in the middle with a "▏" glyph); the stock definitions line no longer leaves one word alone.
- Checked: no control under 44px (48 on touch) for any role; 37 keyboard stops on the admin page, all with a visible ring; the
  design detector finds only the known false positive (striped empty chart tracks).
- Re-critique 32/40, up from 25 (`apps/web/.impeccable/critique/`). Typecheck, lint and 481 web tests pass.

### 2026-12-16 — Dashboard steps 7 and 8: clearer wording, and motion

- **Wording (step 7):** "(D15)" is gone from the Revenue by unit note; "1 customers" and "1 held carts" read correctly; kilogram
  figures read "0" and "12.5", not "0.000"; Stock health says what Low, Out soon and Out mean ("Out soon" is "far below" the
  reorder level, because the exact fraction is the `inventory.outSoonFraction` setting); Margin says it is gross profit as a share of
  sales; "Weekly staff with no attendance" is "Weekly-paid staff with no attendance"; the top bar says "Home" on the dashboard
  (it said "Operations overview" for every role; the tab bar already said Home). Decision codes such as "(D15)" are still shown on
  the Money flow page and in some PDFs: not changed here.
- **Motion (step 8)**, from the transitions.dev skill, in `styles/motion.css` with its motion tokens:
  - the sales chart's bars grow up from the baseline one after another the first time it is drawn (500ms each, 40ms apart);
    each value tag fades in once its bar has landed. This is the page's one entrance moment.
  - "Show N more" on Needs your attention folds the rest open and shut (accordion expand) with a flipping chevron; folded rows
    are `inert`, so a keyboard or screen reader cannot land on them.
  - The top figures change quietly when the period or place changes (number subtle change, `components/ui/SubtleNumber.tsx`):
    only the changed characters cross-fade, rising when the figure went up.
  - To make that possible the dashboard keeps the last figures on screen while the next period loads (`useGet(..., {
    keepPrevious: true })`, TanStack `keepPreviousData`) instead of blanking the page; the grid is `aria-busy` meanwhile.
  - Reduced motion: every snippet keeps its own guard, and index.css already switches all motion off; checked in the browser
    (no transform on the bars, the old digits hidden).
- Checks: typecheck and lint clean; web tests 481 passed (3 new for SubtleNumber, the Show more test now checks `inert` and
  `aria-expanded`); the motion was checked frame by frame in the real app with and without reduced motion.

### 2026-12-16 — Dashboard step 6: touch targets and small text

- **Every control on the dashboards is at least 44px tall, 48px on a touch screen** (CLAUDE.md: 44px, 48+ on tablets), measured
  in the real app on desktop, phone and tablet: the period switch (was 30px), Refresh and Customise (32px), the location
  select (40px), card links such as "Open finance" and "View as table" (40px), text links such as "Stock value (at cost)" and
  "0 follow-ups due this week" (19px), and the till buttons. The 48px uses the `pointer-coarse:` variant.
- **12px is the smallest reading size**: KPI captions, trend words, tags, chart day labels and legends, the week bars and the
  phone tab bar labels (10.5px) were raised in `gdas-leaf.css`, and the dashboard's 11 and 11.5px text became 12px. The value
  tag on a chart bar stays at 11.5px (a figure, not reading text).
- **These Leaf changes apply on every screen**, not just the dashboards: the period/segment switch (`.seg`) is now 44px (48px on
  touch), and the captions, tags, legends and tab bar labels are 12px.
- The top bar search placeholder is a leaf-tinted #bfe0a6 (6.1:1) instead of faint grey.
- Checks: typecheck and lint clean; web tests 478 passed; no control under 44px (48 on touch) on the admin, sales, farm, supply
  and attendant dashboards; the detector finds nothing but the striped empty chart tracks (a false positive).

### 2026-12-16 — Dashboard step 5: each role's dashboard fits their job

- **Quick actions** (docs/modules/dashboards-reports §2), from the counter's own tile, each shown only if the person may do it:
  store attendant: New sale, New consultation (advisors), Resume held cart (when there are any), Receive goods, Record
  spoilage; supply officer: New supply order, New trip, Record on a trip (collection, delivery or waste are recorded on the
  trip); farm manager: Today's tasks (with how many are due) and Crop cycles. Managers get none: their work starts from
  "Needs your attention".
- **A till left open from an earlier day is flagged** on the attendant's Tills card ("Open for 12 days", symbol and words) with
  a full-size "Close the day" button; "Open the till" is a button too (it was a 16px link).
- **Farms today** names the farm for a manager with one farm (it said "All farms") and lists the crop cycles going, plot, crop,
  stage and days to harvest, soonest first (top five, then "See all").
- **Farm managers and supply officers** (no sales) get actions and attention side by side in the first row and their own card
  across the full width, the drawing beside the figures on a wide screen.
- Assumption: "Record collection / delivery / waste" open the trips list, since those are recorded on a trip.
- Checks: typecheck and lint clean; web tests 478 passed (3 new, `dashboard-roles.test.tsx`); farm (desktop and phone), supply
  (desktop and phone), attendant (tablet) and admin dashboards looked at in the real app; the detector found nothing new.

### 2026-12-16 — Dashboard step 4: layout

- **The sales chart fills its card** on wide screens instead of leaving a blank band under it beside a long attention list.
- **"Needs your attention" shows the five most urgent items**, with "Show N more" for the rest (a 44px button).
- **It comes first in the page**: on a phone it is now above the chart (it was below it), and keyboards and screen readers reach
  it first; on a wide screen it is pinned to the right-hand column as before.
- **Between 1024 and 1279px wide** (a laptop or a tablet on its side) the rows of three cards become rows of two, so nothing is
  squeezed to a third of the width; the design's 8/4, 5/4/3 and 4/4/4 rows start at 1280px. "Money owed to us" puts its total on
  its own line below 1280px, where ₦165,500.00 had wrapped.
- Checks: typecheck and lint clean; web tests 475 passed (1 new); admin at 1440, 1180 and 390px and the attendant at 1024px looked
  at in the real app.

### 2026-12-16 — Dashboard step 3: no repeated figures

- **"Needs your attention" is the one list of things to act on.** The row of tiles at the bottom of every dashboard is gone: each
  tile was either an attention row already or a zero. When nothing needs the person, the card says "Nothing needs you right
  now" instead of disappearing. (The API still sends `tiles`; the web app no longer shows them.)
- **The top strip no longer repeats.** "Approvals waiting" left it (it is an attention row); Returns, with discounts under it,
  took its place. Roles that may not see money get Average sale instead of Gross profit, and the lock note is one line under
  the strip instead of a half-width card.
- **The sales chart card lost its four figures** (money in, cash, credit, profit), which repeated the top strip.
- **Farms today** lost its three boxes (cycles, due today, late), now on the drawing's chips or in the list below it.
  **Supply** lost the waste chip, which repeated the waste figure.
- **Revenue by unit and Result by unit** show only units with something in the period; the rest are named in one line
  ("Nothing yet for Oyo farm.") or, when all are empty, "No revenue in this period yet."
- The admin page went from 2,913 to 2,458 px tall. Checks: typecheck and lint clean; web tests 474 passed (3 new); admin, sales,
  farm, supply and attendant dashboards looked at in the real app; the detector found nothing new.

### 2026-12-16 — Dashboard step 2: the farm drawing, "This week at a glance" and attention icons

- **Farms today** opens with the plot drawing from the farm screens (`PlotDrawing`), drawn bearing fruit when something was
  harvested in the period, growing while a cycle is going, bare when none is. Chips on it give the cycles going, late tasks
  (only when there are any) and the harvest; the separate "Harvested (kg)" figure below it was removed as a repeat.
- **This week at a glance**, the yellow insight card from the template, says only what no other card shows: the last 7 days of
  sales against the 7 before, and the store that grew most (or took the most, if none grew). Worked out exactly in
  `features/dashboard/glance.ts` from the 14-day trend already sent; hidden when there is nothing to say. It sits on top of the
  supply card when there is one, as in the template. Assumption: no sentence about the Saturday summary email, because its
  time is a setting (rule 9) the dashboard is not sent.
- **Needs your attention** rows show what each item is about (stock, payroll, supply, customers, messages and so on, by its key);
  the tile colour and the Urgent / Check / Note badge still carry how serious it is.
- Checks: typecheck and lint clean; web tests 471 passed (5 new for the glance sentences); admin light and dark, sales, farm,
  supply and attendant dashboards looked at in the real app; the detector found nothing new (only the 11.5px captions for
  step 6, the top-bar search placeholder and the stripes false positive).

### 2026-12-16 — Dashboard colours: palette A "Harvest field", and the faint text on green fixed

- A design critique of the role dashboards scored 25/40. GDAS asked for "more colourful and beautiful", warm and earthy, and
  chose **palette A, Harvest field**, from three options (the preview sheets are PNGs in the `Optify` folder, outside the repo).
- **Each business unit has a colour**, as Leaf tokens `--unit-<hue>`, `-text` and `-soft` in `gdas-leaf.css`, with their own
  dark-theme values. The hues are Cathedral terracotta, Oda harvest gold, every farm leaf green, Supply river teal, Piggery deep
  plum, and anything else neutral. The colours were checked for 3:1 (bars) and 4.5:1 (text) in both themes, and for separation
  under red-, green- and blue-blindness. `src/lib/unit-colour.ts` picks the colour from the unit's code or type, so a new farm is
  green automatically. A new store shows neutral until it is given a colour.
- The sales chart stacks one block per store in its colour, with a legend naming each store. "Revenue by unit" draws each bar
  and a swatch in its unit's colour. The API now sends `unitCode` on each sales-trend series and `code` and `type` on
  `revenueByUnit`. Integration tests check both.
- **Contrast fixes.** Text on the green tiles is solid white everywhere, not 80–86% white (it was 3.6–3.9:1, now 4.7:1). The
  green tiles use `--brand-fill`, which is a deeper green in dark theme so they stop glaring. "Needs your attention" moves to
  deep forest (`leaf-card-attn`, rows 7.9:1). Its rows show an icon and colour for the severity instead of the same tick on
  every row. Single-colour bar charts (finance pages) and progress bars use green at 3:1 or more, not the pale lime (1.6:1).
  The "money owed by age" bars run from green to red.
- Checked: typecheck, lint, 466 web unit tests, and 57 dashboard and summary integration tests. Screenshots were taken in
  light and dark. On the Admin and attendant dashboards, the design detector's low-contrast findings went from 4–5 per page to 0.
  What is left is 11.5px captions (a later step) and the top bar's search placeholder.

### 2026-12-15 — CI runs for the first time, and what it found

- `ci.yml` moved from `gdas-brief/.github/` (which GitHub ignores) to the repository root, its steps run in `gdas-brief/`, also
  on `ci/**` branches. The check job gets Chromium (PDFs), `qpdf`, and rustfs and Mailpit as service containers, because the
  integration tests use `.env.example` (storage on :9000, mail on :1025); it creates the `gdas-files` bucket. 90-minute limit.
- The integration tests now start from `.env.example` like the unit tests (`apps/api/vitest.config.mts`): CI has no `.env`.
  Locally, put `qpdf` on `PATH` for the payslip tests (the example settings say `QPDF_PATH=qpdf`).
- Prettier: 12 drifted files formatted; `.claude` (vendored skill data) ignored. Obsolete role snapshots with a garbled "§"
  removed (they failed the Azure workflow's unit tests on `main`).
- Playwright: three journeys out of date with the app (no `?next=` after sign-in, the refusal heading, payroll lines and the
  "Approve payroll run" button). Docker images build.
- **Bug: payslips could not be made on Linux.** `encryptPdf` passed the password in a qpdf `@arguments` file, which the Ubuntu
  build of qpdf 12.3 does not expand. It now uses `--job-json-file` (qpdf 10.6+). Payslip PDFs on the Azure site and in the
  Docker image were affected; Windows (qpdf 12.4) was not.
- **Bug: the first hour of every Lagos day was dated the day before.** The servers run in UTC. `dateToBd` took the UTC date
  of timestamps; several dashboards and reports filtered timestamps by UTC days; four SQL queries converted
  `timestamp` columns with `AT TIME ZONE 'Africa/Lagos'`, which goes the wrong way; web forms defaulted "today" from
  `toISOString()`. All now use the Lagos day (`businessDate`, `startOfBusinessDay`, `endOfBusinessDay`, and
  `AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Lagos'`). Two range filters (supply collections, upcoming farm treatments) also
  left out most of their last day at any hour. Found because a CI run crossed 23:00 UTC; the suite passed when re-run across it.
- **Bug: a stock alert could be announced twice.** Two dispatch runs in the same millisecond both read back the alert they
  had stamped with `notifiedAt = now`. The claim now uses `updateManyAndReturn` (exactly the rows that run changed).
- Four integration checks for hidden prices could match digits inside random ids; they now match only a quoted or keyed value.
- Tests: `business-date.test.ts` (2). The qpdf unit test now runs in CI instead of skipping itself.

### 2026-12-14 — Sales Manager role (D42)

- New role `SALES_MANAGER` (owner's decision D42, docs/11; access set out in docs/03 §2a, §3 and §4). Works at Cathedral and
  Oda only (user places: stores). Sees cost, profit, margin, stock value and vendor prices there.
- Migration `20261218000000_sales_manager`: the role, and `locationId` / `toLocationId` on `approval_requests` (index with
  status). Every store-side approval request now records its place (adjustments, counts, transfers both ends, returns,
  discounts, shifts, purchase orders unless for the piggery). A Sales Manager sees, is told about and decides only requests
  whose places are all theirs (`approval-rules.ts` `SALES_MANAGER_TYPES`, `withinPlaces`); older requests have no place and
  stay with the Admin and Operations Manager.
- API: CASL abilities for the role; sales, returns, shifts (force-close now checks the store for everyone), counts,
  transfers (no extra approval between their own stores), goods receipts (prices, no-order receipts, over-receipts, not the
  piggery), reorder list, PO PDFs and reports open to them within their stores. Purchase orders: `po-scope.ts` decides who
  sees which order; a Sales Manager sees orders for their stores and their own, prices, approves and Sends up to ₦200,000,
  never LPOs or payment (D41). The PO summary leaves out vendor bills for them. Vendor invoices, payments, payables and
  vendor returns are now guarded `@Roles(ADMIN, OPS_MANAGER)` (they share the `Vendor` subject with vendor prices).
  Catalogue: store selling prices yes; produce prices and the restricted flag refused. Customers: no credit limit field.
  Dashboard: "Sales dashboard" with sales, margin, stock value, store sales, shifts, advisory and overdue invoices at their
  stores; no receivables totals, finance, payroll, farm or supply.
- Web: navigation and phone tabs, Approvals, Purchasing (buyer vs vendor payer: `usePaysVendors`), stock value tab, knowledge
  base editing, role pickers (Settings and the user editor; stores only).
- Demo account `sales@demo.gdas.test` (Femi, Sales Manager, Cathedral and Oda, advisor, `Demo-Pass-2026!`):
  `prisma/seed/demo-sales-manager.ts`, run at the end of the demo seed, by `pnpm --filter api db:seed:demo:sales-manager`,
  and by the Azure migrate job (skips itself when present).
- Tests: approval-rules and abilities unit tests for the role (snapshot added); `sales-manager.int.test.ts` (11 tests:
  inbox scope, POs within and above the threshold, other places' orders, no payables, stock scope, prices, finance and
  payroll refused, no credit limit, the dashboard).
- Assumptions made (D42 did not say): imports (vendors, knowledge base, farms) stay Admin and Operations Manager; customer
  statements, invoices and sending them stay Admin and Operations Manager (credit control); sign-in treats the Sales Manager
  like the Operations Manager (idle time-out, new-device alerts, two-step when switched on); stock-alert notices go to the
  Sales Manager for their stores; the till PIN never switches to a Sales Manager account, as for Ops.
- Checked: typecheck, lint, unit tests (shared 441, api 253, web 466) and the integration files the change touches (sales-manager,
  approvals, purchase orders, PO sending, goods receipts, transfers, stock, inventory, returns, shifts, sales, catalogue,
  customers, reports and dashboards: 349 tests) pass on the local services. Commit `454457d`, fast-forwarded onto `main` and
  deployed to Azure (build, migrate, apps). There, `sales@demo.gdas.test` signs in, opens the dashboard and approvals, and is
  refused payroll and vendor invoices (403).

### 2026-12-14 — Consultation "Likely problems" step follows its Leaf template

- `ConsultationPages.tsx` `ProblemStep` now matches `templates/advisory.html` (step "Likely problems"): a Leaf card ranking
  each suggestion with its match in large type, the symptoms matched, a match bar and a Confirm button (the top one dark
  with a tick, the rest outlined), then a second Leaf card "Or choose it yourself". Buttons are named for their problem
  ("Confirm <problem>", "Choose <problem>"); on a phone each row stacks with a full-width 44px button.
- API: each saved suggestion now carries `isDemo` (`consultations.service.ts`), so demo knowledge-base problems get the
  DEMO badge here as well as in the search list (rule 8). Suggestions saved before this change have no flag and show no
  badge. No migration: `suggestedProblems` is JSON.
- No skeleton loader: the suggestions come with the consultation, so the step has no loading moment.
- Tests: `consultation.test.tsx` checks the ranked row, demo badge and Confirm button (advisory web 35 pass);
  `consultations.int.test.ts` checks `isDemo` on suggestions (advisory integration files, 24 tests, pass on the local
  services). Checked in the browser as the Cathedral attendant, light, dark and phone width.
- Commit `4829f2f`, fast-forwarded onto `main`; deployed to Azure (build and apps). The served web app has the new step.
  It could not be walked through there at first: the Azure database had no crops or other advisory knowledge base. The demo
  load there had been cut short (out of memory, 2026-12-10) before its advisory part, and the re-run skipped it. Fixed the same
  day: `deploy/azure/run-migrate.sh` now also runs `demo-advisory.js` on its own (it skips itself when present), and a migrate
  run loaded it; the Azure site now has the demo crops and problems.
- Considered and not done: the `transitions-ui-generation` agent skill (installed globally for Claude Code). Its effect is
  for AI-generated output, which GDAS version 1 does not have (advisory matching is rule-based, D28), and it hides the
  element for about 2.6s, which its own guidance rules out for repeated work like consultations. A fit for the version 2
  AI diagnosis.

### 2026-12-10 — Supply officer's Customers page no longer crashes

The supply officer's `/customers` showed "This screen stopped working". The API sends that role buyers' name, contacts,
address and type only (`CustomersService.view`), and the page read the missing balance with `dec(undefined)`.

- `CustomerPages.tsx`: for the supply officer (`isBuyersOnly`, mirroring the server) the list shows a Buyers count tile and
  Customer / Type / Email columns, with no credit filter; the selected buyer shows phone, email and address. Where credit
  and balances would be, the list panel and the customer page show a lock note ("Credit and balances are for the Admin and
  Operations Manager"). The consent section is hidden because the API does not send it. Other roles are unchanged. The server
  filtering is unchanged; the page only stops expecting fields it never receives.
- `CustomerRow.creditStatus`, `outstanding` and `availableCredit` are now optional in the web type.
- Test: `customers.test.tsx` loads the list and a customer page as the supply officer with the reduced response (web 464).
- Commit `3ff5a95`, fast-forwarded onto `main`; deployed to Azure (build and apps) and checked there as the supply officer.
- Found while writing the role user manuals (Word files kept outside the repository, in the Optify folder).

### 2026-12-10 — Every screen follows its Leaf template

Each screen in `templates/` was matched in the app, keeping app features a template lacks and never inventing figures
(screens show only what the API sends; nothing live before sign-in). Screens: point of sale, store home, dashboard,
inventory, approvals, purchasing, supply, farms (overview, cycle, task board), finance overview, payroll run, customers,
reports, settings (account and security), sign-in and advisory consultation.

- New endpoints (Zod, CASL, integration tests): `GET /purchase-orders/summary` (Admin/Ops; money through the price filter),
  `GET /supply-orders/summary` (quantities only), `GET /reports/home` (the caller's last 5 exports; the weekly summary
  schedule for the Admin only), `GET /auth/sessions`, `POST /auth/sessions/:ref/sign-out` and
  `POST /auth/sessions/sign-out-others` (audited `SESSION_SIGNED_OUT` / `SESSIONS_SIGNED_OUT`).
- Changed responses: approvals list returns `byType` counts; customers list returns `lastVisitAt` (not for the supply
  officer) and takes `createdFrom`; a payroll run returns `preparedByName` and each line's `advanceBalance`.
- Settings: `/settings` now opens Account and security (`/settings/account`, tabs General / Security / Notifications);
  the old settings hub moved to `/settings/overview`.
- Reports: `/reports` is a catalogue; one report opens at `/reports?key=<report>`.
- Tests: shared 441, API unit 244 (+2 skipped), web 463, all passing; lint and typecheck clean. The integration test
  files for the changed endpoints were run against the local Postgres; the whole integration suite was not.

### 2026-12-09 — Earlier design files removed

At the owner's request the files of the design used before Leaf were deleted and also removed from the git history of
every branch (force-pushed): the design handoff bundle, the design-system folder, the canvas source and screen copies, the
25 Nov audit screenshots and the two design documents. What the screens show and do, and the product rules every screen
follows, are kept in `docs/design/screen-behaviour.md`. **Anyone with an older clone must re-clone** (or reset each
branch to `origin`); pushing from an old clone would bring the removed files back.

Done 2026-12-10: the shared components were renamed `LeafCard`, `LeafTitle` and `LeafBadge` (`components/ui/leaf.tsx`),
the `nb-` CSS classes became `leaf-`, and the comments citing the old handoff now cite the Leaf templates.

### 2026-12-09 — Water and LPO follow-ups: summary, report, filters

- Water (D40): `GET /water-pumping` takes `from`/`to` and returns `period` totals for the range; new `GET /water-pumping/summary` (this month, last month, last 7 days, last recorded day, and each farm's litres this month and last) feeds a water card on the farm overview. New report `farm.water` ("Water pumped", group by day, week, month or farm; voided entries left out; quantities only, farm managers see their own farm).
- LPO (D41): an LPO can be attached as a new order is created (`lpoFileIds` on `POST /purchase-orders`, Admin/Ops only, audited `PO_LPO_ATTACHED`). The order list filters by `payment` (`OWED`, `NOT_BILLED`, `UNPAID`, `PART_PAID`, `PAID`; Admin/Ops only, others refused). Fixed in review: the payment filter now sits under `AND`, so a status filter narrows it instead of replacing its "committed orders only" condition.
- Farm lists: a farm filter on equipment, nursery batches and soil records (`farmId` added to `GET /soil-records`), and farm, status and date filters on farm sales.
- Tests: integration cases added to `water-and-lpo.int.test.ts` (range and summary, water report by role, LPO on create, payment filter by role); web `water.test.tsx`, `lpo.test.tsx`. Unit and component tests pass (shared 441, api 242 + 2 skipped, web 448); lint and typecheck clean. **The integration suite was not run this session**: Docker is not installed on this machine. Run `pnpm test:int` before relying on these changes.

### 2026-12-08 — Water pumped on the farm (D40) and LPOs on purchase orders (D41)

- Water: new `water_pumping` table (migration `20261217000000_water_pumping`). `GET /water-pumping` (with this month's and last month's totals), `POST /water-pumping` (offline-capable; volume = rate × time, `waterPumpedLitres` in shared), `POST /water-pumping/:id/void` (recorder, Admin or Ops, with a reason). Web: Farms → Water tab; the form starts from the last entry's rate and pump; downloaded for field mode.
- LPO: file purpose `lpo` (Admin/Ops or the uploader). `POST /purchase-orders/:id/lpo` and `DELETE /purchase-orders/:id/lpo/:fileId` (Admin/Ops, audited `PO_LPO_ATTACHED`/`PO_LPO_REMOVED`). The order view gives managers `lpos` and `payment` (status, billed, paid, outstanding, not billed, the bills), worked out by `poPayment` in shared from the vendor bills linked to the order; the list gives `paymentStatus` and `lpoCount`. Web: an "LPO and payment" card on the order with links to enter the bill (vendor and order pre-filled) and record a payment; a Payment column on the order list.
- Assumption: a bill that covers several orders counts in full on each of them (marked "This bill also covers other orders").
- Tests: shared `water-and-lpo.test.ts`; integration `water-and-lpo.int.test.ts` (7); web `water.test.tsx`, `lpo.test.tsx`.

### 2026-12-05 — Abandoning a crop cycle needs approval for farm managers (D39)

- `POST /crop-cycles/:id/status` with `ABANDONED` from a farm manager creates a `CYCLE_ABANDONMENT` approval (Admin or Ops; migration `20261216000000_cycle_abandonment`) and returns the unchanged cycle with `pendingAbandonment`. On approval the cycle is abandoned with the reason given; if it has meanwhile closed or been abandoned the approval is refused with a note to reject instead. `GET /crop-cycles/:id` returns `pendingAbandonment`.
- Web: farm managers see "Ask to abandon", a "Sent for approval" message and a waiting banner; the Admin and Ops see the banner with a link to decide.

### 2026-12-05 — Admin and Operations Manager add crops from the farm forms

- The crop list on the cycle and nursery forms was empty on the test site (crops could only be added under Advisory → Crops and animals). `POST /farm-crops` (Admin and Ops only, audited) adds a crop by name; it is the same `crops` record Advisory uses, so stages and advice can be added there later. The same name in any case is refused; a switched-off crop is switched back on.
- The web crop picker (`CropPicker`) has "Add a crop" for the Admin and Ops; the new crop is chosen at once. Farm managers see "No crops yet" and who to ask.
- Assumption made: adding a crop is a farm set-up step like adding a plot, so it follows the plot rule (Admin and Ops).

### 2026-12-05 — Two-step verification switched off (D38)

- New server setting `TWO_FACTOR` (`off` by default, or `required`). While off, sign-in never asks for a code or for authenticator set-up, for any role, even if a code was set up earlier. `/auth/me` returns `twoFactorOn`.
- The web hides the two-step badge (profile) and the two-step column and Reset button (Users) while it is off.
- Integration tests run with `TWO_FACTOR=required` so the D26 rule stays tested; `auth-two-factor-off.int.test.ts` covers sign-in with it off.
- Nothing to set on Azure: leaving `TWO_FACTOR` unset means off.

### 2026-12-05 — Field mode: farm managers and supply officers work without signal (D37)

- **Server.** `offline_entries` table (migration `20261215000000_offline_entries`, cleared by a whole-system reset).
  `OfflineEntryInterceptor` (global, outermost) handles `X-Offline-Entry: <id made on the phone>` on routes marked
  `@OfflineCapable()`: the first answer is stored and replayed to any repeat (permanently, unlike the one-day
  `Idempotency-Key`); `X-Offline-Recorded-At` is the phone's time, read by services through `entryTime()` (task
  completion, trip departure, delivery and its transfer). `X-Offline-Live: 1` marks the first attempt made on the form:
  it carries the id the phone would resend with, so a save whose answer was lost is never made twice; a refused live
  attempt leaves nothing behind. A refused queued entry stays FAILED, the Admin and Operations Manager are told once
  (`alert.field_entry_failed`, mandatory for them), and anyone can list their own (`GET /offline-entries/refused`;
  Admin/Ops see all) and discard (`POST /offline-entries/:id/discard`, audited). Routes: attendance, soil records,
  nursery create and count, transplanting, equipment logs, new tasks, task done, harvests, farm sales, expense reports,
  supply collections, holding, waste, delivery, new trips. Treatments stay online (safety check and D24).
- **Web.** `src/offline/`: IndexedDB store (memory fallback), outbox, sender (`sendWaiting`: oldest first, stops on no
  signal / signed out / server trouble, uploads kept photos once), field profile with a PBKDF2-hashed field PIN (5 tries),
  saved copy of the pages' data (TanStack dehydrate/hydrate, kept 14 days), "download my pages" (`downloadForField`,
  same keys as the pages). `useAction({ offline: { label, files, onQueued } })` keeps a save on the phone when there is
  no answer. PhotoPicker and SignaturePad keep photos taken without signal. Top-bar pill and Field mode sheet (waiting,
  not saved with Try again / Discard, set up the phone, change PIN); "No signal" PIN screen and "GDAS cannot be reached"
  screen in `RequireAuth`; `/field-entries` page for the Admin and Operations Manager; built service worker
  (`apps/web/service-worker.ts` emits `/sw.js` listing every built file; `/api` never goes through it).
- **Checks.** API integration `offline-entries.int.test.ts` (6) plus supply, farms, finance, attendance, backups and
  notifications suites; web `src/offline/field-mode.test.tsx` (8); full web suite. Live, on a production build in
  Chromium at phone size as the Akure farm manager: set the phone up, lost signal, marked a task done ("Saved on this
  phone", pill "1 waiting"), reloaded with no signal, opened with the PIN onto the saved Tasks page, signal back, sent;
  the database shows it saved once with `completedAt` equal to the time it was done on the phone.
- **Not done / next.** Pickers that search the server (product picker on soil and nursery forms) need signal. A phone
  out of signal more than 14 days loses its saved pages (not its entries). Offline treatments would need the safety
  rules downloaded to the phone. The stores keep the backup-internet and paper-book advice.

### 2026-12-04 — Closing carts, dashboard after sign-in, friendly refusals, sign-in wording

- **Close a cart for good** (till): a **Close cart** button beside Hold, and a **Close** button on every row of Held carts.
  Both ask first ("Close this cart for good?", what is in it, that nothing is sold and no stock moves, that it cannot be
  reopened) with a reason to pick; confirming voids the held sale (`POST /sales/:id/void`, already audited, already limited
  to the cashier's own carts or a manager). Hold still parks a cart for later. Closing held carts also clears the way to
  close the shift, which refuses while any are held.
- **Every sign-in lands on the dashboard**, for every role (store attendants used to go to the counter), whatever page
  the browser was on. Only signing back in after a session ran out returns to that page, because its typing was kept.
- **Refusals (403) are caught in the app**: the server's bare "You do not have permission to do that." / "Forbidden" is
  replaced in the API client by plain wording; the inline note says "Your role cannot do this" (or the server's
  particular reason, such as "This sale belongs to another cashier."); a refusal that reaches the page error screen
  shows "You cannot open this page" with Go back / Go to my dashboard instead of "This screen stopped working".
  (The browser's own network log still lists the 403 line; that is the browser, not the app.)
- **Sign-in screen** no longer mentions the audit log.
- Tests: two close-cart tests in `pos.test.tsx`, two refusal tests in `ui-states.test.tsx`, sign-in landing tests in
  `App.test.tsx` updated. Full web suite: 45 files, 425 tests passing.

### 2026-12-04 — API reachable only through the website; no page asks for what its role is refused

- Prompted by a farm manager seeing "You do not have permission" on Inventory › Batches, with a 403 in the console. The
  server refused correctly; the faults were (a) screens asking the API for things the role may not have, and (b) the
  API's own Azure address being open to anyone.
- **Gateway secret.** `API_GATEWAY_SECRET` (≥ 24 chars): when set, the API answers only requests carrying a matching
  `X-Gateway-Secret` header (the web container's nginx adds it) or coming from the same machine; anything else gets a plain
  404. `deploy.sh` generates it once into `.azure/test.env` and gives it to both container apps. Not set locally.
- **Quiet health check.** `/health` tells outside callers only `{status, time}`; database, Redis and queue detail is for
  local calls. Unknown routes answer "Not found." without echoing the path.
- **UI trails closed**, found by signing in as each demo role and following every link (Playwright crawl):
  farm manager — Batches tab and Purchasing overview (tab hidden, route guarded), Nursery and new cycle crop list (new
  `GET /farm-crops`, names only, for anyone who can read farms; `/advisory/crops` stays Advisory-only); supply officer —
  Transfers, Counts and Adjustments tabs and routes now need their read ability, and the Stock page's "Transfers in
  transit" only asks when the role can read transfers. Final crawl: all six roles, zero 401/403 responses.
- Tests: `gateway.test.ts` (3), `health.test.ts` updated, `role-trails.test.tsx` (2), `farm-crops` case in
  `farms.int.test.ts`.
- Takes effect on Azure at the next deploy (not yet done).

### 2026-12-04 — Email through Brevo (D36)

- `EMAIL_PROVIDER=brevo` with `BREVO_API_KEY` sends through Brevo's transactional API (`BrevoEmailProvider`); bad
  messages fail at once, a bad key, no credit, rate limits and outages are retried. Production now accepts `brevo` or `ses`.
- Delivery reports: `POST /api/v1/webhooks/brevo?token=<BREVO_WEBHOOK_SECRET>` (also a bearer token or
  `x-webhook-secret`). Delivered, hard bounce / blocked / invalid address, and spam complaints update the message log
  and warn Admins on failure; soft bounces are left to Brevo.
- `EMAIL_ALLOWLIST` (like `SMS_ALLOWLIST`) suppresses email to anyone else, for test sites with made-up addresses.
  `deploy/azure/deploy.sh` uses Brevo when `.azure/test.env` has `BREVO_API_KEY`, `BREVO_FROM` and `EMAIL_ALLOWLIST`.
- `pnpm --filter @gdas/api email:test <address>` sends one test email with the configured provider.
- Tests: `brevo-email.provider.test.ts` (3), Brevo webhook case in `webhooks.int.test.ts`.
- **Needs GDAS input:** the Brevo account and API key, a verified sender on GDAS's own domain with SPF, DKIM and DMARC.
  Nothing has been sent through a real Brevo account yet.

### 2026-12-04 — How screens handle the hard moments (eight UI states)

Asked by the owner. Built into the shared pieces every screen already uses, so it applies across the app:

1. **No search results**: `NoResults` names what was searched, suggests the spelling meant ("Did you mean SSP fertilizer
   50kg?", one tap searches it) and gives tips. Suggestions come from `GET /search/suggest/products|customers` (same
   ability as searching, so nothing new is revealed), using `closestMatch` in shared (`fuzzy.ts`: one or two typos,
   swapped letters, word starts). Used on the Search page, the product picker and the till's customer picker.
2. **Inline validation**: `Field` takes `required` and `check` (run when the person leaves the field, cleared as soon
   as it is right) and `name`; inside `<FormErrors error={…}>` the server's field problems appear under their own
   field, the first gets the focus, and the summary says "Fix the marked fields" instead of repeating them. Invalid
   fields get `aria-invalid`, a red edge and the message linked by `aria-describedby`. Applied to New customer (phone
   and email checks) and Add a store or farm.
3. **Empty states**: `Empty` takes an icon, and `filtered` + `onClear` for "nothing matches these filters" with a
   Clear the filters button, so nobody thinks their data is gone.
4. **Slow network**: a thin progress bar along the top while anything loads or saves (after 400 ms); `Loading` is a
   skeleton that says "Still working…" after 6 s and "taking longer than usual" with Try again after 20 s; a banner
   when the device goes offline and when it is back.
5. **Permission denied**: pages a role cannot open say what and why and offer Go back and Go to my dashboard; an action
   the server refuses says "Your role cannot do this" and to ask an Admin.
6. **Success**: `celebrate()` / `useAction({ success })` shows a confirmation with a tick that pops (still for people
   who prefer less motion) and links to the next step. On: new customer, new product, expense reported, restore point.
7. **Session expired**: when a request finds the session gone, everything typed on the page is copied to this tab's
   storage and the person signs in again in a dialog over the page (password, then the two-step code for Admin and
   Ops). The request that failed is then sent again, so the save completes. "Sign out instead" keeps the typing and
   puts it back when they return to that page. Passwords are never kept.
8. **Error state**: each error says what went wrong and how to fix it: lost connection (nothing saved, Try again),
   server fault (with the reference to quote), someone else changed it (Reload), too many tries, not found, not enough
   stock. Field paths are named in words ("Line 1, qty change"). The crash and not-found pages say the data is safe
   and give a way out; a stale app version after an update says to refresh.

Tests: shared `fuzzy.test.ts` (5), API `search-suggest.int.test.ts` (2), web `ui-states.test.tsx` (12, one per state
plus drafts). Checked in the browser against the local API, including a session cut mid-form, signing in again with the
two-step code, and the customer then saved.

### 2026-12-04 — Backups, restore points and resets (Admin)

Asked by the owner after Stage C: the Admin can (1) reset one store, farm or the supply business, (2) reset all data
with a special safeguard, (3) make several dated restore points and restore one. Decisions D33 to D35 (docs/11).

- **Restore points.** Settings → Backups and reset. A restore point copies every table (except the three system tables)
  in one consistent snapshot, as each column's own Postgres text form, gzipped and AES-256-GCM encrypted with a key derived
  from `FIELD_ENCRYPTION_KEY`, into file storage under `backups/`. Made by hand (with an optional name), every night at
  01:30 (job `system-backup-nightly`; `backups.keepNightly` = 30 kept) and automatically before any reset or restore.
  Hand-made and before-reset points are kept until an Admin deletes them. Uploaded files are not copied: nothing ever
  deletes them, so a restored record still finds its file. A point carries a fingerprint of every table's columns; one
  made before a system update that changed the tables is shown as "made before a system update" and cannot be restored.
- **Restore** and **reset all data** wait `system.resetDelayHours` (24) after the Admin asks, with a reason. Only one may
  wait at a time. Every active Admin and Operations Manager is told by email and in the app when it is asked for,
  cancelled, done or failed (`alert.system_operation`, mandatory for both). Any Admin can cancel while it waits. When it
  runs (job `system-work`, every minute) a restore point is made first, then everything happens in one transaction: the
  append-only guards are switched off only inside it and foreign keys are checked once at the end, so a failure changes
  nothing (tested with a damaged point). The `system_operations` table is never cleared, so it is the lasting record of
  every reset and restore; the audit log starts again with `SYSTEM_RESET_DONE` / `SYSTEM_RESTORE_DONE`.
- **Reset all data** keeps users, places, products and prices, customers, vendors, employees and pay setup, the knowledge
  base, settings and templates (`KEPT_ON_RESET`), and clears every transaction, the stock ledger, money, payroll runs,
  approvals, messages and the audit log (`CLEARED_ON_RESET`). Document numbers start again from 1, credit paused for
  overdue invoices is reopened, and files attached to cleared records are unlisted. An integration test fails if a new
  table is added to the database without being put in one of the lists, and checks no kept table links to a cleared one.
- **Reset one place** (immediate, Admin, with a reason): refused while a transfer to or from it is on its way; otherwise
  its open transfers, counts and adjustments are closed and one approved adjustment per stock location brings every
  product (each batch) to zero, booked as a loss like any adjustment. Nothing is deleted. Audited `PLACE_RESET`.
- API (Admin only, 403 for everyone else): `GET/POST /system/backups`, `DELETE /system/backups/:id`,
  `GET/POST /system/operations`, `POST /system/operations/:id/cancel`, `GET/POST /system/places/:unitId/reset`.
  Migration `20261214000000_backups_and_resets`. Settings `system.resetDelayHours`, `backups.keepNightly`.
- Tests: `system-backups.int.test.ts` (9: every table classified; no kept-to-cleared link; Admin only; place reset;
  restore exact including money to four places, the wait, the notices, the safety point and the guards back on; nightly
  pruning; a failed restore changes nothing; cancel; reset all keeps setup), `backup-file.test.ts` (3), web
  `backups.test.tsx` (6).
- Assumptions made:
  - "Close open documents" when resetting a place means transfers not yet sent, counts and adjustments not yet approved.
    Purchase orders, supply orders, requisitions, invoices and crop cycles are left as they are (the screen says so).
  - The Admin's place reset adjustment is approved by the Admin who presses the button; it does not go to the approvals
    inbox.
  - A restore waits 24 hours like a reset (the same safeguard), and is refused for a point made before a change to the
    tables.
  - On the Azure test site files live on the storage container's own disk, so restore points there are lost when it
    restarts. In production they go to the private S3 bucket.

### 2026-12-04 — GDAS feedback, Stage C (Admin adds a new store or farm)

- **One step: Settings → Locations and units → "Add a store or farm" (fix 7).** `POST /locations/setup` (Admin only;
  Ops and the scoped roles get 403) makes, in one transaction: the business unit (code from the name, e.g. `IKEJA_STORE`),
  the stock location (`LOC-IKE`, or `-2`, `-3` … when taken, or a code the Admin types), and then
  - for a **store**: its own receipt number sequence (`receipt.LOC-IKE`, prefix `IKE-R`). Without it a new store could
    not complete a sale (that was a real gap: the old "add location" form never made one; it now does too);
    optionally the reorder levels copied from an existing store;
  - for a **farm**: the `Farm` record (size, water source, manager), its location named "<farm> store" as for Akure and
    Ibadan, and an `OWN_FARM` supply source so the supply business can collect from it;
  - the store attendants (store) or farm managers (farm) chosen, added to the people's existing places (nobody loses a
    place). Wrong role or a leaver is refused and nothing is made. Audited `STORE_CREATED` / `FARM_CREATED`, plus
    `USER_LOCATIONS_CHANGED` for each person.
  Everything else already worked off the unit and location types, so the new place appears in selling, stock, transfers,
  counts, requisitions, purchase orders, farm screens, payroll and expenses by unit, revenue and P&L by unit, and reports.
- Locations page: address column, **Edit** (name, address, phone), the raw "add a location" form kept under "Add another
  kind of location to an existing unit". **Receipts now print the store's own address and phone** when filled in.
- Tests: `place-setup.int.test.ts` (8: a new store sells at once with `IKE-R` receipts, staff and reorder levels; a farm
  with its record, source and manager who sees it; refusals; permissions; the old path), shared code helpers (5), receipt
  template (1), web `place-setup.test.tsx` (3). Checked in the browser against the local API: Ikeja store and Oyo farm
  added through the screen (they stay in the local demo database).
- Assumptions: a new place's name must not match an existing unit's; a new farm's supply source takes the farm's name.

### 2026-12-03 — GDAS feedback, Stage B (PDFs, weekly product report, supply order PDF)

- **Any report as a PDF (fixes 5 and 6).** `POST /reports/:key/export.pdf` runs the report for the caller (so the role,
  store and money rules decide what is in it, and a report they may not run is refused at once), audits
  `REPORT_EXPORTED` with `format: pdf`, and queues a `REPORT` document; the worker runs the report again as the same person
  (`loadAuthUser`) and renders the `REPORT` template (logo, title, period, who prepared it, the table with a totals row,
  the report's note). Seven or more columns go on a landscape A4 (`landscape` option on the renderer). The web polls it
  like every other PDF. Reports screen: **Download PDF** beside Download Excel. Finance → Revenue: **Download PDF**;
  Profit and loss: **Download PDF** (units) and, for the Admin only, **All units PDF** (D20 unchanged).
  Formatting is pure and unit-tested (`report-document.ts`). The worker now registers `ReportsService` and
  `CycleCostService`.
- **New report `sales.product-weekly`, "Product sales by week, with stock left" (fix 5).** One row per product that sold
  in the period or has stock; a column per week (Monday to Sunday, part-weeks named from the first day covered) with
  the quantity sold after returns made that week; sold in period; in stock now at the stores in scope. Quantities only,
  so store attendants can run it for their own store. At most 13 weeks.
- **Supply order PDF (fix 2).** New document kind `SUPPLY_ORDER` (supply officer, Ops, Admin): each item with ordered, sent
  and accepted kg. Prices and amounts only when an Admin or Ops Manager asked (D13): to an outside buyer the agreed price
  per kg and line total; to our own store the value at cost the stock moved at, marked "not a sale" (D15). Button
  "Order PDF" on every order that is not cancelled. The weekly supply sheet comes as a PDF through the Reports screen.
- New demo seed `demo-supply.ts` (the demo had no supply orders): one to Greenfield Hotel delivered and priced, one to
  Cathedral delivered and waiting to be received (shows "on the way in" from Stage A), one just ordered. Runs at the end
  of the demo seed, alone with `db:seed:demo:supply`, and in the Azure migrate job.
- Checked for real: report, P&L units, all-units P&L and both supply PDFs rendered by the worker against the demo data.

### 2026-12-03 — GDAS feedback, Stage A (payroll pay, transfer stock effect, count by product)

GDAS sent seven fixes after trying the test site. Planned in three stages: **A** make existing features findable (1, 3, 4),
**B** PDFs and a weekly product report (2, 5, 6), **C** Admin adds a store or farm (7). Stage A is done:

- **Fix 1, where to enter pay.** Pay was only on each employee's page (Pay components) and the demo had no employees at
  all. Now: the new-employee form asks for the pay, labelled by how the person is paid (salary per month, pay per week,
  per day, per hour), saved by the API as the matching pay component from the start date in the same transaction
  (`payComponentFor` in shared). A run line with nothing to pay gets a new check, **"No pay set up"**, with a **Set pay**
  link to the person (not raised when the zero is for want of attendance, which has its own check). The runs list and a
  draft run say where pay comes from and to press Recalculate after a change. New demo seed `demo-payroll.ts` (five
  made-up staff, one with no pay and one with no bank details so the checks show); it runs at the end of the demo seed,
  alone with `pnpm --filter @gdas/api db:seed:demo:payroll`, and in the Azure migrate job (skips itself when present).
- **Fix 3, how a transfer shows in stock.** The ledger was already right (stock leaves on Send, arrives on Receive), but
  the screen did not say so. A transfer now shows its four steps (Requested, Approved, Sent, Received), a sentence on
  what has moved and what happens next, and **What this does to stock**: each item at both places, e.g. Oda 9 → 5 when
  sent, Cathedral 22 → 26 when received; once sent, what is on the way; once received, what moved. The transfer API
  returns `onHandAtSource` / `onHandAtDestination` per line (quantities only). The stock list returns `onTheWayIn` /
  `onTheWayOut` (sent, not yet received) and the Stock page shows them under On hand.
- **Fix 4, count by product.** Already possible ("Chosen items"); renamed **Chosen products (one or a few)** with a
  "Find a product to count" search and a hint, and the counts list says "Chosen products".
- Tests: shared 426 (+6: the new check, the pay mapping), payroll and transfers integration (+2 cases), web 397 (+3),
  e2e desktop 17 passed.

### 2026-12-03 — 14-E1 browser check (screenshot pass), logo, money-journey e2e

- **Logo.** The GDAS logo replaces the leaf mark in the top bar, the sign-in screen, the favicon, the home-screen icons
  and the web app manifest, and is the default logo on printed documents (an uploaded logo in Settings still wins).
- **E2E.** `e2e/money-journeys.spec.ts`: finance (mark paid in a closed month, override with a reason), payroll (check,
  then approve) and piggery (void a sale). Older specs brought up to date; rail links now have accessible names.
- **Screenshot pass.** Every role (Admin, Ops, store attendant, farm manager, supply officer) on its main screens at
  375, 768 and 1280 px, light and dark: 210 shots against the local API with the demo data, each checked for console
  errors, failed API calls, sideways scrolling and error text. Shots are in `docs/design/audit/leaf/stage-check/` (not
  committed, 19 MB). Fixed from it:
  - Farms → Attendance scrolled sideways on phones (the week switcher did not wrap).
  - On phones the current section tab could sit off-screen in the tab row; the shell now scrolls it into view.
  - The store attendant's rail showed two identical grid icons (Counter and Dashboard); Counter now has a shop icon.
  - Approval titles printed raw amounts ("variances worth ₦17200.00") and "1 item(s)"; they now use `formatNaira`
    and a real plural (counts, adjustments, transfers, shift cash variance).
- Not bugs, noted: full-page screenshots draw the sticky rail and the bottom tab bar mid-page; the demo data sits in
  November, so December finance screens show ₦0.00 throughout.
- The screenshot script is in the session scratchpad, not the repo. On this 8 GB machine Chromium ran out of memory
  several times; the script now resumes and restarts the browser per theme, and waits for a fresh 2FA code per sign-in
  (a code is accepted once).

### 2026-12-03 — GDAS decisions D29 to D32, and Stage 7 of docs/15

GDAS answered docs/13 Part D (recorded in `docs/11-decisions-log.md`): **D29** farm managers do not price farm sales;
**D30** Money flow is the Admin's only; **D31** a store may request stock from a farm, the Admin approves; **D32** early
harvests are re-valued by a true-up at cycle close. **D-4 (stock gains) is still open.**

- **D31.** A transfer out of a farm raised by someone who does not work there always waits for the Admin (approval type
  `FARM_STOCK_REQUEST`, Admin only), whatever the setting. `POST /harvests/:id/requests`: a store asks for produce not
  yet shared out; the Admin approves (`FARM_PRODUCE_REQUEST`) and it becomes a share-out to that store. The "Where
  else?" sheet has "Ask <farm> for it". Migration `20261213000000_farm_requests`.
- **13 #9 / D32 true-up.** Closing a cycle posts `cycle_true_ups` (final cost per kg less what each earlier share-out to
  a store or supply went at), dated the close; append-only, measured from the last value if reclosed. The farm's side
  travels with its transfers out, the receiver bears it as a cost; consolidated unchanged. `cycleTrueUp` calc and the
  P&L lines unit-tested from a worked example. Migration `20261213010000_cycle_true_up`. The P&L shows a true-up
  column in a month that has one.
- **13 C6 / D30 Money flow.** `GET /finance/money-flow` (Admin only) and Finance → Money flow: units with the outside
  world, flows between units at cost (inputs to farms, returns, produce with true-ups, supply to stores), stock losses
  and bad debt per unit, each with its documents.
- **13 C7 farm input budgets** were not built: docs/13 marks them optional and GDAS has not asked for them.

Tests: `cycleTrueUp` (5) and true-up P&L (1), `farm-requests.int.test.ts` (2), the farm money true-up and money
flow test, web `finance/stage7.test.tsx` (3), the produce request (1).

Assumptions made:
- Only closing a cycle trues it up; abandoning one does not (D32 speaks of close).
- A true-up that makes the cycle cheaper gives cost back to the receiver (a negative line).
- A store request of a farm needs the Admin even when raised by the Operations Manager.

### 2026-12-03 — Stage 6 of docs/15: field evidence and farm attendance

- **14-A2 photos and signatures.** Shared `PhotoPicker` (camera on phones, several files, thumbnails, remove before
  saving), `PhotoStrip` and `SignaturePad` in `components/common/PhotoPicker.tsx`. Used for advisory problem photos
  (symptoms step, shown again on the problem step), the soil test result, transplanting and equipment log photos, the
  pickup photo, waste photos, delivery photos with the receiver's signature, and trip receipts. New upload purposes:
  `advisory-photo`, `farm-photo`, `farm-document`, `supply-photo` (any staff), `trip-receipt` (owner or manager) and
  `signature`. Deliveries keep photos (migration `20261212000000_delivery_photos`).
- **13 #15 / 14-B3 farm attendance.** `GET` and `PUT /farms/:id/attendance`: the farm's weekly-paid active workers, a
  Monday-to-Sunday week at a time; days, hours, overtime, absence; never pay. Refused for other workers, confirmed weeks
  and weeks whose payroll run is approved. Ops/Admin confirm in payroll as before. Farms → Attendance page.

Tests: photo picker (1), delivery photos and signature, `farm-attendance.int.test.ts` (2), attendance page (1).

Assumptions made in Stage 6:
- Advisory, farm and supply photos are visible to any staff (no money in them); trip receipts only to the uploader and
  managers, as receipts carry amounts.
- The signature pad is not covered by an automated test: the test browser has no canvas. **Try it on a phone.**
- A farm manager cannot change a week once confirmed; they ask the Operations Manager.

### 2026-12-03 — Stage 5 of docs/15: moving stock between places

- **13 #2 returns.** `POST /requisitions/:id/returns` makes a REQUISITION_RETURN transfer from the farm to the store it
  came from, linked to the requisition, and submits it into the normal flow. Never more than issued less what is
  already returning; expired or blocked batches refused; audited. Cancelling or short-sending a return never changes the
  requisition's issued figures. Requisition lines show `qtyReturned` and `qtyNet`. Migration
  `20261211000000_requisition_return`.
- **13 C1/C4 where else is it.** `GET /stock/where?productIds=` for any role: quantity, nearest expiry and
  `heldForCustomers` at every store and farm, plus unshared harvest for produce. Quantities only.
- **13 C2 requests.** A store could already raise a transfer from another place into itself; `GET
  /transfers?incoming=true` is the source place's queue, and the counter tile counts it.
- **13 C3 referrals.** `customer_referrals` table, `POST /referrals`, list in/out, collected / cancel, audited; hold for
  `sales.referralHoldHours` (default 24); report `sales.referrals`. Migration `20261211010000_customer_referrals`.
- **13 C5 unused inputs.** `GET /farms/:id/unused-inputs` (not used for `farms.unusedInputDays`, default 14, or
  expiring within `inventory.expiryWarnDays2`), with the requisition line to send back on; Monday job
  `farms-unused-inputs` reminds the farm manager in the app.
- **Screens:** "Where else?" sheet on the till, stock rows and advisory options (D11, B2); "Return to store" on a
  requisition (D2); source quantities on the requisition form (D13); requests waiting on my place (D12); "Inputs to use
  or send back" on the farm overview and the farm manager's dashboard (D14).

Tests: requisition returns (3), `stage5.int.test.ts` (5), web `inventory/stage5.test.tsx` (5).

Assumptions made in Stage 5:
- **Decision D-3 is open.** Store requests go through the existing transfer flow (Ops/Admin approve when the setting asks).
  A request for produce still unallocated at a farm is not turned into a harvest allocation: the farm shares it out to
  the store as today. The lookup shows that produce so the store knows to ask.
- A referral hold is a note to the other place and shows in the lookup; it does not stop that till selling the stock.
- Produce has no link to a crop, so unshared harvest is matched to a produce item by the crop name in the item's name.
- A return goes back at the farm's average cost (the normal transfer rule), which is the store's issue cost while the farm
  holds only stock from that store.
- Inputs used are charged to the farm when used (Stage 3), not on receipt, so a return does not change the farm P&L.

Needs GDAS input: `sales.referralHoldHours` (24), `farms.unusedInputDays` (14).

### 2026-12-03 — Stage 4 of docs/15: farm and pig sales

- **13 #6 payment and invoice.** Pricing a farm sale takes `amountPaid` (the whole total when left out) and
  `paymentMethod`. Any unpaid balance becomes a FARM_SALE invoice, only for a registered customer approved for credit
  and within their limit (as for pig sales). What was paid at the sale counts as the farm's cash. Sales return
  `invoiceNumber`, `invoiceStatus` and `invoiceBalance`; all money fields stay FARM_MONEY (hidden from farm managers).
  Migration `20261210000000_farm_sale_payment`.
- **13 #7 sales checked against the harvest.** `POST /farm-sales` with `harvestId` is a direct-sale share-out of that
  harvest (checked against what is left). Without one, only the Admin or Ops may record it, with a `reason` (audited).
  New report `farm.harvest-reconciliation` (13 C8): per crop cycle, harvested / to stores / to supply / sold direct /
  wasted / not accounted for, plus sales with no harvest per farm and crop. The destinations report now sums exactly.
- **13 #5 unpriced farm sales.** Dashboard attention item for Admin and Ops (count and oldest date, linking to
  `/farms/sales?status=RECORDED`); daily in-app reminder (job `farms-unpriced-sales`, 07:15) once a sale has waited
  longer than `farms.unpricedSaleAlertDays` (default 2, **Needs GDAS input**); a section in the weekly summary.
- **13 #16 pig sale void.** `POST /piggery/sales/:id/void` (Admin, reason ≥ 5): refused once money is paid on its
  invoice; closed-month checked; cancels the invoice; a voided sale counts nowhere. Migration
  `20261210010000_pig_sale_void`.
- **Screens:** sales start from a harvest (D7); pricing with paid / method / balance / invoice note (D6); the list opens
  on the linked status (D5); pig sale Void (D16); one Piggery item in the navigation (B4).
- The knowledge-base test now expects the base seed's GDAS active ingredient names (it predated that import).

Tests: farm money (4 new or rewritten), `stage4.int.test.ts` (6), web `farms/stage4.test.tsx` (7).

Assumptions made in Stage 4:
- **Decision D-1 is open**, so Admin and Ops still price farm sales (D12 unchanged).
- A sale with no harvest is allowed to the Admin and Ops with a reason, rather than removed (docs/13 #7 left the choice).
- The payment method is optional when pricing (older callers send only a price); the screen always sends it.
- The unpriced-sales reminder is in-app only; an email would need a template GDAS has not written.

Needs GDAS input: `farms.unpricedSaleAlertDays` (default 2).

### 2026-12-02 — Stage 3 of docs/15: costs missing from the P&L

- **13 #1 inputs used.** Unit P&Ls have `inputsUsed` (FARM_USE at the farm's locations at cost, net of reversals) and
  `inputsNotLinkedToCycle`; the operating result takes off inputs used; the consolidated P&L includes it and still
  reconciles. Linked to a cycle: a treatment, a nursery batch on a cycle, or a soil record on a plot while a cycle ran.
- **Automatic expenses** (`AutoExpensesService`, global with the closed-month check): APPROVED, in the caller's
  transaction, once per document and category, never for zero. Categories end in "(auto)" and have no unit types, so
  the expense form never offers them. Booked:
  - **#3 stock losses** (AUTO_STOCK): approved adjustments out, waste, expiry and damage write-offs; a count's
    shortfall; approved transit losses (receiving place's unit).
  - **#4 bad debt** (new source AUTO_BAD_DEBT): the unpaid part of a written-off invoice, in its unit.
  - **#8 price variance** (AUTO_STOCK): on cost confirmation, the part of a higher price on goods already gone; the
    rest still goes into the average cost. Dated the receipt day.
  - **#12 till shortages** (new source AUTO_CASH): when the shift is finally closed short. Cash collected now follows
    the counted cash of finished shifts. New report `sales.cash-variance-by-cashier` (Admin/Ops).
- **#11 expenses paid.** `POST /expenses/:id/mark-paid` (day, method, reference), Admin/Ops, manual or recurring
  approved expenses only, once, audited, closed-month checked; the cash position has `expensesPaid`; the list takes
  `paid=true|false`. Migrations `20261209000000_auto_expense_sources`, `20261209010000_expense_paid`.
- **Screens:** P&L "Inputs used" column and company line (14-D1); automatic expenses labelled and linked (D3); Admin
  write-off of an invoice with the bad-debt confirmation (D4, there was no write-off button before); "Mark paid" with a
  confirmation and a paid filter (D8); the shift close form shows short / over and says a shortage is booked (D9).

Tests: `auto-expenses.int.test.ts` (6), a goods-receipt price variance check, a farm inputs-used test, shared P&L
tests (3), web `stage3.test.tsx` (7).

Assumptions made in Stage 3:
- Gains are not booked anywhere (stock found by a count or an adjustment in, a cheaper confirmed price, cash over):
  **decision D-4** is pending. A count with both a shortfall and a surplus books only the shortfall.
- Recurring expenses can be marked paid (rent and utilities do move cash); only the ones the system books by itself
  cannot. docs/13 #11 lists "recurring" among the excluded; this reading keeps real bills countable.
- Bad debt is dated the write-off day; a price variance the receipt day; a till shortage the shift's business day.
- Reports a role may not run answer "not found", as before.

### 2026-12-02 — Stage 2 of docs/15: ground rules for the books

- **13 #13 closed month everywhere.** `ClosedPeriodService.assertOpen` is now a global module and is called for every
  stock movement (in `InventoryService.post`, so adjustments, write-offs, counts, transfers, receipts, issues, sales and
  returns), completing a sale or a return, recording / pricing / cancelling a farm sale, sharing out a harvest, raising a
  supply invoice, cancelling (by issue date) or writing off an invoice, creating / approving / paying a payroll run, and
  confirming a receipt's cost (by receipt date). In a closed month only the Admin goes on, with a reason (≥ 5
  characters) in the `X-Closed-Month-Reason` header (URL-encoded); each override writes a `CLOSED_MONTH_OVERRIDDEN`
  audit row. The refusal says "October 2026 is closed. …" and carries `details.closedMonth` and `canOverride`.
  **14-D10:** the web app's API client asks the Admin for the reason through one prompt in the shell
  (`ClosedMonthPrompt`) and sends the same request again; nobody else is asked.
- **13 #14 allocation date.** `HarvestAllocation.date` (migration `20261208000000_harvest_allocation_date`, old rows
  back-filled from the WAT day of `createdAt`). Today unless given; never before the harvest or in the future. Finance
  dates internal transfers at cost by it; a direct sale takes it. The share-out form has a "Day sent" field.
- **13 #10 cash by earning unit.** Cash collected follows each customer payment's allocations to the invoices' units;
  only the unallocated part stays with the place it was taken (or unattributed). The till's own cash count is unchanged.

Tests: `closed-month.int.test.ts` (7), a finance test for cash by unit, a farms test for the allocation date, a web
test for the prompt (4).

Assumptions made in Stage 2:
- Background jobs and seeds (no signed-in person) are not stopped by a closed month.
- A sale void (only held, unpaid carts) and a payroll run cancel (drafts only) are not checked: neither has reached the
  books.
- Stock documents are checked by the day the stock moves, which is the day they are approved or posted.
- Writing off an invoice is checked by today's date (the write-off day); cancelling one by its issue date.

### 2026-12-02 — Stage 1 of docs/15 (quick fixes), and the Leaf design recorded

**The design is Leaf.** On 30 Nov 2026 the screens were rebuilt from the Leaf templates in `templates/` at the owner's
request. `CLAUDE.md` now says so. **GDAS has not signed off the Leaf design.**

The 2 Dec review is in `docs/13-problems-to-solve.md` and `docs/14-ui-improvements.md`; the staged plan is
`docs/15-implementation-plan.md`. Stage 1, done today:

- 14-A7 camera scanner: waits for the sheet to open, says why after 5 s with no picture (blocked, missing, busy, plain
  http), always offers "Type the code instead", switches camera (remembered per device), offers the light, no blurred
  backdrop behind the video. The same scan button is on every product picker (counts, transfers, adjustments, receiving,
  farm forms) and the stock page. **Not yet tried on a real Android phone or iPhone** (needs the https test site).
- 14-A3 three money sums use the shared decimal helpers.
- 14-B1 the till's "Request transfer" opens the transfer form filled in (product, this store, the store with most stock);
  the lookup now returns each other store's id.
- 14-A5 each role has its own phone tabs (docs/07 §2); 14-A6 store attendants land on the counter after signing in, with a
  "My dashboard" button there.
- 14-C2 a prescription says "Not set in the knowledge base" for a missing days-before-harvest or withdrawal period.
- 14-C4 each payroll check in a run row links to the employee or to attendance.
- 14-A4 and E3 confirmations before: sending a supply invoice; approving, cancelling, paying a payroll run and sending
  payslips; approving an expense and a credit limit; closing and reopening a month; recording a pig sale and a customer
  payment. The shared confirmation's buttons no longer submit a surrounding form.

Assumptions made in Stage 1:
- The farm manager's "Treatments" tab and the supply officer's "Sourcing" and "Waste" tabs (docs/07 §2) are left out of
  the phone tab bar until they have a page of their own; the supply officer gets "Sources" instead.
- An animal prescription with no milk or egg withdrawal period says so for both, even for species with no milk or eggs:
  saying too much is safer than a silence read as "no wait".
- The weekly summary's "Send it now" has no confirmation: it goes to the Admin only, nothing leaves the business.

### 2026-11-23 — Phase 5, slice 7: every Phase 5 screen, and the acceptance journey

Servers were not started. Web: `apps/web/src/features/farms/`, `supply/`, `finance/ExpensePages.tsx`, `inventory/RequisitionPages.tsx` and
`PiggeryPages.tsx`; 21 new screen tests (web is 220 in all); farm and supply cards on the dashboard; the routes replace the two Phase 5
placeholders; the inventory tabs gain Requisitions, Issue to piggery and Expense reports. API: `farms-supply-acceptance.int.test.ts`
(11 tests). Nothing was seen in a browser.

**Screens** (the farm manager sees quantities only; the same pages show money to the Admin and Operations Manager, because the server
sends it only to them):
- **Farms** (`/farms`): overview; crop cycles (list, start, one page with stage changes, yield, **treatments** that are checked first and
  need their warnings ticked, harvests, transplanting, **Get advice** into Advisory, and the cycle's cost and profit for managers);
  tasks and the day-by-day calendar; harvests (share out to store, supply, direct sale or waste; managers set the cost; the
  **traceability sheet** with a Print button); farm sales (record, price for managers, cancel); plots; nursery (with germination counts);
  soil records; seed lots; equipment with its history.
- **Requisitions** and **Issue to piggery** under Inventory; **Expense reports** (`/finance/expenses`) for every role: no amount field for
  the farm manager, supply officer or attendant, the Admin and Operations Manager confirm, query, approve or reject.
- **Supply** (`/supply`): orders (list, new with the credit-hold message, one page with collections from sources or from the farms,
  holding, trips, waste, delivery and acceptance, delivery note PDF, and for managers prices, cost and profit, invoice, PDF and Send);
  trips (start, and cost for managers); sources (bank details for managers); paying sources.
- Reports already list every new report by role through the existing Reports page.

**Phase 5 acceptance map** (`docs/09`), each item and the test that proves it:

| Item | Test |
| --- | --- |
| Crop cycle full journey: nursery (seed FARM_USE), transplant, treatments (FARM_USE, warnings), harvest, store (HARVEST_IN at production cost), supply (own-farm sourcing), direct farm sale | `farms-supply-acceptance` "a crop cycle, from the nursery to the sale" |
| Farm manager responses contain no money; expense report has no amount; Admin confirms and approves | the same file, the expense test and "nothing the farm manager was sent in this whole journey carried money"; `farms-money` |
| Requisition approved, issued as transfer, received at farm | `farms-supply-acceptance` "a requisition…"; `requisitions` |
| Supply S1 reproduced exactly | `supply-logistics` "worked example S1" (39,250.00, 57,000.00, 17,750.00, 413.16, 9.52 %) |
| Supply to own store: SUPPLY_RECEIPT at cost per kg accepted, no invoice, excluded from revenue | `supply-logistics` (store transfer and receipt), `supply-finance` (own-store order is not invoiced) |
| Supply officer responses contain no money; weekly tracker quantities only | `supply-orders`, `farm-supply-reports` |
| Issue to Piggery posts ISSUE_TO_PIGGERY and an APPROVED piggery expense at WAC | `farms-supply-acceptance` "issue to the piggery"; `piggery-issues` |

**Not done in Phase 5** (decided, not forgotten): attendance entry for weekly farm workers (needs employees, Phase 6); invoicing a farm
sale (the optional invoice, Phase 6 finance); the purchase price variance expense after a goods-receipt cost confirmation; a piggery
requisition. **No Playwright journey was added**: the end-to-end suite needs the servers, which were not started; journey 4 and 5 in
`docs/09 §3` (farm manager, supply officer) are written as API acceptance tests instead.

Next: GDAS looks at Phase 5 in a browser and signs off acceptance, then Phase 6 (finance, payroll, attendance, dashboards).

### 2026-11-23 — Phase 5, slice 6: farm requisitions, Issue to Piggery, traceability, farm and supply reports, dashboards, digests

Servers were not started. New: `apps/api/src/inventory/requisitions.service.ts` and `piggery-issues.service.ts` (with controllers),
`requisition-sync.ts`; `apps/api/src/reports/farm-reports.ts` and `supply-reports.ts`; `apps/api/src/dashboards/farm-supply-cards.ts`;
`apps/api/src/supply/supply-digest.service.ts`; traceability in `harvests.service.ts`; request shapes in
`packages/shared/src/requisition-schemas.ts`. 30 integration tests (`requisitions`, `piggery-issues`, `farm-supply-reports`, three more
in `supply-finance`) and 3 shared unit tests. A new permission subject, `PiggeryIssue`, and a store attendant's read and issue right on
requisitions sent to their store changed the permission snapshots (reviewed; the only differences are those two).

**Farm requisitions** (`/requisitions`). A farm manager asks a store (or the central store) for items for their own farm; quantities
only. Draft, submit (it goes to the approvals inbox), then the **Admin or Operations Manager approves**, all as asked or less on some
lines, or rejects with a reason; the farm can cancel until something has been issued. The store asked then **issues** some or all of what
was approved: that creates an approved transfer of kind `REQUISITION` from the store to the farm, which the store dispatches and the farm
receives as any transfer. The requisition goes to partly issued and then issued. **A short dispatch, or a cancelled transfer, gives the
quantities back** so they can be issued again. Only the farm that asked, the store asked, the Admin and Operations Manager can see one.

**Issue to Piggery** (`/piggery-issues`). An attendant records feed and drugs leaving their own store for the piggery; it waits for the
Operations Manager or Admin (what they record themselves goes straight through). On issue the stock leaves **first expiry first at the
store's average cost**, vet drugs carry their withdrawal days on the line, and **one approved expense in the piggery unit is made for each
category** (Feed, Drugs and vaccines, Others), source `AUTO_PIGGERY_ISSUE`. **Goods bought for the piggery are issued the moment they
are received** (the goods receipt now posts the issue and the expense in the same transaction, so the receiving place nets to zero).
Costs are hidden from attendants.

**Traceability** (`GET /harvests/:id/traceability`): plot, crop cycle, seed lots sown (with what is known about them), every treatment with
product, lot, quantity, day, operator and whether the waiting period had passed by the harvest day (OK, too soon, or unknown when no
protocol gives one), and where the harvest went. No money, so it can be shown to a buyer.

**Reports** (`/reports`): six farm reports for the farm manager (own farm) and the managers: crop cycles and yield, yield by crop,
treatments, where the harvests went, nursery germination, open and late tasks; **crop cycle cost, income and profit for the Admin and
Operations Manager only**. Four supply reports: the weekly sheet (one row per collection; the price columns exist only for the managers),
waste by stage, deliveries on time and late, and cost, revenue and profit by order (managers only). Each exports to Excel like the others.

**Dashboards**: the farm manager's and supply officer's dashboards now have real cards (cycles by stage, tasks due and late, treatments
planned, equipment due, harvested and not yet shared out, requisitions; orders by stage, deliveries due, not yet sourced, kilograms
supplied, waste %), all counts and kilograms. The managers see both, plus what is waiting on them (expense reports to confirm,
collections with no price, trips with no cost, delivered orders not invoiced).

**Digest and documents**: job `supply-digest` (07:10): the supply officer is told what is due today and tomorrow and what is not sourced;
the Admin and Operations Manager what is waiting on them; once a day per person. New **delivery note PDF** (kilograms, who received, no
price; the supply officer may make it) and **supply invoice PDF** with its lines; **Send invoice** is a button a person presses
(`/supply-orders/:id/send-invoice`), it emails the PDF and records who sent it and when. The documents route is now open to every role
with reports, because each kind checks who may ask and a document is only given back to whoever asked (or a manager).

**Decisions beyond the spec** (GDAS to review)
- A requisition is for a farm; a requisition for the piggery waits (the piggery is served by Issue to Piggery directly).
- Piggery issues are costed at the store's **average cost** (as the spec says) rather than each batch's own cost.
- A cost confirmation on a goods receipt that went straight to the piggery changes stock value only; it does not change the expense
  already made (the purchase price variance expense belongs with the finance work in Phase 6).
- The weekly supply sheet lists collections (the spec's table), so its totals are collected, waste and good kilograms; delivered
  kilograms are in the deliveries report.
- Attendance entry for weekly farm workers is not built: it needs employees (Phase 6).

Next: slice 7, every Phase 5 screen, then acceptance against `docs/09`.

### 2026-11-23 — Phase 5, slice 5: supply (sources, orders, sourcing, trips, waste, delivery, invoice, paying sources)

Servers were not started. New `apps/api/src/supply/`: `supply-sources.service.ts`, `supply-orders.service.ts` (orders and sourcing),
`supply-logistics.service.ts` (holding, trips, waste, delivery, store transfer), `supply-finance.service.ts` (invoice, paying sources),
`supply-result.ts` (the S1 arithmetic over loaded data), one controller; request shapes in `packages/shared/src/supply-schemas.ts`;
32 integration tests (`supply-orders`, `supply-logistics`, `supply-finance`) and 6 shared unit tests. Changes outside supply:
`TransfersService.receive` books a store transfer as `HARVEST_IN` (harvest) or `SUPPLY_RECEIPT` (supply) at the cost on the line and
books no transit loss for either kind; `ReceivablesService` keeps a supply order in step with its invoice (paid, part paid, cancelled).

**The supply officer works in kilograms; every price, cost, total, profit and bank detail is removed from their responses** (a test
walks every response). **Sources**: the two farms are sources already; the officer adds outside ones, the Admin and Operations Manager
add the bank account (stored encrypted). **Orders**: to an outside buyer (a customer marked as a supply buyer) or to our own store;
lines are produce items in kilograms; a buyer whose credit is paused, or whose estimated order (last price charged to them, otherwise
the store price) would pass their limit, is on **credit hold**: the officer is only told "credit hold, ask the Admin", the Admin and
Operations Manager see the figure and can override. Change an order until produce is collected, cancel it before it goes out.
**Sourcing**: collections from outside sources with pickup waste (good kilograms = collected less waste; the order becomes sourced when
they cover what was asked, or when the officer says sourcing is done), or **produce a farm set aside for supply** (listed under
"available from farms"; costed at the farm's production cost, never paid for). A collection recorded by mistake is removed with a reason
until it has been paid for.
**Holding, trips and waste**: produce may be held overnight at the supply holding place (`SUPPLY_RECEIPT` at its cost, `TRANSFER_OUT`
when it goes out on a trip, `WASTE` for holding waste). A trip carries kilograms per order line; dispatching it moves the order to
dispatched. The Admin or Operations Manager enters the trip cost and shares it **by dispatched weight, equally or by amounts that must
add up**. Waste on the road is recorded while the order is out; above `supply.wasteAlertPct` (10 %) the Admin and Operations Manager are
told once.
**Delivery**: delivered and rejected kilograms per line, who received it, signature; accepted is worked out. An order to our own store
creates a `SUPPLY_TO_STORE` transfer already dispatched, at the cost per kilogram accepted; the Admin or Operations Manager may set the
cost until the store receives it.
**Costing** (Admin and Operations Manager): the order shows its cost, waste and, for a buyer, revenue and profit. **Worked example S1 is
a test and comes out exactly**: cost 39,250.00, revenue 57,000.00, profit 17,750.00, 413.16 a kilogram accepted, waste 9.52 %.
**Money**: the Admin or Operations Manager prices the lines, then **invoices** the delivered order (an invoice of the supply unit for
accepted kilograms times price; refused with nothing accepted or no prices); it is paid through the buyer's ordinary payments, which
move the order to paid; cancelling the invoice releases the order to be invoiced again. **Paying sources**: payables per source (priced
collections not yet paid in full, oldest first); a payment goes to named collections or the oldest first, never more than is owed; a
collection that has been paid for cannot be repriced or removed.

**Decisions beyond the spec** (GDAS to review)
- A buyer who pays cash (no credit) is never held; "paused" always holds. The estimate for the hold uses the store price per kilogram
  when the buyer has never been priced.
- Waste at pickup is recorded on the collection and rejects on the delivery; the waste endpoint takes only transit and holding waste,
  so nothing is counted twice.
- Holding stock is valued at the cost of what was collected for the line so far (nothing, where a price is still to be entered).
- A delivery ends the order's journey: kilograms dispatched but neither delivered nor recorded as waste are simply not accepted.
  Later trips for the rest of an order are supported while it is still dispatched, but there is no "deliver part now, part later".
- An invoice is issued at once (it has no draft stage in the receivables module); sending it by email as a PDF is slice 6.

Not done in this slice (moved to slice 6): delivery note PDF (no prices), supply invoice PDF and the Send button, the supply officer's
daily deliveries digest, the Admin and Operations Manager's missing-price, missing-trip-cost and not-yet-invoiced digests, and the
weekly supply tracker report.

Next: slice 6, farm requisitions end to end, Issue to Piggery and its automatic expense, traceability, farm and supply reports and
dashboards, the jobs and digests (attendance waits for Phase 6 employees).

### 2026-11-23 — Phase 5, slice 4: expense reports, harvests and how they are shared out, farm sales and pricing

Servers were not started. New: `apps/api/src/finance/` (`expenses.service.ts`, controller, `FinanceModule`), and in `apps/api/src/farms/`
`harvests.service.ts`, `farm-sales.service.ts`, `cycle-cost.service.ts`, `harvests.controller.ts`; request shapes in
`packages/shared/src/farm-money-schemas.ts`; `farmSaleTotals` in the farm calculations; 23 integration tests
(`farms-money.int.test.ts`) and 7 shared unit tests. One change outside the farms: `TransfersService.receive` (below).

**Expense reports** (`/expenses`, `/expenses/categories`). A farm manager, store attendant or supply officer reports an expense
with a date, category, what it was for and receipts, **and no amount** (sending an amount, vendor or unit is refused). It is placed
at their own place (or a crop cycle or plot at their own farm); the category must be one used by that kind of unit. The Admin and
Operations Manager are told in-app. They **confirm** the amount, or **query** it (the reporter answers by editing, which sends it
back to waiting). Approval uses the existing approvals module: **up to `finance.expenseApprovalThreshold` the Operations Manager or
Admin approves, above it only the Admin; nobody approves what they reported themselves** except the Admin. The Admin confirming an
amount is also the approval; what the Admin enters with an amount is approved at once; what the Operations Manager enters with an
amount goes to the Admin. A same-amount, same-vendor, same-unit entry within a week is flagged before saving. A reporter lists and
opens only their own reports, and **the amount never reaches anyone but the Admin and Operations Manager**. The Admin edits the
category list. Every step is audited.

**Harvests** (`/crop-cycles/:id/harvests`, `/harvests`). Recorded on a growing or harvesting cycle (the first moves it to
harvesting), not dated in the future or before the cycle began. **Sharing out** (`/harvests/:id/allocations`): the marketable part
goes to a store, to supply, to a direct sale, or to waste, never more than was harvested (two people sharing the same harvest are
taken one after the other).
- **To a store**: a transfer of kind `HARVEST_TO_STORE` is created already dispatched, from the farm to the store, for the chosen
  produce item, **valued at the farm's running production cost per kilogram** (approved expenses on the cycle, or its plot within
  its dates, plus the cost of the stock used on it, over everything marketable harvested to date). No farm stock moves. When the
  store **receives** it, the stock comes in as `HARVEST_IN` at that cost. A short delivery books **no transit loss** (the produce was
  never in stock).
- **To supply**: recorded with its cost, ready for slice 5 to link to sourcing. **Direct sale**: creates a farm sale recorded with the
  buyer. **Waste**: counted.
- With no cost recorded yet the cost is zero and flagged `costPending`; the Admin or Operations Manager can **set the cost** before
  the store receives it (or, for supply, before a supply order takes it). Nothing is revalued afterwards: a later harvest is costed at
  the new running figure and earlier allocations keep theirs.
- A farm manager sees quantities only: unit cost, value and the pending flag are removed for them.

**Farm sales** (`/farm-sales`). The farm manager records the sale (buyer, quantity, market, agent) with no price; the Admin or
Operations Manager **prices it** and the total and what is left after the agent's fee and transport are **worked out** (price can be
corrected, audited, until an invoice exists). A farm manager can cancel an unpriced sale of their own; a priced one only the Admin or
Operations Manager; a sale that came from a harvest cannot be cancelled on its own.

**Cycle money** (`GET /crop-cycles/:id/money`, Admin and Operations Manager only): cost (expenses and stock used), income (sales after
agent and transport, plus produce moved to stores and supply at cost, decision D15), production cost per kg, profit and per hectare.

**Decisions beyond the spec** (GDAS to review)
- The status `CONFIRMED` is never left standing: confirming goes straight to waiting-for-approval (Operations Manager) or approved
  (Admin).
- An approval's requester is the person who reported the expense, so the Operations Manager who confirms a manager's report may
  approve it within the limit; an Operations Manager's own entry always goes to the Admin.
- Stock used on a cycle for its cost is: treatments, nursery seed and soil applications on its plot between its dates. If a plot
  carries two cycles at once, soil applications are counted for both.
- A direct sale from a harvest is dated the day it is shared out. An allocation, once made, is not undone (a mistake is a stock
  correction at the store, or a cost override before receipt).
- A farm sale is not invoiced yet (the optional invoice arrives with Phase 6 finance).

Next: slice 5, supply (sources, orders, sourcing, prices, trips and cost sharing, waste, delivery acceptance, own-store receipt,
holding, invoice and send, source payments).

### 2026-11-23 — Phase 5, slice 3: treatments, advice from a crop cycle, equipment, tasks, the calendar and the morning digest

Servers were not started (the project's own Postgres on 5433 had stopped by itself; it was brought back with
`scripts/local/services.ps1 start` to run the tests). New in `apps/api/src/farms/`: `treatments.service.ts`, `equipment.service.ts`,
`tasks.service.ts` (tasks and the calendar), `farm-digest.service.ts`; request shapes in `packages/shared`; 28 integration tests
in `farms-activity.int.test.ts`, 7 more shared unit tests. Everything is quantities and activities: no cost, price or amount
appears in any response (the test walks them).

**Treatments** (`/crop-cycles/:id/treatments`, `/treatments`)
- A treatment is **done** (the product leaves the farm's stock as `FARM_USE`, in the same transaction, first-expiry lot unless one
  is named) or **planned** (nothing moves; a task appears on the calendar). Quantity is **knapsacks times the dose, converted to
  the product's own unit** (30 ml times 10 knapsacks is 0.3 litres of a product kept in litres), or typed when there is no dose.
- `POST .../treatments/check` shows the quantity and warnings without saving anything. The warnings are the Advisory rules, reused:
  waiting period against the cycle's expected harvest, the most applications in a season, rotation of the way the product
  works, products that must not be mixed on the same day, restricted product, near expiry, out of stock. Each warning that needs
  a tick has to be ticked or the record is refused; the ticks are stored with who and when.
- **A restricted product can be planned by a farm manager but only an Admin records it as done** (decisions log D24).
- Done: a plan is completed (what was really used replaces the plan; the task finishes), cancelled with a reason (nothing to put
  back), and a treatment done in error is **voided by the Admin or Operations Manager** with a reason: its stock comes back by a
  reversing movement and it stops counting toward the season.
- Closed or abandoned cycles take no treatments; a farm manager can only reach their own farm's cycles (other farms are "not found").

**Advice from a crop cycle**: `POST /crop-cycles/:id/advice` starts a farm-mode consultation prefilled from the cycle (crop,
variety, the plot's area, expected harvest) and the advisor carries on in Advisory. A consultation that names a crop cycle must be
at that farm and for that crop. For a farm consultation the rotation and maximum-applications rules now read **the treatments done
on the cycle** (`PriorUseService.forCycle`); a plan has used nothing, and a voided treatment does not count.

**Equipment** (`/equipment`, `/equipment/:id/logs`): register at a farm, list, edit; logs for cleaning, service, breakdown, repair.
A service sets the last service day (never moves it back); a breakdown puts it under repair, a repair puts it back to work;
retired equipment takes no logs. **Next service due is worked out** from the last service and the interval. A repair's cost is an
expense report (slice 4), so the log has no amount and refuses one.

**Tasks and the calendar** (`/farm-tasks`, `/farm-calendar`): tasks with an assignee who works at the farm (or a typed name), and
repeating tasks (every N days until a last day): marking one done makes the next. A task that comes from a planned treatment is
finished or cancelled through the treatment. The calendar lists, for up to about three months, tasks, planned and done
treatments, nursery batches waiting to be transplanted, expected harvests of cycles still going and equipment service due, oldest
first, with late ones marked; a plan appears once.

**Morning digest** (job `farms-task-digest`, 07:00, runnable from the Jobs screen; template `task.farm_digest`): the farm's
manager (or every farm manager at its store when none is named) gets the tasks due today or late and the equipment due for
service, once per person per farm per day. The email follows each person's notification choices.

**Decisions beyond the spec** (GDAS to review)
- Waiting period and the most applications come from the **active protocols for that product on that crop**; with several the
  most careful figure is used. A product with no protocol has no such check.
- A restricted product is recorded as done only by an Admin (not the Operations Manager), as for prescriptions.
- A treatment's time is its day (business date); a treatment can be planned for today or later, and done on any day up to today.
- A farm manager can register equipment and tasks at their own farm, and plan, record, complete and cancel treatments; voiding a
  done treatment is for the Admin and Operations Manager.
- A task cannot be dated in the past.

Next: slice 4, expense reports (submitted without an amount, then confirmed, queried or approved), harvests and their allocations
(including the store transfer at production cost), and farm sale pricing.

### 2026-11-23 — Phase 5, slice 2: farms, plots, crop cycles, soil, the nursery and transplanting

Servers were not started. `apps/api/src/farms/` (`farms.service.ts`, `cycles.service.ts`, one controller), 19 integration tests, plus the
cycle lifecycle and the request shapes in `packages/shared` (2 more unit tests).

**Who**: the Admin and Operations Manager see and run both farms; **a farm manager sees only the farm whose store they are assigned
to** (another farm is "not found", not "forbidden"); store and supply staff are refused. Setting up a farm and its plots is for the
Admin and Operations Manager (the service enforces this, since a farm manager may reach the routes). Nothing a farm manager can get
carries money: the test walks the whole response of a cycle and a soil record looking for any cost, price, amount, profit, margin,
revenue, income or fee, and finds none.

**What it does** (`/api/v1`)
- **Farms and plots**: list, get, edit a farm (size, water source, manager); add and edit plots (codes are upper-cased and unique on the
  farm; area above zero; a plot with a crop growing cannot be retired). New import template **`plots`** (Admin and Operations Manager;
  a farm is named by unit code, store code or name; re-running changes nothing).
- **Crop cycles** (`/crop-cycles`): start (numbered `CC-YYYY-NNNNNN`) on a plot, **one crop at a time on a plot unless the plot is set up
  for more** (the plot row is locked so two people cannot both start one), edit against a version, and move along
  planned, nursery, growing, harvesting, closed; abandoning needs a reason; a finished cycle is frozen. The detail shows what has been
  recorded on it and its yield so far (marketable, waste, per hectare, waste %), in quantities only.
- **Soil records**: an observation with the fertilizer or amendment put on; each application leaves the farm's stock (`FARM_USE`) in the
  same transaction, so a record can never exist without the stock having left and a short stock refuses the whole record.
- **Nursery**: a sowing takes its seed (a product in the Seeds category, a named lot or first expiry first) out of the farm's stock and
  starts a planned cycle's nursery stage; germination is recorded as a count and the **percentage is worked out, never typed**.
- **Transplanting**: plants in all are beds times plants per bed; the first one starts the cycle growing.
- **Seed lots**: `GET /seed-lots` lists the seed on hand where the person works, with purity, germination rate, test date, source and the
  rest; `PATCH /batches/:id/seed-attributes` records them (only a lot of seed; a farm manager only a lot held at their own farm).
- Every create and change is audited.

**Decisions beyond the spec** (GDAS to review)
- A farm manager may start crop cycles and record soil, nursery and transplanting at their farm; they do not set up plots.
- Creating a nursery batch for a planned cycle moves the cycle to nursery; the first transplanting moves a planned or nursery cycle to
  growing. Moving by hand is also allowed (growing is reachable from planned).
- A cycle's yield uses the area of its one plot (a cycle belongs to one plot).
- A nursery batch is not edited once sown except to record germination, its cycle, the transplant date and notes.

Next: slice 3, treatments (planned and done, with the Advisory warnings), equipment and logs, tasks and the calendar.

### 2026-11-23 — Phase 5, slice 1: farm, expense and supply tables, the seed, and the calculations

Phase 5 started at the owner's request, as Phases 2 to 4 were, before any of Phases 1 to 4 has been accepted by GDAS. Servers were not
started.

**Tables** (migration `20261204000000_phase5_farms_supply`, applied to the development database): `farms`, `plots`, `crop_cycles`,
`soil_records`, `soil_applications`, `nursery_batches`, `transplanting`, `treatments`, `equipment`, `equipment_logs`, `harvests`,
`harvest_allocations`, `farm_sales`, `farm_tasks`; `expense_categories`, `expenses`; `supply_sources`, `supply_orders`,
`supply_order_lines`, `supply_sourcings`, `delivery_trips`, `trip_orders`, `supply_waste`, `delivery_acceptances`, `source_payments`,
`source_payment_allocations`. Where the database can hold a rule, it does (18 integration tests prove each by name): a plot has an area,
a cycle cannot end before it starts and a finished one says when it closed, germination cannot exceed what was sown, the total
planted is beds times plants per bed, a planned treatment has a date and a done one used something, a store allocation names the store,
a farm sale has a buyer and the manager's record carries no price while a priced one carries who set it, **an expense reported by a
manager has no amount, and a confirmed or approved one has an amount and says who**, an order to an outside buyer names the buyer
and may be invoiced while one to our own store names the store and can have no invoice, accepted kilograms are delivered less
rejected, pickup waste is part of what was collected, and no quantity or payment is negative or zero where that makes no sense.

**Seed** (production-safe, idempotent): the two farms with their stores, each also a supply source of type OWN_FARM, and the 21
expense categories with the kinds of unit they apply to (`TODO(GDAS)`: confirm which categories each kind of unit should be offered).

**Calculations** (`packages/shared/src/calc/farms.ts` and `supply.ts`, 19 unit tests written first from the worked examples):
- **S1** reproduced exactly: total cost ₦39,250, revenue ₦57,000, profit ₦17,750, cost per kg accepted ₦413.16 (stock would arrive at
  ₦413.1579), waste 9.52%, with the trip's ₦6,000 shared 100/150 as ₦4,000.
- Trip cost shared by weight, equally or by hand; the shares always add up to the cost to the kobo (the last takes the remainder);
  by hand they must add up or it is refused.
- An order to our own store has no revenue or profit; a buyer who rejects everything leaves a loss and no cost per kilogram.
- Yield per hectare and waste %, germination % (stored to four decimals, never typed), total plants, kilograms of product a treatment uses,
  the production cost per kg of §16 (cost to date over everything harvested to date; nothing spent yet is zero and flagged "cost
  pending"), what an allocation is worth, whether a harvest is over-allocated, cycle profit and per hectare, equipment service due,
  and the next date of a repeating task.

**Decisions beyond the spec** (GDAS to review)
- Delivery cost is shared by the kilograms each order carried on the trip, stored on the trip's link to the order (`TripOrder.dispatchedKg`,
  a column the data model did not list).
- Waste is pickup, transit, holding and what the buyer rejected, as a percentage of what was collected (S1 gives 9.52%).
- One active cycle per plot (unless the plot allows more) will be enforced in the service, because it depends on the plot's setting.
- Attendance for weekly-paid farm workers needs employees, which arrive with payroll in Phase 6, so it is not in the Phase 5 slices.

Next: slice 2, the farm structure API.

### 2026-11-23 — Phase 4, slice 7: the screens, and the acceptance run

Servers were not started and nothing was run in a browser. The screens are tested with the real components against a faked API
(31 tests), and against the real API with a contract test that checks every field they read (5 tests, including that a farm manager
is sent no selling prices and a prescription carries none).

**Where things are** (`apps/web/src/features/advisory/`, route `/advisory`, a tab strip per role)
- **Overview**: follow-ups due, the review queue count for editors, your open consultations, a New consultation button.
- **Consultation stepper** (`/advisory/consultations/:id`, five steps): details (crop and farm size or animals; customer; planned harvest) →
  symptoms (search, tick, free text, severity, spread) → problem (ranked suggestions with a percentage, or search for any problem for the
  crop; "these are suggestions, you decide") → options (ranked cards: dose in words, stock here and elsewhere, substitutes, price of
  the treatment, warnings; tick the ones to prescribe, change applications, packs and wording) → prescription (every WARNING has a
  tick before it can be saved; a restricted product says it goes to the Admin). The dose is never worked out on the screen: the
  server does it, and changes are sent to the server. Close without a prescription, or cancel, ask for a reason. A repeat-problem note
  shows when the customer was treated for the same problem lately.
- **Prescriptions**: the list, and the page for one: dose in words, bought against prescribed per line, issue, confirm (Admin),
  print or download the PDF, email, add to cart (goes to the till), cancel.
- **Follow-ups**: late, due today, due this week, done, skipped; ring the customer, record the outcome or skip with a reason.
- **Knowledge base**: protocols (list with overdue and restricted marks; the editor with an example calculation that updates as figures are
  typed, using the server's calculations; earlier versions; outcomes; mark reviewed; "something looks wrong"), problems (hosts, symptoms
  with strengths 1 to 5), symptoms, crops and stages, animals and classes, ingredients with their group, and pairs never to mix.
  Advisors read all of it; only the Admin and Operations Manager change it. Demonstration rows are marked "DEMO: not for use" everywhere.
- **Review queue** (editors): protocols past their review date and flags waiting, to mark reviewed or answer. **Import** (editors,
  Operations Manager too): the eight knowledge base templates, using the same upload, preview and commit screen as Settings.
- **Reports** need no new screen: the advisory reports appear in the Reports page for the roles that may run them. **Dashboard**: the
  advisory card and attention items.

**Not done**
- **Farm mode screens.** The API supports a consultation at a farm (no customer, stock read at the farm) and the stepper opens one, but
  the "Get advice" button on a crop cycle and recording the result as a treatment belong to the Farms phase (Phase 5), as planned.
- **A Playwright end-to-end spec** for the advisory journey was not written, because it needs the servers running. Do it with the first
  browser run.
- **Nothing here has been seen in a browser** at phone or tablet width. The layout follows the other screens' patterns.

**Phase 4 acceptance** (`docs/09`), each line against the tests that prove it. GDAS still has to run its own acceptance on real content.

| Acceptance item | Proved by |
|---|---|
| Knowledge base import validates and commits; protocol edit creates revision | `kb-imports.int.test.ts` (7), `knowledge-base.int.test.ts` (revisions) |
| Symptom match per M1; manual problem pick available | `advisory-acceptance.int.test.ts` (M1 = 80%), `consultations.int.test.ts` (manual confirm), stepper tests |
| Options ranked per §11.4; out-of-stock option shows other store stock and in-stock substitutes | `options.test.ts`, `consultations.int.test.ts`, stepper test |
| Dose results per D-C1, D-C2, D-A1 | `advisory-acceptance.int.test.ts` (all three through the API), shared calculation tests |
| Warnings (pre-harvest, rotation, maximum applications, do-not-mix) appear and require acknowledgement | `prescriptions.int.test.ts`, stepper test (cannot save until ticked) |
| Restricted product needs the Admin before issue and before the sale completes | `prescriptions.int.test.ts` (held, confirm, refuse, sale blocked), stepper and prescription page tests |
| Prescription PDF, email, add to cart; linked to the sale; follow-up created and recorded | `prescriptions.int.test.ts`, `follow-ups.int.test.ts`, prescription and follow-up page tests |
| Production seed contains zero demo rows; demo rows labelled in the UI | `knowledge-base.int.test.ts` (base seed is empty of advisory content), "DEMO: not for use" badges (tests) |

Next: GDAS enters or imports its real knowledge base and tries Phase 4 with the demo logins (the demo content loads with
`pnpm --filter @gdas/api db:seed:demo:advisory`); the first browser run, including the Playwright spec; then Phase 5.

### 2026-11-23 — Phase 4, slice 6: follow-ups, outcomes, the repeat-problem hint and the advisory reports

Servers were not started. Migration `20261203000000_phase4_follow_ups` (applied to the development database) adds `follow_ups`, one per
issued prescription (existing issued prescriptions get theirs), with the rule in the database: a follow-up still due has no outcome and
nobody recorded it, a finished one says what happened, who recorded it and when, and a skipped one says why.

**Follow-ups** (`follow-ups.service.ts`, `/api/v1/advisory/follow-ups`)
- Issuing a prescription creates its follow-up, due on the date asked for. `GET ?due=today|week|overdue` lists those still due (today means
  due today or late, week due within seven days or late, overdue late); `?status=` and `?customerId=` filter, so the till can show a returning
  customer's open ones first. Advisors see those at their own places; Admin and Operations Manager see all; farm managers can read theirs.
- `POST :id/record {outcome, notes?}` (resolved, improved, no change, worse) records once, with who and when; `POST :id/skip {reason}` closes
  one that cannot be done. Cancelling a prescription skips its follow-up. Both are audited.
- **Daily reminder**: the new job `advisory-follow-up-scan` (06:30, also "Run now") puts one bell message per advisor per store per day: how
  many are due and how many late. A second run, or a second worker, tells nobody twice.

**Outcomes per protocol**: the protocol view (`GET advisory/protocols/:id`) now carries `outcomes`: prescribed, resolved, improved, no change,
worse, skipped, outcomes recorded, and the percentages (the rule is `outcomeRates` in the shared calculations, with unit tests). Percentages
are of outcomes recorded; nothing recorded shows no percentage, not 0%. An outcome belongs to the whole prescription, so every product on it
shares it.

**Repeat problem**: a consultation carries `repeatProblem` once its problem is confirmed (on the `get` and on the confirm response):
"Same problem treated on 12 Nov 2026 with Spray A." when the same customer was prescribed something for the same problem within
`advisory.repeatProblemWindowDays` (30). A hint, never a block.

**Reports** (under `/api/v1/reports`, with Excel export like the others): `advisory.problems` (most common first, with last seven days against
the average of the four weeks before, for stocking), `advisory.products` (prescribed and how much was bought afterwards),
`advisory.conversion` (by place: consultations, prescriptions, how many led to a completed sale, the sales at selling prices),
`advisory.outcomes` and `advisory.review` (protocols overdue and open flags; managers only). Attendants run the first three for their own
store only; farm managers none.

**Dashboards**: Admin and Operations Manager get an advisory card (consultations, conversion, top problems with trend, follow-ups due and
late, protocols overdue for review, open flags) and attention items for late follow-ups, overdue reviews and open flags. An advisor at a
store gets their store's follow-ups due this week and late, and their five latest prescriptions.

**Decisions beyond the spec** (GDAS to review)
- A follow-up is recorded once and not before it can be done; there is no way to change a recorded outcome (a wrong one would need a note
  to the Admin). Say if you want corrections.
- The trend compares the last seven days with a weekly average of the 28 days before them; "Up" means strictly more.
- A consultation counts in the reports on the day it was started and a prescription on the day it was issued (Lagos time); cancelled
  consultations do not count.
- "Led to a sale" means at least one completed sale is linked to the prescription (a return does not undo it).

Next: slice 7, all the Phase 4 screens (knowledge base, imports, consultation stepper, prescription, follow-ups, reports, farm mode hooks) and
the Phase 4 acceptance run.

### 2026-11-23 — Phase 4, slice 5: prescriptions

Servers were not started. Migration `20261202000000_phase4_prescriptions` (applied to the development database) adds `prescriptions`
and `prescription_lines` and gives `sales.prescriptionId` and `sale_lines.prescriptionLineId` (plain text until now) real foreign keys.
The database holds the rules: only an issued prescription has a number, issue date and issuer; one that needs an Admin cannot be issued
unconfirmed; a cancelled one says who, when and why; lines have rounds, packs and quantities above zero; and **once issued, its lines
and its number, date, issuer and safety wording cannot be changed or removed (triggers)**.

**The flow, under `/api/v1/advisory`** (`prescriptions.service.ts`)
- `POST consultations/:id/prescription-preview` and `POST consultations/:id/prescription`: the advisor sends only which protocols,
  optionally the pack, rounds, packs to buy and wording. **The server works every dose out again** from the knowledge base and the stock
  now. The preview lists each warning and which need a tick; saving without a tick for every WARNING is refused with the list of what is
  missing. A do-not-mix pair across two lines adds a warning to both. Writing again replaces the draft.
- **Restricted products** (CRITICAL): the prescription becomes `AWAITING_CONFIRMATION` and an Admin gets a `RESTRICTED_PRODUCT` approval
  (in the approvals inbox, or `POST prescriptions/:id/confirm-restricted`). It cannot be issued or put in a cart until confirmed. Refused:
  it is cancelled with the Admin's reason and the consultation stays open for a new one. An Admin who writes one confirms it in the
  same step. A sale linked to a prescription that is waiting, or cancelled, cannot be completed (the sale's own restricted-product
  approval is unchanged and still applies).
- `POST prescriptions/:id/issue`: numbers it `RX-YYYY-NNNNNN`, closes the consultation as prescribed, copies the safety wording, and keeps a
  snapshot of each protocol (all dose and safety fields, version, the dose worked out). Editing the protocol later does not change it.
  Follow-up date: the advisor's, else the shortest protocol interval, else `advisory.defaultFollowUpDays`; never in the past.
- `GET prescriptions/:id/pdf` (asks the worker; poll `/documents/:id`), `POST prescriptions/:id/email` (a person's decision; template
  `prescription.send`; records when), `POST prescriptions/:id/cancel` (not once something has been sold), `GET prescriptions` and `:id`.
  The PDF carries the problem, the crop or animal details, each product's dose in plain words, instructions, cautions, follow-up date and
  the safety statements, and **no prices**. Development demo content prints a "DEMO – NOT FOR USE" banner.
- `POST prescriptions/:id/to-cart`: a held cart at this store for the prescription's customer, with each line at its default pack and
  linked back to the prescription line. Calling it again returns the open cart (another cashier's open cart is refused), after a partial
  purchase it holds only what is left, and when everything is bought it says so. The till can rebuild the cart without losing the link
  (lines are re-linked by product).
- **Purchased against prescribed** is read from completed sales that point at each line: packs purchased and packs remaining per line,
  and NONE, PARTIAL or ALL for the prescription.
- Every draft, redraft, confirmation, refusal, issue, cancel, email and cart is audited.

**Also done here**: `PriorUseService` now reads the customer's issued prescriptions for the same crop or species, so `ROTATION_SAME_MOA`
(same scheme and group as anything prescribed within `advisory.rotationWindowDays`) and `MAX_APPLICATIONS` (rounds added up within
`advisory.applicationsWindowDays`) fire through the API, tested end to end. A farm consultation has no prescription (it is recorded as
a treatment in the Farms phase), so farm history is still to come.

**Decisions beyond the spec** (GDAS to review the first two)
- New setting `advisory.applicationsWindowDays` = 120: how far back earlier prescriptions count towards the maximum applications per
  season (the spec says "season" without a length). `TODO(GDAS)`.
- The safety statements are settings (`advisory.safetyStatement`, `advisory.animalSafetyStatement`) with the wording in `advisory.md` §8,
  copied onto each prescription when issued. They are editable by the Admin like any setting. `TODO(GDAS)`: confirm the wording.
- A prescription of a refused restricted product is cancelled, and the same record is reused if the advisor writes another for that consultation.
- Maximum applications are counted per product (the spec also says "or same AI"; counting by active ingredient can be added if wanted).
- The advisor may buy fewer or more packs than the dose needs; the dose result is kept beside what was chosen.
- No prices are printed on a prescription.
- Follow-up rows, outcomes and the repeat-problem flag are slice 6; the prescription already carries the follow-up date they will use.

Next: slice 6, follow-ups, outcomes, outcome statistics per protocol and the advisory reports.

### 2026-11-23 — Phase 4, slice 4: the consultation API

Servers were not started. Migration `20261201000000_phase4_consultations` (applied to the development database) adds the
`consultations` table with its rules in the database: a crop consultation has a crop and no animal details and an animal one the
reverse, a farm size has its unit and a plot its size, sizes and counts above zero, spread 0 to 100, and a consultation closed or
cancelled says why. Numbers `CON-YYYY-NNNNNN` come from the existing `consultation` sequence.

**The flow, under `/api/v1/advisory/consultations`** (`consultations.service.ts`): start (`POST`), edit (`PATCH`, against a version),
list and get, `match-problems`, `confirm-problem`, `options`, `close` (with a reason), `cancel`. Also `POST /advisory/calc/dose`, the
stateless calculator named in `docs/06` (the same as the protocol editor's preview).
- **Who.** Advisors (and Admin and Operations Manager) may use it. A store attendant or farm manager works only at their own places:
  starting one elsewhere is refused, and one at another place is reported as not found. A non-advisor and the supply officer are refused.
- **Matching** (docs/05 §11.1) sits behind a `ProblemMatcher` interface with the rule-based implementation, so an AI matcher can be
  added later and still only suggest. It offers only active problems that list this crop or species; the symptoms ticked and what was
  suggested are saved on the consultation. The advisor may confirm any active problem for the host, suggested or not. Production never
  offers `isDemo` problems or protocols.
- **Options** (§11.2 to §11.5, built by pure, unit-tested functions in `options.ts`): every active protocol for the confirmed problem and
  host whose stage (or animal class) fits and whose product is active, each with the dose for this farm or group (D-C1 and D-A1 pass
  through the API), the stock at this place and at other places, substitutes (other active inputs with exactly the same ingredients,
  in stock here, that are not already options), the pack and treatment price at selling price, and the warnings. Ranked by the exact
  §11.4 tuple. A protocol whose dose cannot be worked out (for example a dose per kilogram with no weight entered) is listed under
  `skipped` with the reason, and the others are still returned.
- **Farm mode.** A consultation at a farm location has no customer and reads stock at the farm. Farm managers do not see
  `packPrice` or `treatmentPrice` (route-level selling-price class, D12); store roles do.
- Every start, edit, match, confirmation, close and cancel is audited.

**Not yet possible, by design (slice 5 fills it)**: the rotation warning (`ROTATION_SAME_MOA`) and the maximum-applications warning
(`MAX_APPLICATIONS`) look at what the customer has already been prescribed, and no prescription exists until slice 5.
`PriorUseService` returns no history for now (marked `TODO(slice 5)`), so neither warning can fire through the API yet; the rules
themselves are tested in `options.test.ts` with history supplied. The same applies to the "same problem treated on {date}" flag on a
repeat visit (slice 6), and to rotation and maximum applications from farm treatment history (Farms phase). `farmId` and
`cropCycleId` are stored as plain text until the Farms tables exist.

**Decisions beyond the spec** (GDAS to review)
- Choosing no stage (or class) rules nothing out: protocols for named stages are still offered, marked as not stage-specific.
- A withdrawal period not on the protocol falls back to the product's own (docs/05 §11.3). The earliest sale date warned about is the
  latest of meat, milk and eggs.
- Matching or confirming a problem increases the consultation's version, so an advisor who edits details in another window is told
  to reload rather than overwrite.
- Substitutes leave out products that are already shown as options, to avoid listing a product twice.
- The consultation's place must be a store or a farm.

Next: slice 5, prescriptions (acknowledgements, Admin confirmation for restricted products, PDF and email, add to cart, purchased
versus prescribed), which also supplies the history for the two warnings above.

### 2026-11-23 — Phase 4, slice 3: knowledge base imports and development-only demo content

Servers were not started. Tested on its own database (7 integration tests; the existing imports tests still pass).

**Imports** (`apps/api/src/imports/kb-imports.ts`, registered with the others; Admin and Operations Manager only): the eight
templates from `docs/08`: `kb-crops`, `kb-species`, `kb-active-ingredients`, `kb-product-ingredients`, `kb-problems`,
`kb-symptoms`, `kb-protocols`, `kb-do-not-mix`. Each has a downloadable template, a preview with row-level errors, an
all-or-nothing commit, and is idempotent (a second run of the same file skips every row).
- Imports **add and update; they never remove** (a stage, class, host or symptom link is removed on its own page, where the protocols
  that depend on it are visible). Imported rows are real content, so `isDemo` is never set by an import.
- `kb-protocols` applies the same rules as the API: the shared field rules, the problem lists that host, stages and classes
  belong to it, the product is an active farm input, every dose unit converts to the product's unit, a source reference and a
  review date (not in the future) are required. The review date sets the next review (`advisory.protocolReviewMonths`).
  Re-importing a changed row is a new version with a revision ("Changed by an import"); a row identical but for a newer review
  date moves the review only; an identical row is skipped.
- A fix to the shared template builder: Excel sheet names are limited to 31 characters and cannot contain `: \ / ? * [ ]`, so the
  sheet takes a tidied form of the import's label.

**Demo content** (`apps/api/prisma/seed/demo-advisory.ts`, development only, refuses to run in production, safe to run twice): two
crops with stages, two species with classes, five ingredients (two share a group, one do-not-mix pair), five products dosed in ml or
g with stock at the Cathedral store (one restricted, one with no stock), four problems, seven symptoms with weights, six
protocols. Everything is named "DEMO", the figures are round placeholders, every source says "DEMO DATA: made-up figures, not a real
recommendation", and every row is flagged `isDemo`. It goes through the same services as the API, so versions, review dates and
audit rows are real. It runs at the end of `pnpm db:seed:demo`, and alone on a database that already has the demo data. It has been
loaded into this machine's development database. The integration test proves the production (base) seed leaves the knowledge base empty.

**Finding for GDAS (added under "Needs GDAS input")**: a dose is worked out in the product's *base unit*, so a product that is dosed
must have a measurable base unit (ml or g, with a pack of, say, 250 ml). The existing demo products sold "per bottle" have a base unit
of BOTTLE and cannot be dosed (a protocol in ml for them is refused with a clear message). Real products need their base unit set this way.

### 2026-11-23 — Phase 4, slice 2: the knowledge base API

Everything an editor needs to build the knowledge base through the API, under `/api/v1/advisory/...` (module `apps/api/src/advisory/`,
request shapes in `packages/shared/src/advisory-schemas.ts`). Servers were not started; tested on its own database (20 integration
tests, plus 9 unit tests for the shared field rules).

**What it does**
- Crops and their stages, animal species and their classes, symptoms, active ingredients (with mechanism-of-action scheme and
  group), do-not-mix pairs (stored once whichever way round they are entered), problems (with hosts, photos, and symptom weights
  1 to 5 that replace the whole list), protocols, flags, and a review queue.
- **Protocols.** One function (`protocolProblems`, shared) holds the field rules, used by the request check and again after an
  edit is merged: one host, a dose of the right kind with its unit, nothing belonging to the other kind. The service adds what needs
  the database: the problem is active, of the right kind and lists that host; stages belong to that crop and classes to that species;
  the product is an active farm input; every dose unit converts to the product's own unit (a clear 400 otherwise); no second
  protocol for the same problem, host, product and stages (409 with the existing protocol's id). A source reference is required.
- **Versions and history.** A new protocol is version 1, reviewed today, next review due in `advisory.protocolReviewMonths` (12).
  An edit must carry the version it started from; a stale one is refused (409 `VERSION_CONFLICT`). Every edit stores what the
  protocol was as a revision (append-only in the database), switching one off or on is an edit too, and "Mark reviewed" moves the
  review date only (no new version).
- **Dose preview** (`POST /advisory/protocols/dose-preview`): works out knapsacks, quantity and packs for a farm size or a group of
  animals from a saved protocol or from fields typed but not yet saved, using the slice 1 calculations. D-C1 and D-A1 are tested through
  the API. It says which defaults it assumed (15 L knapsack, 300 L/ha from settings, one round).
- **Flags and review queue.** Anyone who can read the knowledge base can raise a flag on a protocol or problem; only editors list
  and close them (a note is required). The queue lists active protocols past their review date and open flags.
- **Who.** Admin and Operations Manager create, edit and delete; advisors (a store attendant or farm manager with the advisor tick)
  gained **read** on the knowledge base so they can see protocols and raise flags (role snapshot updated; this is the only change
  to `abilities.ts`). Everyone else, and signed-out callers, are refused.
- Every create, edit, deletion, review, flag and resolution writes an audit row, in the same transaction as the change.

**Decisions beyond the spec** (GDAS to review)
- An edit to a protocol does **not** reset its review date; reviewing is a separate, deliberate act.
- A stage or class that a protocol uses cannot be deleted, and a host that a protocol uses cannot be removed from its problem.
  Crops, species, symptoms and problems are switched off, not deleted.
- A protocol for an animal problem may only use symptoms and hosts of its own kind; likewise for crops.
- The existing product-ingredient endpoints (`/products/:id/ingredients`) are unchanged; ingredients are created or renamed here and
  linked to products there.
- The dose preview picks the product's default sale pack (otherwise its smallest active pack, otherwise one base unit).

Next: slice 3, the knowledge base imports (eight `kb-*` templates) and the clearly flagged development-only demo content.

### 2026-11-23 — Phase 4, slice 1: the knowledge base tables and the advisory calculations

Started Phase 4 at the owner's request (see "Current phase"). Slice 1 is the foundation: the tables, and the pure rules, with
the tests written first from the worked examples in `docs/05` §11.

**Calculations** (`packages/shared/src/calc/advisory.ts`, no I/O, 48 unit tests):
- Symptom matching (§11.1): M1 gives 80%; sorted by score, then symptoms matched, then name; top five; a selection is a set.
- Crop dose (§11.2): D-C1 gives 10 knapsacks, 300 ml an application, 900 ml, 4 bottles; D-C2 (2 acres, 0.8093712 ha) gives 2
  packs. Animal dose (§11.3): D-A1 gives 80 ml, 2 bottles, earliest sale 29 Dec. Farm sizes in hectares, acres, square metres
  and plots; doses in the protocol's unit are converted to the product's own unit (volume and mass only).
- Option ranking (§11.4) as the exact tuple: stock here, no rotation conflict, first line, efficacy, stage-specific, cost per
  treatment, name. The warnings (§11.5) as small functions plus `buildWarnings`; only a WARNING needs the advisor's tick,
  CRITICAL needs an Admin.
- Dates: review due after N months (31 Jan plus a month is 28 Feb), follow-up date, last dose date.

**Tables** (migration `phase4_knowledge_base`, enums `ProblemKind`, `MoaScheme`, `AdvisorySubject`, `FlagStatus`): crops and
stages, animal species and classes, problems and their hosts, symptoms and weights, do-not-mix pairs, protocols, protocol
revisions, protocol flags; `ActiveIngredient` gained its mechanism-of-action fields. Every table carries `isDemo`. **Nothing
is seeded**: the production knowledge base starts empty. The database holds the rules itself (21 integration tests prove each by
name): a host is a crop or a species, never both; a crop protocol has a crop and a crop dose, an animal protocol a species and an
animal dose; a dose always has its unit; doses and sizes above zero; efficacy 1 to 5, weights 1 to 5; ranges in order; a flag
once closed says who and when; revisions are append-only (a trigger, like the audit log).

Decisions beyond the spec (GDAS to review the first three):
- **Pack counts are worked out from the exact total**, not the three-decimal figure shown (stock is held to three decimals), so
  rounding for display can never leave a farmer one pack short.
- **The rotation warning needs a known group.** An ingredient with no group, or a scheme of OTHER, never triggers it (an unknown
  is not a conflict). Same scheme and same group within `advisory.rotationWindowDays` is.
- **A pre-harvest conflict means the last spray would fall after the planned harvest**; ending exactly on the harvest day is allowed.
- Do-not-mix applies between different lines of a prescription, not between two ingredients inside one product.
- A treatment with no selling price known ranks after those with one. NEAR_EXPIRY ignores stock that has already expired.
- Crop stages and animal classes on a protocol are lists of ids without foreign keys (the spec's shape); the API will check them.
  A crop protocol may not list animal classes and an animal protocol may not list stages (a database rule).
- The consultation, prescription and follow-up tables come with their own slices (4, 5 and 6).

### 2026-11-23 — Phase 3, slice 7: the screens, demo data, and the servers running

**Screens** (all under Purchasing for Admin and Operations Manager; store and farm staff reach ordering and receiving from
the Inventory tabs, and see quantities only):
- **Overview**: tiles for orders waiting for approval, approved but not sent, deliveries on the way, what is owed (and how
  much of it is late) and invoices that do not match; each opens the right list.
- **Vendors**: list, new (checked with the same rules as the server before anything is sent), the vendor page with what they
  sell and their price history, new price, preferred vendor, deactivate; the **statement** with a running balance and credit
  from returns that can be used on open invoices.
- **Orders**: list, new, change a draft, **amend after sending** (new revision, reason needed), and the detail page with
  every action for the status and the role: fill prices, approve (a confirmation says approving does not send), send for
  approval, confirm, cancel, close short. Above ₦200,000 an Operations Manager is told an Admin must approve and send.
- **The Send screen**: exactly what the vendor will get (recipients, who is copied, subject, message, text with a character
  count, the PDF), editable, and a confirmation before anything leaves. Only wording the sender changed is sent as an
  override. A cancellation notice has its own wording and no PDF.
- **Reorder list**: suggested packs (editable), tick what to buy, one draft order per vendor and place; an attendant sees no
  vendor or price, only whether a vendor is set up; items skipped for want of a vendor are explained.
- **Receiving**: expected deliveries, receive against an order (quantities default to what is still to come, batch and
  expiry required where tracked, "nothing arrived" needs a condition and a note, photos, more than ordered blocked for
  storekeepers and needs a reason from a manager), receive without an order (managers: vendor, place, price per pack), the
  receipt page with **confirm the cost** and a link to return goods.
- **Returns**, **Invoices** (three-way match explained item by item, optional item lines started from the received items,
  scan upload), **Payments** (oldest due first, or choose; money left stays on account and can be put on invoices later; an
  invoice that does not match is paid only after the payer ticks a confirmation), **Who we owe** (aging by vendor).
- **Settings**: the **message log** (filters, full text, attachments, send again with a reason, the SMS balance) and the
  **background jobs** page (every job with its schedule in words, last and next run, failures this week, history, Run now).

**Start and stop** (Windows, no Docker): double-click `start-gdas.bat` (starts the supporting services, applies pending database
changes, starts the API, worker and web app in their own window, waits until they answer, opens the browser; its output goes to
`.local/app.log`) and `stop-gdas.bat` (add `-All` to stop Postgres, Redis, S3 and Mailpit too). Found while writing them: the
shared package's watcher emptied its own `dist` just as the API compiled, so the API sometimes failed to compile and then
waited for ever; the watcher no longer cleans in watch mode.

**Demo data** (`pnpm db:seed:demo`, development only; `pnpm demo:code` prints the two-step codes): six people, one per role
and store, with one password (`Demo-Pass-2026!`) and PIN `1234` for the attendants; 14 products with packs, barcodes and
prices; stock in batches (one batch about to expire, one expired, some below their reorder level); four customers with
credit and six sales including an overdue credit invoice; a transfer waiting for approval; three vendors with price lists;
seven purchase orders at every stage (a part-received one, an over-limit one that is late, an approved one nobody has
sent, a split-flagged one, two store drafts, a settled one), invoices (one 6% over the agreed price), payments, a return
and its credit note, and the alerts all of this raises. It goes through the real services, so stock is in the ledger and the
audit log is real. It refuses to run in production and refuses to run twice. The seed is compiled with `tsc` (like the API)
and run with Node, because `tsx` cannot give Nest the decorator metadata it needs.

**Bugs the new tests and the seed found, now fixed:**
- A draft **vendor return** and a draft **goods received note** have no number until they are sent for approval or posted.
  The screens assumed a number and would have shown a blank heading. They now say "Draft return" and "Draft receipt".
- The money filter removes any field called `total` for staff who may not see prices, and that also removed the **count of
  a page of orders** (`{ items, total }`) for an attendant. A page's own count (a plain number next to a list) now survives.
  Found by signing in as the demo attendant; pinned by a unit test and the contract test.

**Acceptance (docs/09 Phase 3), each with an automated test:** reorder suggestion R1 and one draft per preferred vendor;
attendant drafts without prices in the response (contract test); ₦150,000 approved and sent by Ops, ₦250,000 refused with
`THRESHOLD_EXCEEDED`; split flag and Admin alert; approve never sends, the Send preview matches what is queued, the email has
the PDF, the message log is updated; amend makes revision R1 and needs sending again; receipt cost W1 and W4 and partial
receipt; three-way match flags more than 2%; low-stock fires once and resolves, expiry at 90 and 30 days; a failed SMS
retries five times then fails and alerts Admin. **GDAS still has to try it** before the phase is accepted.

**Tests added:** web 81 (orders, Send, reorder, receiving, vendors, returns, payables, payments, statement, message log, jobs,
overview); 2 Playwright journeys (attendant drafts from the reorder list and sees no price; Operations Manager approves and
then sends as a separate step, checked at desktop and phone width); API contract test (9) replaying the purchasing flow as
the people who do it and checking every field the screens read, including that store staff never get a price; 1 unit test
for the page-count fix.

**Full regression, end of Phase 3:** typecheck, ESLint (zero warnings) and Prettier clean on the whole repo; shared unit 195 of
195; API unit 196 of 196; web 168 of 168; Playwright 29 passed and 1 skipped by design; API integration 659 of 659 (37 files; run with the dev servers stopped, because the suite runs out of memory on this machine when they are up).
The real-S3 file test needs `TEST_S3_ENDPOINT=http://localhost:9000` on this machine (without it the test tries to start a
container and fails).

Decisions beyond the spec (GDAS to review):
- **Store staff reach ordering and receiving from the Inventory tabs**, not from a Purchasing link, because the Purchasing
  link is for Admin and Operations Manager.
- **No separate list of open alerts**: the bell and email carry them, and each links to the right screen. The alert's
  "Create draft PO" and "Write off" shortcuts (docs/modules/inventory §11) are not built.
- The purchasing reports of `docs/modules/purchasing.md` §6 (spend by vendor, vendor performance, price changes) belong to
  the reports phase and are not built; the vendor statement and the aging are.
- **A vendor statement PDF** is not built.

Not verified, still waiting on GDAS: SES and Termii against the real services, the SES notification subscription, and
Termii's delivery-report field names (`TODO(GDAS)` in `webhooks.service.ts`).

### 2026-11-23 — Phase 3, slice 6: alerts, message log, webhooks, jobs (backend)

Done, API only (screens are slice 7). New migration `phase3_alerts_jobs`: `alert_states.notifiedAt`, `alert_dispatches`
(one row per alert already sent for a reason and a day), `job_runs` (history of every scheduled run), an index to find a
message by the provider's id, and checks (a failed run always has an error; a run never finishes before it starts).

- **Low stock** fires when a stock write crosses the minimum. The ledger (`InventoryService.post`) updates the alert row in
  the same transaction, so a rolled-back sale leaves nothing behind; the existing unique index (one open alert per product,
  place and batch, from the first migrations) makes two sales at once fire one alert. It resolves when stock rises above the
  minimum. Nothing is sent from inside the stock write: a separate dispatcher (every minute, and at the end of each scan)
  claims each alert before announcing it, so two workers never announce one twice, and a failed send releases the claim.
  The 06:00 scan raises alerts that were missed (a level set while stock was already low, a product with no stock row) and
  closes ones that no longer hold (level lowered or removed, product switched off).
- **Who is told**: Admin and Operations Manager everywhere, and attendants and farm managers at their own place only; in the
  bell and by email, honouring each person's preferences. The text carries quantities only, never a cost.
- **Expiry** (06:05): one alert per threshold, batch and place. A batch gets the most urgent threshold that applies, so a lot
  that arrives with three weeks left raises the 30-day alert only; when it later expires the warnings close and an EXPIRED
  alert (critical) opens; alerts close when the batch is used up. Announced as one message per kind and place listing the
  batches (at most 25 lines).
- **Orders** (06:15): late orders (sent, confirmed or part delivered, promised date, else expected date, before today) are
  flagged once a day to Admin and Ops; approved orders nobody has sent for 24 hours (`purchasing.unsentReminderHours`) go to
  the people who may send them: Admin always, Ops only within the ₦200,000 limit. **Vendor payments** (06:20): marks invoices
  overdue, then one message per person lists invoices due within 3 days (`purchasing.vendorDueWarnDays`, new setting),
  due today and overdue, with what is still owed. Every one is once per reason and day, enforced by a unique key, and a failed
  send releases the key.
- **SMS balance** (08:00): below `notifications.smsLowBalance` every Admin is told once a day by bell and email. If Termii
  cannot be reached the job fails, so the Jobs screen shows it.
- **Message log** (Admin only): list with filters (channel, status, template, vendor, customer, what it was about, text
  search, business-day range), one message with its full text and attachments, and **resend**, which makes a new message with
  the same wording, recipients and attachments (reason required, audited, shown on the original). A message still waiting, and
  payslips, cannot be resent from here. The revised-order SMS now has its own wording (`po.revised_notice`).
- **Webhooks**: `POST /webhooks/ses` takes the events Amazon SNS posts, after checking the SNS signature (certificate only
  from an Amazon address, topic must match `SES_WEBHOOK_TOPIC_ARN`) and confirming the subscription; delivered, bounced
  (permanent only) and complaints update the message and tell Admin once, however often Amazon repeats. `POST /webhooks/sms`
  takes the gateway's delivery reports, proved by a shared secret (`SMS_WEBHOOK_SECRET`, header or `?token=`). Both are
  switched off (404) until configured and are rate limited.
- **Jobs**: every job is defined in one file (`job-definitions.ts`) that drives both the schedules and the screen. `GET /jobs`
  lists each with its schedule in words, last run, next run and failures in the last 7 days; `GET /jobs/:name/runs` is the
  history; `POST /jobs/:name/run` queues a run now for any job that can safely run twice (not the two per-minute ones; not while
  one is queued or running; audited). The processor records every run (queued, running, succeeded or failed with the reason);
  the per-minute jobs record only failures. A schedule that is no longer defined is removed when a worker starts.

Tests added: 13 API unit (SNS signature, certificate and event reading) and 108 integration: `stock-alerts` (25),
`purchasing-alerts` (25), `messages-log` (17), `webhooks` (26), `jobs` (15). They cover firing once, resolving, concurrency
and rollback, role-safe text, claim and release on failure, once-a-day dedupe, the threshold rule for who may send, forged
and mis-signed webhooks changing nothing, repeated events, and Run now going through a real worker.

Decisions beyond the spec (GDAS to review the first three):
- **Vendor payments due are one message per person per scan**, listing the invoices new that day, not one message per
  invoice; and the window is a setting (`purchasing.vendorDueWarnDays`, default 3, the spec's "due in 3 days").
- **A permanent bounce marks the message BOUNCED; a spam complaint only records and alerts**: no address is blocked from
  future mail yet.
- **Admin can press Run now on every job except the two per-minute ones**, not only report jobs (there are none yet); they
  are all safe to repeat.
- Job names are dash-case (`alerts-low-stock-scan`), not the dotted names in `notifications-jobs.md`; the times are as
  specified. The Jobs run history and `alert_dispatches` are not pruned yet (a weekly cleanup job is Phase 7).
- The stock check stays at 02:00 (the spec says 03:00).

Needs GDAS input / not verified: the SES notification topic must be created and subscribed to the webhook address; the
Termii delivery-report field names are from its public description and unconfirmed (marked `TODO(GDAS)`), and Termii must be
able to send our secret; the SMS balance check has only run against a fake provider.

### 2026-11-23 — Phase 3, slice 5: vendor invoices, payments, payables (backend)

Done, API only (screens are slice 7). New migrations: `phase3_payables` (vendor invoices and their lines, links to the
orders and receipts they bill, vendor payments and their allocations, credit-note allocations) and
`phase3_payables_writeoff_date`. The database holds the money rules even if the code were wrong: an invoice is never paid
and written off for more than it is worth, a due date is never before the invoice date, a cancelled invoice always has a
reason, a written-off one too, and a payment never has more on account than its own amount.

- **Invoices**: Admin and Ops record an invoice with its number, dates, total, optional VAT and withholding tax, the orders
  and receipts it bills, an optional scan, and optional lines. The same number from the same vendor is refused (409); another
  vendor may reuse it. Lines must add up to the total less VAT. The due date defaults to the invoice date plus the vendor's
  payment terms. Edits check the version and re-run the match; a match can also be run again on demand.
- **Three-way match** (docs/05 §13): with lines, each billed item's quantity must equal what arrived and its price must be
  within 2% (`purchasing.priceVariancePct`) of the agreed one; a quantity problem wins over a price problem and every issue
  is listed. Without lines the goods total (invoice less VAT) is compared with what arrived at the agreed prices. With
  nothing received it is UNMATCHED. A price or quantity variance alerts Admin and the other Ops Managers (not the person who
  entered it) with `alert.invoice_variance`.
- **Paying**: a payment goes to the oldest due invoices first, or to the ones named; what is left stays on account and can be
  put against invoices later. A transfer or cheque needs a reference; a payment cannot be dated in the future. An invoice
  with a variance is paid only when the payer confirms (`acknowledgeVariance`); the confirmation is stored on the invoice
  and audited. Payments need an Idempotency-Key, and invoices are locked while paying, so two payments at once cannot both
  pay the same balance (tested).
- **Credit notes** from vendor returns are applied to the same vendor's invoices, never for more than is left on the note.
- **Cancel and write off**: an invoice with no payment on it can be cancelled with a reason and drops out of everything.
  Writing off what is still owed is Admin only (the Ops Manager gets 403), needs a reason and shows on the statement.
- **Payables aging**: open balances in current, 1-30, 31-60, 61-90 and over 90 days, per vendor and in total, with money
  paid on account and unused credit shown beside each vendor. **Vendor statement**: invoices, payments, credit notes and
  write-offs in date order with a running balance, an opening balance for any period, overdue total, and the orders and
  receipts listed for reference.
- All money fields are `VENDOR_PRICE` class in the response filter, so only Admin and Ops ever receive them.

Tests added: 21 shared unit (match, balance, status) and 46 integration (`vendor-invoices.int.test.ts`: who can use it,
every match outcome including 1.5% inside and 5% outside the tolerance, duplicates, payment order, on-account money,
acknowledgement, idempotency, concurrency, credit notes, cancel and write-off, aging buckets, statements, and the database
constraints by name). Typecheck, ESLint (zero warnings) and Prettier are clean on everything touched. **I have not rerun the
whole regression after this slice** (only the new file, which passes); the last full run is the one logged under slice 4.

Decisions beyond the spec (GDAS to review):
- **The match compares the goods amount (invoice less VAT)**, not the invoice total, so VAT never causes a false variance.
- **Invoice lines are optional.** Without them only totals are compared; with them quantities are compared too.
- **Writing off a vendor invoice reuses the customer write-off permission** (Admin only) instead of a new one.
- **Credit notes are applied through their own allocation table**, so the payment history and the credit history stay apart.
- **Statement write-offs appear on the day of the write-off** (`writtenOffAt`), not the invoice date.
- VAT and withholding tax are recorded only; nothing is posted or reported from them yet (open item).
- Slice 6's daily job calls `PayablesService.markOverdue` and raises the "vendor payment due" alert (done).

### 2026-11-24 — Phase 3, slices 1 to 4: vendors, purchase orders, sending, goods received (backend)

Done, API only (no screens yet; they are slice 7). New migrations: `phase3_vendors`, `phase3_purchase_orders`,
`phase3_po_messages`, `phase3_goods_receipts`, with database-level checks on the money and state rules (a price is never
zero or negative, goods go to a place or the piggery and never both, a cancelled order always has a reason, a posted note
always has its number, credit notes never exceed their amount, exactly one preferred pack per product).

- **Vendors**: create and edit with a version check, duplicate names refused whatever the capitals, phones kept as E.164,
  the bank account number encrypted (AES-256-GCM) and shown only to Admin and Ops; an Ops Manager changing bank details is
  audited and every Admin gets an alert. Vendor products are a pack plus a price history; one preferred (vendor, pack) per
  product, enforced by a partial unique index as well as in code, mirrored on the product. Deactivating a vendor stops new
  orders and takes away its preferred status. Imports: `vendors` and `vendor-products` (bank details are deliberately not
  importable).
- **Reorder list and drafts**: items at or below their minimum, with the suggested quantity from the worked example R1
  (112 sold in 56 days, 10 on hand: 3 cartons of 12), counting what is already on open orders. An attendant sees what to
  order but never a vendor or a price; drafting from the list makes one order per vendor and delivery place.
- **Purchase orders**: attendants draft quantities only; Admin and Ops price (from the vendor list or by hand), approve and
  send. ₦150,000: Ops approves and sends; ₦250,000: Ops gets `THRESHOLD_EXCEEDED` and an Admin acts; exactly ₦200,000 stays
  with Ops. The same rule applies to amend, cancel and send, and to approval through the inbox. Split orders to one vendor
  on one day are flagged to the Admin (example P1). Amending after sending keeps the old state as a revision (R1, R2…),
  returns the order to approved, and sends an Admin a request if an Ops Manager's change takes it above the threshold. A
  delivered line cannot be removed or cut below what arrived.
- **Send**: a separate button, never part of approval. A preview shows the recipients, who is copied (every Admin and the
  sender), the wording and the PDF; the sender can change the wording. One email with the PDF goes to every address chosen
  and one SMS to each number; the order becomes SENT when the email is queued, and each message's status is tracked. Re-send
  is allowed and logged; a revised order uses the "Revised" wording; a cancellation notice can be sent for an order that had
  gone out. Needs an Idempotency-Key, so a retry never sends twice.
- **Goods received**: a storekeeper (or farm manager) receives at their own place against an order and never sees or types a
  price: cost comes from the order's price over the pack size (W4: ₦108,000 for 6,000 ml is ₦18 a ml; W1: average moves from
  ₦1,000 to ₦1,100). Batches are made or reused and need expiry where the product expires; stock already expired cannot be
  received as good. More than ordered is refused for a storekeeper and needs a reason from Ops or Admin. "Nothing arrived"
  is recorded with a condition and a note. Posting is one transaction and idempotent; the order becomes partly or fully
  received; what is still owed on a part-delivered order is closed short with a reason. Admin and Ops can receive without an
  order (vendor, place and price needed) and for the piggery.
- **Cost confirmation**: the invoice price replaces the order's price; the difference is spread over stock still on hand
  (average cost moves: 30 at ₦1,100 plus ₦1,000 is ₦1,133.3333) and the part for goods already sold is recorded as a price
  variance. The ledger is untouched (a value change, not a quantity change), once per note.
- **Vendor returns**: a manager drafts and submits; a different manager (or an Admin) approves, which takes the stock out at
  its own cost and makes a credit note (default: what the goods cost on the note they came in on; Admin and Ops can change
  it). The credit note is applied against vendor invoices in slice 5.
- **GRN and PO PDFs**: the order PDF carries the agreed prices and is for Admin and Ops only; the note PDF never shows a price.
- Settings and templates: five message templates added (`po.send`, `po.revised`, `po.cancelled`, `po.send_notice` in SMS,
  `po.cancelled` in SMS), editable in Settings; abilities now include a goods-receipt subject (attendants and farm managers
  create and read at their own place); the role snapshot was updated and reviewed.

Tests added: 32 shared unit (suggested quantity, totals, split check, cost, variance), 18 + 5 API unit (state machine, PO
PDF), 126 integration.

**Full regression, end of slice 4:** typecheck, ESLint and `prisma validate` clean on the whole repo; shared unit 174 of 174;
web 87 of 87; API unit 183 of 183; Playwright 25 passed and 1 skipped by design. API integration was 494 of 496 on the
full run: two older tests failed because of my changes, and both were expectations that legitimately moved. The notifications
test pins the exact list of SMS templates (the two new purchase order SMS templates are now in it), and the approvals
test used a made-up purchase order, so it now replaces the purchase order handler with a recorder, as it already did for
transfers. I reran those two files after fixing them (43 of 43) and did not rerun the whole suite. Prettier flagged the
seed file I edited; it is fixed.

Decisions beyond the spec (GDAS to review the first four):
- **A draft order does not count as "on order"**, so two drafts for the same item are not netted against each other; only
  orders that are waiting for approval or beyond count.
- **The split check counts only orders that are approved or beyond**, so the order that pushes the day over ₦200,000 is the
  one flagged (the spec's example P1 reads that way). A draft is a thought, not a commitment.
- **An Ops Manager cannot approve their own vendor return**; an Admin can. (The spec says Ops or Admin approve.)
- **A part-delivered order cannot be cancelled**; the rest is closed short with a reason.
- Vendor prices are a history table (`vendor_product_prices`) rather than columns on the vendor product, so changing a price
  never loses the old one. A new price cannot start in the past.
- The vendor statement is slice 5 (it needs invoices and payments). The "Revised PO" SMS and the approved-but-not-sent
  reminder are slice 6.
- A person who holds an Admin's delegation but is not an Operations Manager cannot use the direct Approve button (the
  ability check refuses them) and approves through the approvals inbox, where delegation limits are applied.

### 2026-11-23 — Phase 1 and 2 leftovers closed

Went through `docs/10-delivery-plan.md` end to end and finished what no later phase owns.

**Built**
- **Edit a user** (Settings > Users > Edit): name, email, phone, role, advisor, discount limit, stores, with a reason
  that is required when the change signs the person out. Uses the existing API.
- **Sign-in history**: your own (Profile) and, for the Admin, anyone's (Users > Sign-ins). Failures show in words.
- **Categories** screen: add, rename, switch off or on.
- **Message templates**: new API (`GET /notification-templates`, `POST …/:key/preview`, `PUT …/:key`) and screen. An edit
  adds a version (old versions and the wording of messages already sent are untouched), needs a reason, is audited, is
  refused if another admin saved in the meantime, and is refused if it would show a field the template may not carry
  (a cost, for example). Admin only. 8 integration tests.
- **Till quick picks**: new table `pos_favourites` (migration `20261123000000_phase2_pos_favourites`), `GET /pos/favourites`
  (selling roles, own store) and `PUT /pos/favourites` (Admin, up to 24 items, audited), a grid on the till shown before
  anything is searched, and an Admin screen to choose and order the items. 5 integration tests.
- **Produce weight keypad** on the till for items sold by weight: three decimals, exact total, no zero.
- **Camera barcode scan** (ZXing, loaded only when Scan is pressed). The keyboard scanner works as before.
- **PDF buttons** for invoices, statements and receipts (asks the worker, waits, opens the file). Invoice and statement
  PDFs are for managers, as the server already enforces.
- Contract test extended to the new screens; one Playwright test for the keypad.

**Left to later phases, on purpose** (the plan gives them an owner): the demo seed (Phase 4), expense categories
(Phase 5), requisitions and piggery issues (Phase 5), report PDFs and the produce-source report (Phase 6), SES and Termii
live checks and a real tablet and printer (Phase 7). Docker images are not being built (machine capacity).

**Still not verified:** the camera scan has only been run against a fake reader, because there is no camera in the test
environment; try it on the real tablet. Nothing is committed and CI has never run.

### 2026-11-22 — Phase 2, slice 6: the screens (web)

Done: every Phase 2 screen, on the existing stack. No API change except the dashboard links (below).

- **Till (`/sales`)**: open the shift with the float; search by name, SKU or barcode (a scanner typing a code adds the single
  match); pack choice; quantity stepper and typed quantity (decimals for produce); line and whole-bill discounts; the
  "manager must approve" banner with PIN or remote request; customer search or quick-add with SMS consent; hold, list and
  resume carts; "prices changed" banner; payment with split tenders, live change, a reason when credit is off and a
  credit-exception request; completion with an Idempotency-Key; receipt screen (print 58 or 80 mm, email, new sale);
  close shift with the expected cash shown. F2 focuses search, F9 opens payment.
- **Sales history and detail** (`/sales/history`, `/sales/:id`), returns (create then submit, says when a manager must
  approve), receipt print, reprint with a reason, email.
- **Tills and day close** (`/sales/shifts`, managers): every till with short or over in words; approve a count; close a
  till left open.
- **Customers** (`/customers`): list, new, profile, edit, consent, credit control (Admin: approve, change limit, pause,
  reinstate, each with a reason), merge (Admin), record payment with optional invoice allocation, open invoices with the
  Send button, statement with email; **Who owes us** (aging and invoices).
- **Payment reminders** (`/customers/reminders`): Admin approves or rejects the morning's batch; nothing is sent first.
- **Reports** (`/reports`): any report the role may run, filters from the server's catalogue, Excel download.
- **Dashboard**: period tabs, needs-attention list, sales, by-store, receivables and till cards. Profit shows only when
  the server sent it.
- **Bell and notification settings** (`/notifications`, `/notifications/preferences`); mandatory alerts cannot be
  switched off.

Found by testing, and fixed: the till overflowed sideways on a phone by 14 px (the cart control row now wraps); the
customer payments endpoint returns a bare array and the screen assumed `{ items }` (caught by the new contract test
`web-contract.int.test.ts`, which replays the till against the real API and checks every field the screens read);
a completed sale was offered "Void" although the API only voids held carts (completed sales go through returns, so the
button is now "Discard this cart" on held carts only); the server's dashboard links pointed at routes that do not exist
in the web app (`/stock`, `/pos`, `/messages`), now corrected in `dashboards.service.ts`.

Decisions beyond the spec: the bell is a link to a notifications page with an unread count (no dropdown); the till
reads the receipt HTML only when Print is pressed, because that fetch is what counts as the free first print.

**Not built at the end of slice 6** (all since built, see the 2026-11-23 entry above): camera scan, favourites, the
produce weight keypad, the invoice and statement PDF buttons, edit-user. Still open: PDF output of reports (Phase 6). Not verified in a real browser against the real API: only the faked-API
Playwright run and the contract test. A real tablet and a receipt printer have not been tried.

### 2026-11-22 — Phase 2, slice 5: credit jobs, reminders, dashboards, reports (backend)

Done (no schema change; it all uses tables that already exist): the daily credit routine, payment reminders with Admin
approval, the dashboards, and nine reports with Excel export. Shared: the reminder rules (`calc/credit.ts`), the
dashboard period and its comparison period (`calc/periods.ts`), report and dashboard request schemas. API:
`CreditJobsService` (06:10 Lagos daily), `RemindersService` and `/reminders/*`, `DashboardsService` (replacing Phase 1's
placeholder), `ReportsModule`. One new email template (`alert.credit_paused`).

Tests added: 14 shared unit (when a reminder is due and the once-a-week rule, dashboard periods) and 42 integration
(`credit-jobs.int.test.ts` 16, `reports-dashboards.int.test.ts` 26). The reports test uses four sales, two returns and a
void with figures worked out by hand (sales, discounts, returns, takings by method, profit and margin after returns),
and they match to the kobo. One test runs the scheduled job inside the worker's own dependency graph, which proves the
worker can actually start it.

**Full regression, end of slice 5** (shared and API; the web app was not touched and its tests were not rerun). This is also
the first complete run since slice 3, so it covers slice 4 too. API and shared type checks clean; shared unit 142 of 142;
API unit 160 of 160; API integration 347 of 348 in 24 files. The one failure was Phase 1's dashboard test, which asserted
that every role's dashboard is a placeholder; it is now false for the roles that sell, so the test was updated (supply and
farm stay placeholders). I reran only the two affected files after the fix (34 of 34), not the whole suite again. Lint and
Prettier clean on every changed file. The integration run took 11 minutes with the machine quiet (it took 46 to 58 minutes
when the dev servers were running alongside).

How it works (decisions beyond the spec, GDAS to review the first three):

- **A reinstated customer who is still overdue is paused again by the next morning's scan.** Reinstating does not forgive
  the debt. If the Admin wants a grace period, that is a new rule to add.
- **Reminders are drafted every morning and nothing goes out until the Admin approves the batch.** One message per invoice
  per channel (so a customer with three late invoices gets three), only to a channel the customer agreed to, and only
  the invoice number, the amount due and the due date. At approval each invoice is checked again: one paid since the
  draft is skipped, and the amount is what is owed then. A day's unapproved draft is replaced by the next day's. An
  invoice is reminded at most once every 7 days. This uses its own approve button (`POST /reminders/batches/:id/approve`)
  and not the approvals inbox, so the `REMINDER_BATCH` approval type is unused; the Admin is told by a bell alert.
- **Profit is worked out after returns:** a refund comes off revenue; goods put back on the shelf give their cost back;
  goods written off as damaged do not, so that loss stays in the figures. It is the same calculation on the dashboard
  and in the report, so they cannot disagree.
- Dashboards are worked out when asked for, not read from summary tables, and carry `updatedAt`. Fine at this size;
  revisit if they get slow. "This week" is Monday to today, compared with the same days of last week; "this month" with
  the same days of last month.
- Reports: an attendant sees only their own store and never cost or profit; profit, discounts/voids/returns and the
  receivables reports are for the Admin and Operations Manager; a report you may not run is "not found". Returns are
  credited to whoever processed them in the by-cashier view, and to the original sale's store and product in profit.
  Every export is written to the audit log.
- `GET /dashboards/me` keeps `tiles` and `placeholder` exactly as Phase 1 had them (so the Phase 1 screen still works)
  and adds `period`, `range`, `attention` (what needs doing, most urgent first), `sections` and `updatedAt`.
- New endpoints beyond `docs/06`: `GET /reports`, `GET /reports/:key`, `GET /reports/:key/export.xlsx`,
  `POST /reminders/batches/:id/reject`, `GET /reminders/batches/:id`.

Not built: `sales.by-produce-source` (needs the farm and supply sources of stock, Phases 4 and 5), PDF output of reports
(Excel only), the Admin's per-role card settings and users' reordering (`DashboardPreference`), a "run now" button for
the daily scan, and every screen (slice 6).

### 2026-11-22 — Phase 2, slice 4: notifications delivery (backend)

Done: migration `20261122000000_phase2_notifications` (the `thank_you_logs` table whose unique customer-and-day pair is
the once-a-day guarantee, two indexes, two CHECKs). Email providers behind an interface: SMTP (Mailpit in development)
and Amazon SES v2 (raw MIME, so attachments work). SMS providers: the development log provider and Termii. A delivery
service and the `EmailProcessor` and `SmsProcessor` in the worker, a one-minute sweep, default templates seeded
(receipt, thank-you, payment receipt, invoice, statement, both reminders, message-failed), a template renderer with a
field-class guard, the bell API, notification preferences, the thank-you SMS, and the emailed receipt, payment receipt,
invoice Send button and statement. New dependencies: `nodemailer` and `@aws-sdk/client-sesv2` (and `@types/nodemailer`).

**Phase 1's emails are now delivered.** Password-reset, invitation and new-device emails were only stored as QUEUED until
now; they go out through the same worker (in development, into Mailpit at http://localhost:8025).

Tests added: 15 shared unit (quiet hours, preferences), 20 API unit (renderer and its guard, every provider with fakes),
and 29 integration (`notifications.int.test.ts` 28, `messages-worker.int.test.ts` 1). The last is end to end with nothing
faked on the worker side: a real worker module takes the jobs off Redis, renders the PDF in Chromium, sends real SMTP into
the running Mailpit, and the test reads the mailbox back (right subject, right text, the PDF attached).

How it works (decisions beyond the spec, GDAS to review the first two):

- **The thank-you SMS** goes only to a customer who has a phone, agreed to SMS and has not opted out; once per customer per
  business day (the log row is inserted first, in the same transaction that queues the message, so two sales at the same
  instant send one); and not during quiet hours: outside 07:00–20:00 Lagos it is held until 07:00. It can never fail or
  slow a sale: any problem is logged and the cashier never sees it.
- **Every rule is checked again at the moment of sending**, not only when queued: a customer who opts out in between is not
  sent it (recorded as SUPPRESSED with the reason), quiet hours and the hourly limit (`notifications.smsPerHour`, 300) hold
  a message back, and in staging only numbers on `SMS_ALLOWLIST` are sent to. Email reminders (not receipts or invoices
  the customer asked for) also need email consent and no opt-out.
- **Nothing is lost between saving and queueing:** a message is written first and queued second, and a sweep every minute
  queues any that were missed. The job id is the message id, so queueing twice is harmless.
- **PDFs for emails are rendered by the email worker just before sending**, so the web request never waits for Chromium;
  once rendered the attachment is stored, so a resend does not render it again.
- A refused address or number fails at once; anything else is retried five times with the standard backoff, then fails and
  the Admin gets a bell alert showing the recipient and the reason (Admin only, never the customer).
- A template that names a field it may not carry (for example `{{unitCost}}`) is refused and nothing is sent.
- Preferences: everything is on by default; approvals for approvers, payroll approval and the weekly summary for the Admin,
  and security alerts for everyone cannot be switched off.
- Endpoints beyond `docs/06`: `POST /sales/:id/receipt/email`, `POST /customer-payments/:id/receipt/email`,
  `POST /invoices/:id/send`, `POST /customers/:id/statement/email`, `GET /notifications`, `GET /notifications/unread-count`,
  `POST /notifications/:id/read`, `POST /notifications/read-all`, `GET` and `PUT /notifications/preferences`.

**Not verified:** the SES and Termii providers have only been run against fakes. Termii was written from its public API
description. Both wait on GDAS (an SES-verified sending domain with SPF/DKIM/DMARC, and the Termii account and registered
"GDAS" sender ID; already under "Needs GDAS input"). The Docker image's Chromium is also still untested.

Not built in this slice: bounce and delivery-report webhooks, the message log screen and resend, the SMS balance check
(all Phase 3 in the plan), the template editing screen, digest emails (the preference is stored but no job sends digests),
"approval pending more than an hour" emails, and the bell in the web header.

### 2026-11-21 — Phase 2, slice 3: returns, receipts, PDF service (backend)

Done: migration `20261121000200_phase2_returns_documents` (returns and their lines, receipt reprints, generated
documents, `sales.receiptPrintedAt`, CHECKs such as "a completed return's money plus credit note equals the refund" and
"a credit note pays no money"), refund maths in `packages/shared/src/calc/returns.ts`, `ReturnsService`, credit notes in
`ReceivablesService`, cash refunds now subtract from a shift's expected cash, and a `pdf` module: Handlebars templates
(receipt 58/80 mm, payment receipt, invoice, statement), a Playwright/Chromium renderer, `PdfService`, a `PdfProcessor` in
the worker, `POST /documents` and `GET /documents/:id`. New dependency: `playwright-core` 1.65.1 (same version as the
e2e runner). New setting `sales.returnsPolicyText`; new file purpose `document-pdf`; new `SaleReturn` permission.

Tests added: 15 unit (refund per line with exact remainder, cash vs credit note split, threshold, batch allocation), 11
unit (templates: everything a receipt must carry, no cost words, markup escaped, optional parts, 58/80 mm, REPRINT) and
33 integration (`returns.int.test.ts` 22, `receipts-documents.int.test.ts` 10, `documents-worker.int.test.ts` 1). The
last one is end to end with nothing faked: the API queues a receipt, a real worker module renders it in Chromium and
stores it in S3, and the signed link serves a one-page PDF.

**Full regression, end of slice 3** (shared and API; the web app was not touched and its tests were not rerun): API and
shared type checks clean, shared unit 113 of 113, API unit 140 of 140, API integration 277 of 277 in 20 files (Phase 1's
172 plus Phase 2's 105). Lint and Prettier clean on every changed file. The integration run took 58 minutes here.

How it works (decisions beyond the spec, GDAS to review the first three):

- **Refunds pay money back only for what was paid at the till.** On a credit sale the unpaid part is not refunded in
  cash; it comes off what the customer owes (a credit note, applied first to that sale's invoice, any excess kept on
  account). Choosing "credit note" refunds no cash at all. A credit note is stored as a customer payment with method
  CREDIT, which only returns can create.
- **A refund above ₦20,000 needs an Ops Manager or Admin, and approval does not hand over money:** the cashier then
  presses Complete, so the cash comes out of their own open shift. Managers refund without approval.
- **The first receipt print is free; every later copy is a logged reprint with a reason**, marked REPRINT #n. The free
  copy is claimed atomically, so two tablets cannot both get it.
- Goods not restocked come back on the books and are written off as damaged in the same step, at their original cost,
  so the loss shows with its value. Restocked goods return to the batches they were sold from, in order.
- A refund is the returned share of what the customer paid for the line after discounts, with the last unit taking the
  remainder so the refunds add up exactly.
- The receipt's "balance owed" is the customer's balance when it is printed or reprinted, not when the sale was made.
- Receipts and payment receipts are rendered once and reused. Invoices and statements are rendered fresh each time, as
  they change with every payment.
- Endpoints beyond `docs/06`: `POST /documents`, `GET /documents/:id` (the one way to get any PDF), `GET /sales/:id/ receipt-print` (till HTML), `POST /sale-returns/:id/approve|reject` as thin wrappers over the approvals inbox.
  `submit` completes a return at once when no approval is needed.

Found while testing: a `@Header('Content-Type', 'text/html')` decorator also labelled the JSON error of a failed print as
HTML (the browser could not have read it); the type is now set only on success and a test pins it.

Not built in this slice: emailing a receipt or invoice (needs the delivery providers, slice 4), `POST /invoices/:id/send`,
clean-up of old generated documents, uploading the company logo (the setting and the inlining exist), receipt and return
screens. Not verified: the Docker image has never been built, so that it carries a Chromium matching Playwright 1.65.1
(and `PLAYWRIGHT_BROWSERS_PATH`) is untested.

### 2026-11-21 — Phase 2, slice 2: shifts, sales, approvals, day close (backend)

Done: migration `20261121000100_phase2_shifts_sales` (shifts, store days, sales, sale lines, sale-line batches, sale
payments; a partial unique index for "one open shift per person per store"; CHECKs including "a completed sale has its
receipt number and its payments add up to the total"), pure sales maths in `packages/shared/src/calc/sales.ts`,
`ShiftsService`, `SalesService`, `Shift` permission subject, and slice 1's cash customer payments now join the cashier's
shift.

Tests added: 18 unit (cart pricing and bill-discount proration, 5% discount limit, below cost, payment split with
change, expected cash D1) and 45 integration (`shifts.int.test.ts` 12, `sales.int.test.ts` 33): packs and produce by
weight, FEFO batches and expired never sold, every short item listed with nothing written, price change forces a
reprice, idempotent completion (same key, no key, three simultaneous completes), two cashiers racing for the last
item, discount approval by PIN or inbox and its invalidation when the cart changes, below-cost, restricted products
(Admin only), credit within limit with a 30-day invoice, over limit, Admin exception, paused customers, D1 cash close,
variance approval and rejection, force close, stale shift, day close and its lock.

How it works (decisions beyond the spec, GDAS to review the first four):

- **An approval is tied to a fingerprint of the cart** (customer, lines, prices, discounts, total). Change anything
  after approval and it stops counting, so a manager approves exactly what is sold.
- **A store day closes when its last shift closes, and a closed day takes no new shift**, for anyone, that day.
  `docs/05` §10 says the day is locked but not who may reopen it; I did not build the Admin `CLOSED_DAY_EDIT` reopen.
  Consequence: if the only open shift is closed at 3 pm, nobody can open another that day. Needs GDAS's answer.
- **Closing a shift needs all held carts completed or voided first**; a manager's force-close voids them.
- **A difference over ₦500 puts the shift in a new state, `PENDING_VARIANCE`** (not in the data model). The cashier
  cannot sell or open another shift until a manager approves it; a rejection reopens the shift for a recount.
- Attendants see "needs manager approval" on a line, never the cost behind it; below-cost is re-checked at completion
  because the average cost can move. Admin cashiers need no restricted-product approval; Ops cashiers still do.
- Only the cashier edits a cart; an Ops Manager or Admin may step in. Stock is taken in product order so two sales do
  not wait on each other in opposite directions, and a short line is rolled back with a savepoint so the cashier is
  told every short item at once.
- Credit exceptions only cover going over the limit, not unapproved or paused credit, and need the credit amount when
  asked for.
- Endpoints beyond `docs/06`: `POST /sales/:id/reprice`, `POST /sales/:id/approvals` (one route for discount,
  restricted product and credit exception instead of `/discount-approval`), `PATCH /sales/:id` (parked-cart label),
  `POST /shifts/:id/force-close`, `GET /shifts/store-days`.

**Full regression, end of slice 2** (shared + API only; the web app was not touched and its tests were not rerun):
shared unit 98 of 98, API unit 129 of 129, API integration 244 of 244 in 17 files (Phase 1's 172 plus Phase 2's 72),
lint and Prettier clean on every changed file, types clean. The API integration run took 46 minutes on this machine.
One Phase 1 unit test (`image.test.ts`, a 12-megapixel resize) timed out at vitest's 5 s default on this slow machine,
even alone; it now has a 60 s allowance. Its assertions never failed.

Found while testing: the Redis 5.0.14 build warns that BullMQ recommends 6.2 or newer (everything passes, but it is
noise and a risk). When a native Redis 6.2+ for Windows is available, switch to it in `scripts/local/services.ps1`.

Not yet built in this slice: the receipt number's PDF, email and print view, the thank-you SMS, cash refunds in expected
cash (arrive with returns), the end-of-day summary job, prescription linking (Phase 4), and every screen.

### 2026-11-21 — Phase 2, slice 1: customers and receivables (backend)

Done: migration `20261121000000_phase2_customers_receivables` (5 enums, 5 tables, money CHECK constraints), pure credit
rules in `packages/shared/src/calc/credit.ts`, `customers` and `receivables` API modules, new `CustomerPayment`
permission subject, `scripts/local/services.ps1` (native services, no Docker).

Tests added: 23 unit (credit: examples C1 and C2, due dates, aging buckets, status, auto-pause) and 27 integration
(`customers.int.test.ts`: phone and duplicates, role views, credit control and audit trail, payment allocation incl. C2
against a real database, three simultaneous payments never overpay, store scoping, cancel and write-off, aging,
statement, consent, merge). The field-visibility sweep now also covers 7 customer and receivables endpoints.

Found while testing (all fixed or explained):

- My own merge code would have broken the new `cash-only has no limit` CHECK; fixed (the retired record gets limit 0).
- **Concurrency test flaked on this machine.** One of 20 parallel sales failed with Prisma `P2028` ("unable to start a
  transaction"), a connection-wait timeout while the CPU was at 100%, not an oversell (exactly 10 sold in every run).
  The two concurrency tests now allow a long wait for a connection (`POOL_PATIENT`). Worth knowing: under heavy load the
  API itself can return that error, not only the tests.

Decisions beyond the spec (GDAS to review the first two):

- **Credit changes are four endpoints** (`/customers/:id/credit/approve|limit|pause|reinstate`) instead of one
  `POST /customers/:id/credit`, because each has different rules. Merge is `POST /customers/:id/merge`, write-off is
  `POST /invoices/:id/write-off` (as in docs/06). Both are ADMIN only, through the `Credit` subject.
- **A customer who still owes money cannot be deactivated**, and a merged duplicate is retired (inactive, phone freed,
  `mergedIntoId` set), never deleted.
- Attendants see a customer's status, balance and available credit but **not the credit limit** (docs/03 §4 says
  "available credit and status only"); the supply officer sees only supply buyers and only name and contact details.
- Payments: an attendant must name their own store; cash always needs a store; `CREDIT` is rejected as a payment
  method. A payment can be allocated to an invoice once; the remainder stays on the payment for later allocation.
- `customerOutstanding` and `outstanding` joined the field-name table (customer balances are `SELLING_PRICE_STORE`).
- Not yet built in this slice: `POST /invoices/:id/send` (needs notifications and PDFs), the overdue job and auto-pause
  job (slice 5; `ReceivablesService.markOverdue` and `CustomersService.autoPause` exist for them), statement PDF, and
  adding sales and prescriptions to the merge when those tables exist.

### 2026-11-20 — Phase 1 foundation

Done: everything in the Phase 1 table above, API and screens. 172 integration tests (real Postgres, Redis, S3), 223
unit and component tests, 15 browser tests. Phase 0's integration smoke test now also passes, through the shared
harness.

Defects found by the tests while building (all fixed):

- **Double dispatch.** Two simultaneous dispatches of one transfer both read it as APPROVED and both moved stock. Every
  workflow action now locks the document row first (`SELECT … FOR UPDATE`). The same pattern is used for counts and
  adjustments.
- **Ops could create locations.** The matrix gives units and locations to Admin only; Ops now read only.
- **Download file names.** The `Content-Disposition` sanitiser had `\\r` instead of `\r`, so it replaced the letter "r"
  and let a carriage return through. Found only by running against a real S3 server.
- **Audit redaction hid `viaPin`.** The pattern `pin$` matched any key ending in "Pin". Now only a key named `pin`.
- **Decrypting an empty value failed**, and the in-memory test stand-in for approvals hid that real handlers
  refuse requests for documents that do not exist (tests now use a type with no handler where the document is fake).
- CASL 7's default matcher ignores `$or`, so "transfer into or out of my location" is two rules, not one.
- Prisma serialises `Decimal` without trailing zeros (`"1100"`, not `"1100.0000"`), so screens format money and
  quantities with `formatNaira` and `qty()` instead of trusting the string.

Decisions that go beyond the spec (also listed under Assumptions): see below. The ones GDAS should look at first are
the transit-loss accounting, blind counts and the PIN switch restriction.

### 2026-11-20 — Phase 0 scaffold

Done: everything in the checklist above. 77 unit/component tests (shared 27, api 34, web 16) + 8 Playwright smoke
tests, all passing; lint, format, typecheck, build and `prisma validate` clean.

Defects found by the tests while building (fixed):

- CSRF rejections carried `requestId: "unknown"` because the CSRF middleware ran before pino assigned the ID.
  A `requestIdMiddleware` now runs first.
- The sidebar `<nav>` had no accessible name and two navs shared one label. Now "Main navigation" and "Quick navigation".
- The dashboard would have shown "Server: Not working" when only the database was down (503 body ignored). Fixed.
- BullMQ 6 no longer exposes the raw Redis client, so the Redis health check uses a queue round trip (`isPaused()`).

What exists beyond the checklist because later phases depend on it: `AppError` + error codes/statuses in shared,
`createZodDto`, the retry/backoff schedule from `02` §5 (30 s, 2 m, 10 m, 30 m, 2 h) with tests, `RolesGuard`,
field-class visibility table transcribed from `03` §4 and pinned by tests.

Not done on purpose: no Prisma models (Phase 1), no login (Phase 1), no rate limiting (belongs with auth), no Sentry
(no DSN yet; add with the first deployed environment), no Recharts / TanStack Table (add when first screen needs them),
no route-level code splitting (web bundle is 564 kB / 179 kB gzip; do it when real screens land).

## Assumptions made

- The Admin's own approval requests are approved as they are raised (2026-12-16, owner asked that the Admin not send for
  approval). The Admin could already approve their own; this removes the second press. Payroll runs keep their final
  Admin approval (D22) and Send buttons still wait for a person (D11).
- Supply order PDF (2026-12-03, open question to GDAS): an order to our own store shows the value at cost (the
  transfer's cost per kg) to the Admin and Operations Manager, marked as not a sale; the supply officer's copy has
  quantities only. Change if GDAS wants own-store deliveries without amounts.
- Pay entered on a new employee (2026-12-03): a salary or weekly fixed pay is saved as Basic salary and counted for
  pension; a day or hour rate is saved as that rate and not counted for pension (the pay-component default). Either can
  be changed on the employee's page. Confirm with GDAS's accountant.
- Phase 1 schema: relations to tables from later phases (vendor, employee, expense, supply order, harvest, invoice)
  are plain nullable String columns; the FKs are added by the phase that creates the target table.
- Actor columns (createdById, approvedById, requestedById ...) are indexed plain Strings holding a User id, not
  FKs (users are never deleted; avoids dozens of named relations).
- `ActiveIngredient` is a minimal table (id, name) so `ProductIngredient` exists now; Phase 4 extends it.
- Expense categories are not seeded yet: that table belongs to Phase 5 (data-model §11).
- Seed is create-if-missing, so re-running it never overwrites an Admin's change. Seeded admin has `mustChangePassword = true`.

Phase 1 decisions (GDAS to review the first three):

- **Transit loss.** If a transfer arrives short, only what arrived is booked in at the destination. The shortfall is
  neither at the source nor the destination until an Ops Manager or Admin approves the loss; then it is brought in at
  cost and written off as WASTE in one step (so the loss is visible with its value). `docs/modules/inventory` §3 says
  "WASTE at the destination after review"; this is how I made the ledger add up in the meantime. Receiving more than
  was sent is refused.
- **Counts.** A line is compared with the books **as they were when it was counted** (ledger up to that moment), so a
  sale after counting is not blamed on the counter. Lines left uncounted are skipped, not treated as zero. Attendants
  and farm managers never see expected quantities (setting `inventory.blindCounts`, default true).
- **PIN switch** only opens accounts that do not need two-step verification (not Admin, not Ops). Admin and Ops use
  their PIN for on-the-spot approval instead.
- A rejected transfer goes back to DRAFT (there is no REJECTED status) so its author can fix and resubmit it.
- Admin and Ops transfers skip approval. Adjustments need approval from someone else, except an Admin approving their
  own (`docs/03` §3).
- Imports run inside the request (up to 5,000 rows) rather than on the worker queue; if real files are larger, move the
  validate step onto the `imports` queue. An import can add and update but cannot change opening stock that was already
  imported with a different quantity (use an adjustment).
- Opening stock refuses a location once it has any non-OPENING movement; the movement date is `system.goLiveDate` when set.
- Selling prices cannot be back-dated through the screens (a past price would rewrite what earlier sales should have
  charged); the importer may use past dates for go-live prices. Settings cannot be back-dated at all.
- A product's SKU, base unit, type and batch tracking freeze once any stock has moved. A pack's size freezes too.
- Reversing a receipt that has since been sold fails (INSUFFICIENT_STOCK) instead of going negative.
- Password deny-list is a ~100 entry stand-in; the policy asks for the top 10,000. Replace `common-passwords.ts`
  (one array, no other change needed).
- `SESSION_SECRET` is currently unused: sessions are random ids in Redis, not signed cookies. It stays in the config so
  adding signed cookies later needs no new secret.
- Audit "grants" in `docs/03` §6 are replaced by triggers (see the table above). A real separate low-privilege database
  role for the app is still worth doing at deployment time.
- Not built, on purpose: `AlertState` rows and alert emails (Phase 3 notifications), reorder-list and draft POs
  (Phase 3), requisitions and piggery issues.
- API additions beyond `docs/06`: `POST /users/:id/resend-invite`, `POST /stock-counts/:id/items`,
  `GET /approvals/pending-count`, `GET /dashboards/me`, `/imports/*`, `/files/*`, `/jobs/integrity-check/{run,last}`.

<!-- spec ambiguities resolved by the developer, with reasoning; GDAS to review -->

- **Repo root is `gdas-brief/`**, not its parent. `docs/02` §3 shows the repo root containing `docs/` and `CLAUDE.md`,
  which matches that folder. A second `CLAUDE.md` sits in the parent `GDAS/`; it is a copy and was left alone.
- **Pinned versions where the newest breaks something:** TypeScript 5.9 (typescript-eslint supports `<6.1`; `latest`
  resolved to 7.0); Vitest 4 (Vitest 5 needs Node ≥ 22.12); Prisma **7.10.1** (npm's `latest` tag points at an 8.0 release
  candidate); `@types/node` 20; happy-dom instead of jsdom (jsdom pulls undici 8, which needs newer Node).
  Revisit when the dev machine moves to Node 24.
- **Node:** spec says Active LTS (24 in Nov 2026). `.nvmrc` = 24, Docker and CI use 24, `engines` stays `>=20.19` so
  the current dev machine can still install and run unit tests. Node 20 reached end of life in April 2026; upgrade it.
- **Prisma 7 conventions:** `prisma.config.ts` holds the datasource URL, the client is generated to
  `apps/api/src/generated/prisma` (gitignored, regenerated by `build`, `typecheck`, `test`, `test:int`) and the
  `PrismaService` uses the `@prisma/adapter-pg` driver adapter.
- **`@gdas/shared` is built (tsup, ESM + CJS) and consumed from `dist/`.** Root scripts build it first. `pnpm dev`
  keeps it rebuilding in watch mode.
- **Bull Board not added.** Phase 0 allows "Bull board protected (ADMIN) or Jobs screen stub". Built the stub:
  `GET /api/v1/jobs/status`, ADMIN only. Until Phase 1 builds login it answers 401 to everyone, by design.
- **`RolesGuard` is a stand-in** for CASL (Phase 1). It reads `req.user`, which nothing sets yet.
- **Health returns 503 when degraded** (same JSON body) so an uptime monitor alerts without parsing it. Queue lag is
  "degraded" above 1,000 waiting jobs.
- **CSRF** is double-submit with an HMAC-signed token in the readable `gdas_csrf` cookie (not `csurf`, which is
  deprecated). `GET /api/v1/csrf` returns it for the SPA. Webhook paths under `/api/v1/webhooks/` skip CSRF and must
  verify provider signatures instead.
- **`.env.example` placeholders** (`change-me…`) now satisfy the length rules so a fresh clone boots. The config
  schema **rejects them when `NODE_ENV=production`**, and production also requires `EMAIL_PROVIDER=ses` and
  `SMS_PROVIDER=termii`. A local `.env` (copied from the example, gitignored) was created for development.
- **nginx config is `docker/nginx.conf.template`** (not `nginx.conf` as `02` §3 lists) because the official image
  renders templates with `SERVER_NAME` and `API_UPSTREAM`. Compose file is `docker/docker-compose.prod.yml`
  (`02` §3 path; `10` Phase 0 says `docker-compose.prod.yml` without the folder).
- **Theme** follows the device by default (`07` §1) with a per-device override stored in localStorage (try/catch).
- **No git repository exists yet.** Nothing has been committed. Run `git init` and commit when ready; suggested first
  commits: `chore: scaffold monorepo`, `feat(api): bootstrap`, `feat(web): shell`, `ci: workflows and docker`.

## Needs GDAS input

<!-- copy items from docs/12-open-items.md as they become relevant; add new questions -->

- **Agro-input workbook: which active ingredient is right?** (from `Agro-input inventory.xlsx`, 30 Nov 2026). The 70
  ingredients in it are now the list products choose from (`packages/shared/src/active-ingredients.ts`), and products with
  the same names are linked to theirs by the base seed (`apps/api/prisma/seed/gdas-product-ingredients.ts`). These were
  left unlinked because the workbook disagrees with itself: **Dragon super 1L** (paraquat dichloride in one row,
  glufosinate ammonium in another, same batches); **Finis 1L** (glyphosate/paraquat vs glufosinate); **Total force 20g**
  (azoxystrobin, a fungicide, on the insecticide sheet with "verify on label"); **Miaohaha 20ml** (active not stated).
  Also to check: NAFDAC number A5-0413 is on both Finis 1L and Force up 1L, and A10-100883 on both Dragon super and Para
  Super; Tihan, Tuta force and Velum prime appear twice on the insecticide sheet. Mode-of-action groups (IRAC/FRAC/HRAC)
  are not filled in for any ingredient: GDAS's agronomist should add them, since the rotation warning uses them.
- **The real products are in the local catalogue (30 Nov 2026), not yet on any server.** 134 products and 95 packs from the
  workbook went in through Settings, Imports (SKUs INS-, FUN-, HRB-, FRT-, SOL-, SED-, NUR-, TLS- so they never clash
  with the catalogue's own numbering); 99 are linked to their ingredients. Still needed from GDAS: selling prices, opening
  stock (quantities, batches and expiry dates; the workbook's batches and expiries are not stock yet), and reorder levels.
  Agriguard, Banko plus, Ofran, Wormforce and Multi K have no pack size in the workbook, so they are counted "each" and
  cannot be dosed by the advisory screens until their size is known. Vendors and their phone numbers were not imported.

- **Q29 When does low stock become "out soon" on the dashboard?** Built with the default: at or below half of the reorder level
  (setting `inventory.outSoonFraction` = 0.5); nothing left is "out"; at or below the reorder level is "low". Needed: GDAS's own
  rule, which may be days of cover rather than a fraction.
- **Q30 Monthly margin target for the dashboard bullet chart.** Built with 20% (setting `dashboard.marginTargetPct`). Needed: the
  real target.
- **Hazard class on advisory options.** The design shows a hazard class beside PHI and withdrawal periods, but no such field exists
  in the data model, so it is not shown. Needed: whether GDAS wants one and where it comes from (it must come from approved
  knowledge-base rows, never invented).
- **Expected yield for crop cycles.** The design's "62% harvest done" bar needs an expected yield, which is not recorded. The
  dashboard shows how much of the harvest has been shared out instead.

- Q10 SMS sender ID registration (start now; long lead time). Needed: a Termii account and the "GDAS" sender ID
  registered for Nigerian networks. Nothing can be sent to real phones until this is approved.
- Q11 Email domain DNS access. Needed: the domain GDAS will send from and someone who can add SPF, DKIM and DMARC
  records (Amazon SES gives the values). Required before receipts, POs and payslips can be emailed.
- Q12 Company details and logo for documents: legal name, RC number, addresses, phones, email, logo, bank details for
  customer payments. Receipts, invoices and POs use placeholders until then.
- Q21 Hosting region and data-residency expectations (NDPA). Default AWS af-south-1. Needed before the production
  runbook below is executed.
- **Returns policy on receipts.** The foot of every receipt prints `sales.returnsPolicyText` ("Please keep this receipt.
  Goods can be returned with this receipt."). What is GDAS's actual policy and is there a time limit? Should the system
  also refuse returns after N days? Interim default: no limit, and the wording above.
- **Day close and a late shift.** The day closes when the last open shift closes, and then no shift can be opened that
  day (docs/05 §10 says the day is locked). If an attendant closes at 3 pm and a colleague arrives at 4 pm, the colleague
  cannot sell until tomorrow. Should an Admin be able to reopen a closed day (the spec's `CLOSED_DAY_EDIT`), or should
  the day only close at an agreed time? Interim default: no reopening.
- Q22 Second Admin account / recovery owner. The system refuses to remove the last Admin; a second person avoids a lockout.
- Q01 Confirm weighted average cost (default used everywhere; the cost of stock sold, transferred and written off
  depends on it).
- Confirm the Phase 1 decisions under "Assumptions made" that change what staff see: how a transfer shortfall is
  booked (transit loss after approval), blind counts for attendants, and that Admin and Ops cannot use PIN switch.
- How do staff without an email address get their sign-in link? Today the Admin sees a one-time link on screen and
  hands it over; password reset by email only works for people who have an email.
- Which phone numbers receive sign-in alerts? Not needed until SMS exists (Phase 2).
- Also needed before go-live, not now: a domain name for the web app (`SERVER_NAME`), and an AWS account for S3, SES
  and the managed PostgreSQL.

- **Advisory content (Q19, Q20).** GDAS must supply the real knowledge base: which crops and animals, which problems and
  symptoms, and every protocol (product, dose, schedule, pre-harvest and withdrawal periods, protective equipment), each with a
  source such as the product label. The system will not ship any dosage of its own; the import templates are ready in
  `docs/08`. Someone at GDAS (Admin or Operations Manager) must own it and review each protocol at least yearly
  (`advisory.protocolReviewMonths`). Also needed: **which products are restricted** (Admin sets the flag per product) and the
  wording of the two safety statements on screens and prescriptions (`docs/modules/advisory.md` §8).
- **Units of dosed products (found in Phase 4, slice 3).** A dose is worked out in the product's base unit, so every product that
  is dosed needs a measurable base unit (ml or g) with a pack such as 250 ml. A product recorded "per bottle" (base unit BOTTLE)
  cannot be given a dose in ml. Before go-live, set the base unit of each agro-chemical and veterinary product this way, or
  tell us a different convention (for example a "ml per bottle" field).
- **How long is a "season" for the maximum-applications warning?** We count a customer's prescribed applications of a product over
  the last 120 days (`advisory.applicationsWindowDays`). Tell us the right length, and whether applications of the same active
  ingredient (not only the same product) should count.
- **Who may issue a prescription.** The spec makes Admin, Operations Manager and store attendants advisors by default
  (decision D05). Confirm that every attendant should be one, or name who is.

## Conflicts found in the spec

<!-- document, section, conflict, resolution chosen -->

| Documents                                                   | Conflict                                                                                                                   | Resolution                                                                |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `.env.example` vs `02` §2 (AES-256-GCM key)                 | The example's `FIELD_ENCRYPTION_KEY=base64:change-me` decodes to 9 bytes, so a copied file could never pass key validation | Example changed to a valid 32-byte dev placeholder; production rejects it |
| `02` §3 vs `10` Phase 0                                     | `docker-compose.prod.yml` location (`docker/` vs root)                                                                     | Used `docker/`                                                            |
| `CLAUDE.md` ("Node.js Active LTS") vs dev machine (Node 20) | Cannot run Testcontainers locally                                                                                          | See "Not yet verified"                                                    |

## Runbook

<!-- deployment, backup, restore test, rotation of secrets -->

**For the real server use `docs/17-contabo-vps-runbook.md` (Contabo VPS with Dokploy).** The set-up, TLS and deploy steps below are the
older plan with a managed database (`docker-compose.prod.yml`), kept for reference; the restore test table and secret rotation still apply.

### One-time server setup

1. Linux VM, 2 vCPU / 4 GB RAM minimum (4 GB+ recommended: Chromium). Firewall: only 80 and 443 public; SSH restricted
   by IP or via SSM; the database is never public.
2. Install Docker Engine and the compose plugin. Create a deploy user in the `docker` group. Enable unattended security updates.
3. Provision: managed PostgreSQL (automated daily backups and point-in-time recovery **on**), a private S3 bucket
   (`S3_BUCKET`) with the lifecycle rule from `02` §6, an SES identity for the sending domain, and a second bucket or
   account for off-site dumps.
4. Clone the repo to `/opt/gdas-repo` and link its `gdas-brief` folder: `ln -s /opt/gdas-repo/gdas-brief /opt/gdas`. Create `/opt/gdas/.env.production` from `.env.example`:
   real `SESSION_SECRET` (64 random chars), `CSRF_SECRET` (32+), `FIELD_ENCRYPTION_KEY` (`openssl rand -base64 32`,
   prefixed `base64:`), `DATABASE_URL` (managed Postgres, `sslmode=require`), `EMAIL_PROVIDER=ses`,
   `SMS_PROVIDER=termii`, `SMS_ALLOWLIST` empty, plus `SERVER_NAME`, `IMAGE_TAG`, `REDIS_PASSWORD`.
   `chmod 600`. **Back up the three secrets in a password manager: losing `FIELD_ENCRYPTION_KEY` makes encrypted bank
   details and 2FA secrets unrecoverable.** The app refuses to start in production with any `change-me` placeholder.
5. Point DNS for `SERVER_NAME` at the VM.

### TLS (first boot)

nginx cannot start without certificates, so issue them first:

```
docker run --rm -p 80:80 -v gdas_letsencrypt:/etc/letsencrypt certbot/certbot certonly \
  --standalone -d "$SERVER_NAME" -m <ops-email> --agree-tos --no-eff-email
```

The `certbot` service then checks every 12 hours, using the shared `certbot-www` webroot, and nginx reloads once a day to pick up a
new certificate (`docker/reload-nginx-daily.sh`, in the web image).

### Deploy a release

```
cd /opt/gdas && git pull
export IMAGE_TAG=$(git rev-parse --short HEAD)
docker compose -f docker/docker-compose.prod.yml --env-file .env.production build
docker compose -f docker/docker-compose.prod.yml --env-file .env.production --profile tools run --rm migrate
docker compose -f docker/docker-compose.prod.yml --env-file .env.production up -d
curl -fsS https://$SERVER_NAME/api/v1/health
```

Take a manual database snapshot before any release that contains a migration. Migrations are forward-only; to roll
back code, redeploy the previous `IMAGE_TAG` (only safe if the migration was additive).

### Backups

- Managed Postgres: automated daily backups + point-in-time recovery.
- Nightly encrypted `pg_dump` to the separate bucket/account, retained 35 days, monthly dumps kept 12 months (cron on
  the VM: `scripts/ops/backup-db.sh`).
- S3 files bucket: versioning on.

### Restore test (quarterly)

Restore the latest dump into a scratch database, run `prisma migrate status`, boot the api against it and run the
health check. Record date, dump used, time taken and result here:

| Date | Dump | Result            | Notes |
| ---- | ---- | ----------------- | ----- |
| —    | —    | not yet performed | —     |

### Monitoring

Uptime monitor on `/api/v1/health` (returns 503 when the database, Redis or queues are unhealthy), disk and CPU
alarms, Sentry (to be wired), BullMQ failed-job alert to Admin (Phase 3).

### Secret rotation

| Secret                                | Effect of rotating                                              | Procedure                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SESSION_SECRET`                      | Signs out everyone                                              | Change, redeploy                                                                                                                                                                                                                                                                                                                                                                             |
| `CSRF_SECRET`                         | Browsers fetch a new token automatically on the next request    | Change, redeploy                                                                                                                                                                                                                                                                                                                                                                             |
| `FIELD_ENCRYPTION_KEY`                | Existing encrypted values become unreadable unless re-encrypted | Take a database snapshot. Run `OLD_FIELD_ENCRYPTION_KEY=<old> FIELD_ENCRYPTION_KEY=<new> pnpm --filter @gdas/api db:reencrypt --dry-run`, then without `--dry-run`; it rewrites everything in one transaction or nothing. Update `.env.production` and redeploy straight after. Add each new encrypted column to `COLUMNS` in `apps/api/scripts/reencrypt-fields.ts` when its table is built |
| Database, SES, Termii, S3 credentials | Service stops until updated                                     | Change in provider, update `.env.production`, redeploy                                                                                                                                                                                                                                                                                                                                       |
