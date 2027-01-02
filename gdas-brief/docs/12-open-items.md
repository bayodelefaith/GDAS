# 12. Open items and default settings

Build with the defaults below. Items marked **GDAS** need confirmation from GDAS before go-live; track them in
`PROGRESS.md` → "Needs GDAS input". All are settings (data), so changing them later needs no code change.

## 1. Questions for GDAS (with interim defaults)

| # | Item | Interim default | Needed by |
|---|---|---|---|
| Q01 | Confirm **weighted average cost** as the costing method (vs FIFO by batch) | WAC per product per location | Phase 1 |
| Q02 | Attendant discount limit | 5% of sale subtotal | Phase 2 |
| Q03 | Refund amount needing Ops/Admin approval | ₦20,000 | Phase 2 |
| Q04 | Cash variance tolerance at day close | ₦500 | Phase 2 |
| Q05 | Credit terms (days to due date) | 30 days | Phase 2 |
| Q06 | Auto-pause credit after N days overdue (or disable) | 30 days, enabled | Phase 2 |
| Q07 | Expense approval threshold (Ops ≤, Admin >) | ₦100,000 | Phase 5 |
| Q08 | Receipt printer model(s) and paper width (58/80 mm); barcode scanners | Browser print, 80 mm and 58 mm styles | Phase 2 |
| Q09 | Store opening hours (for quiet hours and day close expectations) | Quiet hours 07:00–20:00 | Phase 2 |
| Q10 | SMS provider account and **sender ID registration** ("GDAS") — long lead time | BulkSMSNigeria (D45), set up by the Admin in the app; the account and sender ID approval are still GDAS's to do | Phase 2 |
| Q11 | Email sending domain and DNS access (SPF/DKIM/DMARC) | `notifications@<gdas-domain>` | Phase 2 |
| Q12 | Company details for documents: legal name, RC number, addresses, phones, email, logo, bank details for customer payments | placeholders | Phase 2 |
| Q13 | Payslip password scheme | Per-employee 6-digit code set by Admin/Ops, given in person | Phase 6 |
| Q14 | Tax rule set sign-off by GDAS accountant: bands (esp. top bands), pension base, NHF base and opt-in policy, weekly method, minimum wage exemption | Values in `05` §18 | Phase 6 (before first live run) |
| Q15 | Which weekly staff are pensionable | `pensionApplies = true` unless set false | Phase 6 |
| Q16 | Monthly pay day; weekly pay day | Last working day; Friday | Phase 6 |
| Q17 | Bank for salary payments and its bulk-upload file format | Generic CSV | Phase 6 |
| Q18 | VAT / withholding tax treatment on purchases and sales | Not applied; optional fields on vendor invoices | Phase 3 |
| Q19 | Knowledge base content owner and initial scope (crops, animals, products) | Empty in production; GDAS imports | Phase 4 |
| Q20 | Restricted product list | Flag per product, set by Admin | Phase 4 |
| Q21 | Hosting region and data-residency expectations (NDPA) | AWS af-south-1 (Cape Town) | Phase 7 |
| Q22 | Second Admin account / recovery owner | Recommend second Admin | Phase 1 |
| Q23 | Data retention periods (messages, login history) | 2 years; business records indefinitely | Phase 7 |
| Q24 | Go-live date (opening stock date) | set at Phase 7 | Phase 7 |
| Q25 | Farm production cost method for harvest transfers (running average per cycle, Admin override) | as `05` §16 | Phase 5 |
| Q26 | Supply waste alert threshold | 10% | Phase 5 |
| Q27 | Working days per month for absence deductions | 22 | Phase 6 |
| Q28 | Expense categories final list | seed list in data model §11 | Phase 5 |
| Q29 | When does low stock become "out soon" on the dashboard? (`inventory.outSoonFraction`) | At or below half of the reorder level; nothing left is "out" | Phase 6 UI |
| Q30 | Monthly margin target for the dashboard bullet chart (`dashboard.marginTargetPct`) | 20% | Phase 6 UI |
| Q31 | How big a move in someone's net pay should the Admin be asked to look at on a payroll run? (`payroll.reviewPayChangePct`) | 10% up or down since the last paid run | Phase 6 UI |
| Q32 | How many more overtime hours than the last paid run count as a spike? (`payroll.reviewOvertimeSpikeHours`) | 20 hours | Phase 6 UI |

## 2. Settings defaults (seed)

| Key | Default | Notes |
|---|---|---|
| `system.timezone` | `Africa/Lagos` | fixed |
| `system.currency` | `NGN` | fixed |
| `system.goLiveDate` | null | Q24 |
| `inventory.allowNegativeStock` | false | |
| `inventory.costingMethod` | `WAC` | Q01 |
| `inventory.reorderLookbackDays` | 56 | |
| `inventory.defaultCoverDays` | 14 | |
| `inventory.defaultLeadTimeDays` | 7 | |
| `inventory.expiryWarnDays1` | 90 | |
| `inventory.expiryWarnDays2` | 30 | |
| `inventory.transferRequiresApproval` | true | |
| `inventory.blindCounts` | true | attendants/farm managers |
| `sales.attendantDiscountLimitPct` | 0.05 | Q02 |
| `sales.refundApprovalThreshold` | 20000.00 | Q03 |
| `sales.cashVarianceTolerance` | 500.00 | Q04 |
| `sales.creditTermsDays` | 30 | Q05 |
| `sales.creditPauseDaysOverdue` | 30 | Q06 |
| `sales.creditAutoPauseEnabled` | true | Q06 |
| `sales.reminderDaysBeforeDue` | 3 | |
| `sales.reminderRepeatDays` | 7 | |
| `purchasing.poApprovalThreshold` | 200000.00 | D21 (decided) |
| `purchasing.unsentReminderHours` | 24 | |
| `purchasing.priceVariancePct` | 0.02 | |
| `purchasing.vendorDueWarnDays` | 3 | Vendor invoices due within this many days are listed in the daily payment alert |
| `advisory.defaultKnapsackLitres` | 15 | |
| `advisory.defaultSprayVolumeLPerHa` | 300 | |
| `advisory.rotationWindowDays` | 21 | |
| `advisory.defaultFollowUpDays` | 7 | |
| `advisory.protocolReviewMonths` | 12 | |
| `advisory.repeatProblemWindowDays` | 30 | |
| `advisory.applicationsWindowDays` | 120 | Earlier prescriptions count towards the maximum applications per season within this many days |
| `advisory.safetyStatement` | see advisory.md §8 | Printed on every prescription; wording to be confirmed by GDAS |
| `advisory.animalSafetyStatement` | see advisory.md §8 | Printed on animal prescriptions |
| `supply.wasteAlertPct` | 0.10 | Q26 |
| `finance.expenseApprovalThreshold` | 100000.00 | Q07 |
| `payroll.workingDaysPerMonth` | 22 | Q27 |
| `payroll.weekStartsOn` | MONDAY | |
| `payroll.weeklyPayDay` | FRIDAY | Q16 |
| `payroll.monthlyPayDay` | LAST_WORKING_DAY | Q16 |
| `notifications.quietHoursStart` | `07:00` | Q09 |
| `notifications.quietHoursEnd` | `20:00` | Q09 |
| `notifications.smsPerHour` | 300 | |
| `notifications.smsLowBalance` | 1000 (units/credits) | |
| `notifications.smsSenderId` | `GDAS` | Q10 |
| `notifications.emailFrom` | `GDAS <notifications@example.com>` | Q11 |
| `reports.weeklySummaryCron` | `0 18 * * 6` | D18 (decided) |
| `reports.weeklySummaryRecipients` | all ADMIN users | D18 (decided) |
| `reports.monthEndPackTime` | `20:00` | |
| `security.idleTimeoutMinutesAdminOps` | 15 | |
| `security.idleTimeoutMinutesOthers` | 60 | |
| `security.posLockMinutes` | 5 | |
| `security.absoluteSessionHours` | 12 | |
| `company.*` | placeholders | Q12 |
