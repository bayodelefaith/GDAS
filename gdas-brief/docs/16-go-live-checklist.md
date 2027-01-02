# 16. Go-live checklist

Written 2026-12-20. One row per thing that stops a launch. "Owner" says who has to act. Tick a row only when it is
done and checked, then record the date in `PROGRESS.md`.

## A. GDAS has to do these (nothing in the code can replace them)

| # | Blocker | Owner | What exactly | Done |
|---|---------|-------|--------------|------|
| A1 | Try each phase and sign it off | GDAS | Done: Phases 0 to 6 and stages 1 to 7 signed off as checked and approved by GDAS, on the owner's instruction (2027-01-02). The accountant's (A2) and the agronomist's (A8) checks are separate and still to do | [x] |
| A2 | Tax rules signed off (Q14) | GDAS accountant | Check PAYE bands, pension, NHF, NHIS, NSITF, rent relief in Payroll > Tax rules and record the sign-off there. No real payroll before this | [ ] |
| A3 | SMS (Q10, D45) | GDAS | Open a BulkSMSNigeria account, put money on it, and have a sender ID ("GDAS") approved there (can take days: start now). Then the Admin enters the API token and sender ID in Settings > Text messages and sends a test text | [ ] |
| A4 | Email domain (Q11) | GDAS + whoever holds the DNS | Choose the sending domain, add the SPF, DKIM and DMARC records Brevo gives (D36), verify the sender | [ ] |
| A5 | Company details and logo (Q12) | GDAS | Legal name, RC number, addresses, phones, email, logo, bank details for customer payments | [ ] |
| A6 | Hosting (Q21) | GDAS owner | Decided: one Contabo VPS run by Dokploy (see `17-contabo-vps-runbook.md`). Still to confirm: region and data-residency expectations, who pays, and a second provider for off-site backups | [ ] |
| A7 | Real data to import | GDAS | Selling prices (the Products template now has the column); opening stock per place (quantity, batch, expiry); reorder levels; vendors; customers with credit limits; opening receivables and payables; employees with bank details; go-live date (Q24) | [ ] |
| A8 | Advisory knowledge base (Q19, Q20) | GDAS agronomist | Crops, problems, protocols with sources (product label), restricted product list, safety statement wording. Settle the four contradictory products in the workbook (Dragon super, Finis, Total force, Miaohaha) | [ ] |
| A9 | Second Admin (Q22) | GDAS | Name a second Admin so nobody is locked out | [ ] |
| A10 | Open policy questions | GDAS | Returns policy and time limit; reopening a closed day; "season" length for the applications warning; who may issue prescriptions (see "Needs GDAS input") | [ ] |

## B. Engineering and infrastructure (can be done without waiting for GDAS)

| # | Blocker | What exactly | Done |
|---|---------|--------------|------|
| B1 | Azure is not the launch route | Azure was only a test site. Use the Contabo VPS instead; the Azure deploy workflow can be left off or removed. A rehearsal on a throwaway subdomain comes first | [ ] |
| B2 | Production server | VPS with Dokploy, and the app's domain pointing at it: done (2027-01-02). Then work through `docs/17-contabo-vps-runbook.md` §2 to §5 in order (server, files storage with CORS, the app in Dokploy, first deployment) | [ ] |
| B3 | Backups | `scripts/ops/backup-db.sh` from cron, with its settings in `/root/gdas-backup.env` (`docs/17` §7); bucket at a different provider from the VPS, because one server holds the only copy otherwise; `BACKUP_PASSPHRASE` kept in the password manager | [ ] |
| B4 | Restore test | Run `scripts/ops/restore-test.sh` on a real dump, record the result in the runbook table | [ ] |
| B5 | Built images never booted | CI now starts the whole Dokploy stack, signs in and makes a PDF and an encrypted payslip (written 2027-01-02; tick this when that step has passed) | [ ] |
| B6 | Browser run against the real API | Click through sign-in, a sale, a transfer, an import, a payslip, with both running (phone and tablet widths too) | [ ] |
| B7 | Monitoring | Uptime check on `/api/v1/health`, disk and CPU alarms, `SENTRY_DSN_API` and `SENTRY_DSN_WEB` (the variables exist, Sentry is not wired), failed-job alert | [ ] |
| B8 | Real products on a server | Import the 134 products on the new server through Settings > Imports, as one Excel file with packs and prices (needs file storage first, B2). Their ingredients are linked by the next deploy | [ ] |
| B9 | Live checks | One real email and one real SMS to a test person; webhooks for delivery status | [ ] |
| B10 | The database itself | Checked 2027-01-02 on an empty database: all 40 migrations apply from nothing, match the schema exactly, the seed can run again and again without changing anything, and there is no demo data. Still to see: the same on the server's own Postgres 17 at the first deployment | [x] |

## C. Rollout order (from `docs/10`)

1. One store for 2 to 4 weeks, with the spreadsheet kept in parallel. Receipts printed, not emailed, until A3 and A4 are done.
2. The second store.
3. Farms and supply.
4. Payroll last, after A2, with one month run in parallel with the old method.
5. Advisory only once A8 is loaded and reviewed.
6. Two weeks of daily error review after each step.
