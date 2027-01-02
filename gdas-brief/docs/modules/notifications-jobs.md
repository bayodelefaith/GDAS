# Module: Notifications and scheduled jobs

Channels: **EMAIL, SMS, IN_APP**. No WhatsApp. All sends go through queues; nothing is sent inline in a request.

## 1. Providers

- `EmailProvider` interface: `send({to[], cc[], subject, html, text, attachments[]}) → providerMessageId`.
  Implementations: `SesEmailProvider` (production/staging), `SmtpEmailProvider` → Mailpit (development).
  Domain must have SPF, DKIM, DMARC (deployment checklist). Bounce/complaint notifications via SES → SNS → webhook
  `POST /webhooks/ses` (verify signature) → update `OutboundMessage.status` BOUNCED, flag contact.
- `SmsProvider` interface: `send({to, text}) → providerMessageId`, `balance()`, `problem()`. `ConfiguredSmsProvider` sends through
  the company the Admin set up in Settings > Text messages (D45, table `sms_accounts`, API `/sms-settings`, Admin only), read at
  each send: `BulkSmsNigeriaProvider` (GDAS's own) or `TermiiSmsProvider`. With none set up, texts are SUPPRESSED with the reason in
  production and written to the log in development. `SMS_ALLOWLIST` limits texts to test numbers.
  Another company is one more class behind `SmsGateway` and one more value in `SmsCompany`.
- Texts are put in plain SMS characters before sending (₦ becomes N, curly quotes straight), so a page holds 160 characters, not 70.
  The message log keeps the original wording.
- Delivery reports: `POST /webhooks/sms?token=...`. The token is worked out from `FIELD_ENCRYPTION_KEY`. BulkSMSNigeria is given the
  address with every text; for Termii the Admin pastes it on the Termii dashboard (the page shows it).
- In-app: `InAppNotification` rows + bell count; polling every 60 s (no websockets needed in v1).

## 2. Templates

`NotificationTemplate` (key, channel, version, subject, body, allowedFieldClasses). Defaults shipped in `apps/api/templates/`
and seeded; ADMIN edits create a new version. Preview with sample data. Handlebars with helpers `money`, `date`, `kg`.
Rendering refuses variables whose field class is not in `allowedFieldClasses` (prevents leaking cost to wrong recipients).

Template keys (minimum):
```
sale.receipt (EMAIL)                 sale.thank_you (SMS)
customer.payment_receipt (EMAIL)     customer.reminder_due (EMAIL, SMS)    customer.reminder_overdue (EMAIL, SMS)
customer.statement (EMAIL)           invoice.send (EMAIL)                  prescription.send (EMAIL)
po.send (EMAIL)                      po.send_notice (SMS)                  po.revised (EMAIL, SMS)    po.cancelled (EMAIL, SMS)
payslip.send (EMAIL)
alert.low_stock (EMAIL, IN_APP)      alert.expiry (EMAIL, IN_APP)          alert.expired (EMAIL, IN_APP)
alert.po_late (EMAIL, IN_APP)        alert.po_unsent (IN_APP, EMAIL)       alert.po_split (IN_APP, EMAIL)
alert.vendor_payment_due (EMAIL, IN_APP)  alert.receivable_overdue (IN_APP)  alert.credit_paused (IN_APP, EMAIL)
alert.cash_variance (IN_APP)         alert.waste_threshold (IN_APP)        alert.discount_unusual (IN_APP)
alert.message_failed (IN_APP)        alert.sms_balance_low (EMAIL, IN_APP) alert.integrity_mismatch (EMAIL, IN_APP)
alert.login_lockout (EMAIL, IN_APP)  alert.new_device (EMAIL)              alert.bank_detail_changed (IN_APP, EMAIL)
approval.requested (IN_APP, EMAIL)   approval.decided (IN_APP)
task.farm_digest (EMAIL)             supply.deliveries_due (EMAIL, IN_APP) advisory.follow_ups_due (IN_APP)
report.weekly_summary (EMAIL)        report.end_of_day (EMAIL)             report.month_end_pack (EMAIL)
payroll.submitted (IN_APP, EMAIL)    payroll.attendance_missing (IN_APP)   auth.password_reset (EMAIL)  auth.invite (EMAIL)
```

## 3. Event → message matrix

| Event | Channel(s) | Recipients | Gate |
|---|---|---|---|
| Sale completed with email requested | EMAIL receipt PDF | customer | none (transactional) |
| Sale completed | SMS thank-you | customer | consent, not opted out, once/day, quiet hours |
| Customer payment recorded (email on file and ticked) | EMAIL | customer | none |
| Invoice Send pressed | EMAIL invoice PDF | customer | manual button |
| Reminder batch approved | EMAIL (+ SMS if consent) | customers | ADMIN approval |
| Prescription email | EMAIL PDF | customer | advisor action |
| PO Send pressed | EMAIL PDF (+CC sender, ADMIN) and SMS notice | vendor | manual button; threshold rules |
| Payslips Send pressed | EMAIL encrypted PDF | employees | run APPROVED; manual button |
| Low stock (fires once) | IN_APP + EMAIL | users with that location in scope who manage stock (attendants/farm manager for own location, OPS, ADMIN) | dedupe AlertState; role-safe (quantities only for non-money roles) |
| Near expiry / expired | IN_APP + EMAIL (daily digest) | same as low stock | dedupe |
| Approval requested | IN_APP (+ EMAIL if pending > 1 h) | eligible approvers | |
| PO late / unsent / split | IN_APP + EMAIL | ADMIN, OPS (unsent: users allowed to send it) | daily / on event |
| Vendor payment due | IN_APP + EMAIL | ADMIN, OPS | daily |
| Credit paused | IN_APP + EMAIL | ADMIN | |
| Cash variance > tolerance | IN_APP | OPS, ADMIN | |
| Waste above threshold | IN_APP | OPS, ADMIN | |
| Message failed (final) | IN_APP | ADMIN | |
| SMS balance < `notifications.smsLowBalance` | EMAIL + IN_APP | ADMIN | daily |
| Bank detail changed | IN_APP + EMAIL | ADMIN | |
| Farm tasks due | EMAIL digest 07:00 | farm manager | preference |
| Deliveries due | IN_APP + EMAIL 07:00 | supply officer | |
| Follow-ups due | IN_APP | advisors at that store | |
| Weekly summary | EMAIL (PDF + inline summary) | ADMIN only (`reports.weeklySummaryRecipients`) | Saturday 18:00 |
| End-of-day summary per store | EMAIL | ADMIN (OPS optional via preference) | store day closed |
| Month-end pack | EMAIL | ADMIN | last day 20:00 |

## 4. Scheduled jobs (BullMQ repeatable, `tz: Africa/Lagos`)

| Job | Cron | Action |
|---|---|---|
| `alerts.lowStockScan` | `0 6 * * *` | catch-up low stock alerts |
| `alerts.expiryScan` | `5 6 * * *` | 90/30/expired batch alerts |
| `receivables.overdueScan` | `10 6 * * *` | mark OVERDUE, auto-pause credit, draft reminders |
| `purchasing.lateScan` | `15 6 * * *` | late POs, approved-unsent > 24 h |
| `purchasing.vendorDueScan` | `20 6 * * *` | vendor invoices due in 3 days / overdue |
| `advisory.followUpScan` | `30 6 * * *` | due follow-ups to in-app |
| `farms.taskDigest` | `0 7 * * *` | farm digest emails |
| `supply.deliveriesDue` | `0 7 * * *` | supply officer digest |
| `finance.recurringExpenses` | `0 5 * * *` | create due recurring expenses |
| `payroll.attendanceReminder` | `0 12 * * 4` | missing weekly attendance |
| `reports.weeklySummary` | `0 18 * * 6` | Saturday summary to ADMIN (window rule §15) |
| `reports.monthEndPack` | `0 20 L * *` (implement as daily 20:00 check "is last day of month") | month-end pack |
| `summaries.refresh` | `*/15 * * * *` | refresh dashboard summary tables (also triggered by events) |
| `integrity.stockCheck` | `0 3 * * *` | Σ movements vs balances; alert on mismatch |
| `notifications.smsBalance` | `0 8 * * *` | balance check |
| `maintenance.cleanup` | `0 4 * * 0` | expire old reset tokens, sessions |

Admin "Jobs" screen: last run, next run, status, failures, "Run now" for report jobs.

_Built (Phase 3): the schedules and the Jobs API are driven by `apps/api/src/jobs/job-definitions.ts`, where the job names are dash-case (`alerts-low-stock-scan`, `purchasing-vendor-due-scan`, …). Run now is allowed for every job that is safe to repeat, which today is all but the two per-minute jobs._

## 5. Saturday weekly summary content (ADMIN)

Header: "GDAS weekly summary — business dates covered: {list}" and "as of Saturday 18:00".
1. Sales by store (count, value, cash vs transfer vs card vs credit), top 10 products, discounts, returns.
2. Gross profit and margin by store (ADMIN copy).
3. Revenue by unit (stores, supply, farms, piggery) and cash collected.
4. Stock: low-stock items by location, items expiring within 30 days, stock value by location, produce waste (kg and value).
5. Purchasing: POs sent, received, late, open value; vendor payments due next week.
6. Supply: kg delivered, orders, waste %, profit.
7. Farms: harvest kg by crop, treatments done, tasks overdue.
8. Receivables: total, overdue, new credit sales; payables due.
9. Advisory: consultations, prescriptions, conversion %, top problems.
10. Payroll: runs paid this week, next pay dates.
PDF attached + concise HTML body (key numbers). Recipients from setting (default: all ADMIN users).

## 6. Delivery tracking, retries, failures

- Every send creates `OutboundMessage` (QUEUED) before enqueueing. Worker updates SENT / FAILED; webhooks update DELIVERED/BOUNCED.
- Retries: 5 attempts with backoff (see `02` §5). Permanent errors (invalid number/email) fail immediately.
- Message log screen (ADMIN): filters, view rendered content (money redaction not needed here: ADMIN only), resend.
- Rate limits: SMS max `notifications.smsPerHour` (300) global; email per SES quota.

## 7. Preferences

Per user and notification type: email on/off, in-app on/off, daily digest. Mandatory types cannot be turned off:
approvals for approvers, payroll approval for ADMIN, security alerts, weekly summary for ADMIN (can change recipients only in settings).
