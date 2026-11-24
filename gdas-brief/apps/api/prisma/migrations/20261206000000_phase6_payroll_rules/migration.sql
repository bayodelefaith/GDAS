-- One live payroll run per frequency and period. A cancelled run does not count, so the period can be run again.
DROP INDEX "payroll_runs_frequency_periodStart_key";
CREATE INDEX "payroll_runs_frequency_periodStart_idx" ON "payroll_runs"("frequency", "periodStart");
CREATE UNIQUE INDEX "payroll_runs_one_live_run_per_period" ON "payroll_runs"("frequency", "periodStart") WHERE "status" <> 'CANCELLED';

-- Rules the database holds by itself (CLAUDE.md: money is exact and never goes negative by accident).
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_period" CHECK ("periodEnd" >= "periodStart" AND "payDate" >= "periodStart");
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_approved_has_approver"
  CHECK ("status" NOT IN ('APPROVED', 'PARTIALLY_PAID', 'PAID', 'LOCKED') OR ("approvedById" IS NOT NULL AND "approvedAt" IS NOT NULL));
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_amounts"
  CHECK ("gross" >= 0 AND "netPay" >= 0 AND "salaryDue" >= 0 AND "amountPaid" >= 0 AND "amountPaid" <= "salaryDue");
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_positive" CHECK ("amount" > 0);
ALTER TABLE "advances" ADD CONSTRAINT "advances_amounts" CHECK ("amount" > 0 AND "balance" >= 0 AND "balance" <= "amount");
ALTER TABLE "advance_repayments" ADD CONSTRAINT "advance_repayments_positive" CHECK ("amount" > 0);
ALTER TABLE "salary_components" ADD CONSTRAINT "salary_components_amount" CHECK ("amount" >= 0);
