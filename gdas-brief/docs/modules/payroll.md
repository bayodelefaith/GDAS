# Module: Payroll

ADMIN and OPS_MANAGER full access (OPS prepares; **ADMIN gives final approval of every run**). Monthly and weekly pay
frequencies. Rules and test vectors: `05-business-rules.md` §18. Tax settings must be signed off by GDAS's accountant.

## 1. Mapping from the old "Staff payroll" sheet

| Sheet column | System |
|---|---|
| NAME, DESIGNATION | Employee.fullName, designation |
| ACCOUNT DETAILS | Employee bank fields (encrypted; ADMIN/OPS only) |
| STATUTORY SALARY | Salary components (BASIC, HOUSING, TRANSPORT, OTHER_ALLOWANCE) |
| OVERTIME | Attendance overtime hours × OVERTIME_RATE, or adjustment OVERTIME_AMOUNT |
| Tax payable | PayrollLine.paye (calculated) |
| Comment (×2) | PayrollLine.comment (preparer), adminComment (approver) |
| SALARY DUE | PayrollLine.salaryDue |
| AMOUNT PAID | PayrollLine.amountPaid (from PayrollPayment records) |
| BALANCE/RETAINED | PayrollLine.balanceRetained (carried forward) |
| ADVANCE REQUEST / DETAILS | Advance (amount, reason, plan) |
| ADVANCE SETTLEMENT | AdvanceRepayment via advanceRecovery |
| ADVANCE BALANCE | Advance.balance |

## 2. Employees

- Staff code, name, designation, unit (drives payroll cost allocation), location, start/end dates, status.
- Pay frequency MONTHLY or WEEKLY (change takes effect from next run; history kept via audit).
- Rate basis: FIXED (salary components per period), DAILY or HOURLY (rate components) — weekly staff typically DAILY.
- Statutory: pensionApplies, PFA and PIN, NHF opt-in, NHIS amount, tax ID, annual rent paid + evidence files.
- Bank details: edits applied immediately and **flagged to ADMIN** (approval type BANK_DETAIL_REVIEW, informational);
  payslip and bank schedule show a warning icon for employees whose bank details changed since the last paid run.
- Payslip password: per-employee secret set by ADMIN/OPS (encrypted), communicated to staff in person. Default generated
  6-digit code shown once on creation. Open item: GDAS may prefer another scheme.
- Optional link to a User account (for future self-service; not needed in v1).
- OPS_MANAGER **may** edit their own employee record and pay (safeguard 2 = off), but every change to their own record or
  payroll line is highlighted to ADMIN on the approval screen and in the audit log.

## 3. Attendance (weekly staff)

- Weekly period Monday–Sunday (setting `payroll.weekStartsOn` = MONDAY). Pay day setting `payroll.weeklyPayDay` (FRIDAY default;
  open item).
- Entered by farm managers (own farm staff), OPS or ADMIN; confirmed by OPS/ADMIN before the run. Days worked (0–7, halves allowed),
  hours (HOURLY basis), overtime hours, absence days.

## 4. Payroll run

Lifecycle: `DRAFT → IN_REVIEW → APPROVED → (PARTIALLY_PAID) → PAID → LOCKED`; `CANCELLED` from DRAFT/IN_REVIEW.

1. **Create** (OPS/ADMIN): frequency, period, pay date. System picks the active tax rule set and all ACTIVE employees of that
   frequency, then calculates lines (§18). Missing attendance for weekly staff → line flagged "no attendance" with zero gross.
2. **Adjust** (DRAFT): bonuses, commissions, allowances, deductions, overtime amounts (each with reason); edit comments;
   recalculate. Manual override of a calculated figure is allowed only for `otherDeductions` and adjustments, not for tax
   (tax changes go through the tax rule set) — keeps tax consistent.
3. **Submit** (IN_REVIEW): totals frozen for review; ADMIN notified.
4. **Approve** (ADMIN only): review screen shows changes vs previous run per employee, new joiners/leavers, bank detail
   changes, and **highlighted OPS_MANAGER own-line changes**. Approve or reject (with note → back to DRAFT).
   On approval: auto expenses (payroll cost per unit), advance repayments scheduled.
5. **Pay**: export bank schedule (CSV/Excel in the bank's bulk-upload format; default generic CSV
   `beneficiary_name, account_number, bank_name, amount, narration`; open item for the bank's exact template), upload to
   the bank outside the system, then record payments (full or partial per employee). Partial → balanceRetained carried
   forward into the next run's broughtForward.
6. **Payslips**: generate (PDF per employee, encrypted with qpdf using the employee's payslip password), then **Send**
   (button; only after approval). Email only (no WhatsApp). Employees without email → status NO_EMAIL, printable.
   Resend individual payslips; every send/resend audited.
7. **Lock**: after payments recorded (or manually by ADMIN); locked runs are read-only; corrections are made in the next run
   as adjustments with a reference to the locked run.

Payroll runs per frequency cannot overlap periods. Only one non-locked run per frequency+period.

## 5. Advances

- Create: employee, amount, reason, plan (lump sum next run, or N instalments with amount). Approval: ADMIN or OPS.
  A second advance while one is ACTIVE needs ADMIN.
- Recovery happens automatically in each run of the employee's frequency (rule §18); never makes net negative; shortfall
  remains on the balance. Balance shown on payslips and employee profile.
- Manual repayment (cash) can be recorded outside payroll.

## 6. Reports

Monthly payroll summary (by unit, by employee), payroll cost by unit (gross + employer pension + NSITF), remittance summary
per month (PAYE, employee and employer pension, NHF, NSITF) combining monthly and weekly runs, advances outstanding,
overtime cost, year-to-date per employee, payroll-to-revenue ratio by unit (ADMIN).

## 7. Notifications

- ADMIN: run submitted for approval; approved runs not yet paid by pay date; bank detail changed; payslip send failures.
- OPS: run rejected; weekly attendance missing (Thursday 12:00 for weekly runs paid Friday).

## 8. Payslip content

Company name and address, "Payslip", period, pay date, employee name, staff code, designation, unit; earnings lines
(basic, allowances, overtime, bonus, other); deductions (PAYE, pension employee, NHF, NHIS, advance recovery with remaining
advance balance, other deductions); net pay; brought forward; salary due; amount paid; balance retained; YTD gross, YTD PAYE,
YTD pension; footer "This payslip is confidential."
