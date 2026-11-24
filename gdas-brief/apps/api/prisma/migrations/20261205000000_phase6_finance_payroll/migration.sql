-- CreateEnum
CREATE TYPE "RecurringFrequency" AS ENUM ('MONTHLY', 'WEEKLY');

-- CreateEnum
CREATE TYPE "PigSaleStatus" AS ENUM ('UNPAID', 'PART_PAID', 'PAID');

-- CreateEnum
CREATE TYPE "PayFrequency" AS ENUM ('MONTHLY', 'WEEKLY');

-- CreateEnum
CREATE TYPE "RateBasis" AS ENUM ('FIXED', 'DAILY', 'HOURLY');

-- CreateEnum
CREATE TYPE "EmployeeStatus" AS ENUM ('ACTIVE', 'ON_LEAVE', 'EXITED');

-- CreateEnum
CREATE TYPE "SalaryComponentType" AS ENUM ('BASIC', 'HOUSING', 'TRANSPORT', 'OTHER_ALLOWANCE', 'DAILY_RATE', 'HOURLY_RATE', 'OVERTIME_RATE');

-- CreateEnum
CREATE TYPE "PensionBase" AS ENUM ('GROSS', 'BASIC_HOUSING_TRANSPORT', 'PENSIONABLE_COMPONENTS');

-- CreateEnum
CREATE TYPE "NhfBase" AS ENUM ('GROSS', 'BASIC');

-- CreateEnum
CREATE TYPE "WeeklyTaxMethod" AS ENUM ('ANNUALISE_52', 'CUMULATIVE_MONTH');

-- CreateEnum
CREATE TYPE "PayrollRunStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED', 'PARTIALLY_PAID', 'PAID', 'LOCKED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PayrollAdjustmentKind" AS ENUM ('BONUS', 'COMMISSION', 'ALLOWANCE', 'DEDUCTION', 'OVERTIME_AMOUNT');

-- CreateEnum
CREATE TYPE "AdvanceStatus" AS ENUM ('PENDING', 'ACTIVE', 'SETTLED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AdvancePlan" AS ENUM ('LUMP_SUM', 'INSTALMENTS');

-- CreateEnum
CREATE TYPE "PayslipEmailStatus" AS ENUM ('NOT_SENT', 'QUEUED', 'SENT', 'FAILED', 'NO_EMAIL');

-- CreateTable
CREATE TABLE "recurring_expense_rules" (
    "id" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "frequency" "RecurringFrequency" NOT NULL,
    "dayOfPeriod" INTEGER NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "lastRunDate" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recurring_expense_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pig_sales" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "customerId" TEXT,
    "buyerName" TEXT,
    "pigsCount" INTEGER NOT NULL,
    "totalWeightKg" DECIMAL(18,3),
    "amount" DECIMAL(18,2) NOT NULL,
    "amountPaid" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "status" "PigSaleStatus" NOT NULL DEFAULT 'UNPAID',
    "invoiceId" TEXT,
    "notes" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pig_sales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "headcount_snapshots" (
    "id" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "count" INTEGER NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "headcount_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "closed_periods" (
    "id" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "closedById" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reopenedById" TEXT,
    "reopenedAt" TIMESTAMP(3),
    "reason" TEXT,

    CONSTRAINT "closed_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "weekly_summary_runs" (
    "id" TEXT NOT NULL,
    "windowStart" DATE NOT NULL,
    "windowEnd" DATE NOT NULL,
    "includedBusinessDates" DATE[],
    "status" "MessageStatus" NOT NULL DEFAULT 'QUEUED',
    "pdfFileId" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "weekly_summary_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dashboard_preferences" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "layout" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dashboard_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employees" (
    "id" TEXT NOT NULL,
    "staffCode" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "designation" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "locationId" TEXT,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "status" "EmployeeStatus" NOT NULL DEFAULT 'ACTIVE',
    "payFrequency" "PayFrequency" NOT NULL,
    "rateBasis" "RateBasis" NOT NULL DEFAULT 'FIXED',
    "email" TEXT,
    "phone" TEXT,
    "bankName" TEXT,
    "bankAccountNoEnc" TEXT,
    "bankAccountName" TEXT,
    "bankDetailsChangedAt" TIMESTAMP(3),
    "pensionPin" TEXT,
    "pfaName" TEXT,
    "taxId" TEXT,
    "pensionApplies" BOOLEAN NOT NULL DEFAULT true,
    "nhfOptIn" BOOLEAN NOT NULL DEFAULT false,
    "nhisAmount" DECIMAL(18,2),
    "annualRentPaid" DECIMAL(18,2),
    "rentEvidenceFileIds" TEXT[],
    "payslipPasswordEnc" TEXT,
    "userId" TEXT,
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "salary_components" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "type" "SalaryComponentType" NOT NULL,
    "name" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "isPensionable" BOOLEAN NOT NULL DEFAULT false,
    "isTaxable" BOOLEAN NOT NULL DEFAULT true,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "salary_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_entries" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "daysWorked" DECIMAL(18,3),
    "hoursWorked" DECIMAL(18,3),
    "overtimeHours" DECIMAL(18,3),
    "absenceDays" DECIMAL(18,3),
    "enteredById" TEXT NOT NULL,
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_rule_sets" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "bands" JSONB NOT NULL,
    "rentReliefPct" DECIMAL(7,4) NOT NULL,
    "rentReliefCap" DECIMAL(18,2) NOT NULL,
    "pensionEmployeePct" DECIMAL(7,4) NOT NULL,
    "pensionEmployerPct" DECIMAL(7,4) NOT NULL,
    "pensionBase" "PensionBase" NOT NULL DEFAULT 'GROSS',
    "nhfPct" DECIMAL(7,4) NOT NULL,
    "nhfBase" "NhfBase" NOT NULL DEFAULT 'GROSS',
    "nsitfEmployerPct" DECIMAL(7,4) NOT NULL,
    "minimumWageAnnual" DECIMAL(18,2) NOT NULL,
    "exemptAtOrBelowMinimumWage" BOOLEAN NOT NULL DEFAULT true,
    "weeklyMethod" "WeeklyTaxMethod" NOT NULL DEFAULT 'ANNUALISE_52',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "approvedNote" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tax_rule_sets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_runs" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "frequency" "PayFrequency" NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "payDate" DATE NOT NULL,
    "taxRuleSetId" TEXT NOT NULL,
    "status" "PayrollRunStatus" NOT NULL DEFAULT 'DRAFT',
    "preparedById" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "rejectedNote" TEXT,
    "lockedAt" TIMESTAMP(3),
    "totals" JSONB,
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_lines" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "basic" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "allowances" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "overtime" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "bonus" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "otherEarnings" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "absenceDeduction" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "gross" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "pensionEmployee" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "pensionEmployer" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "nhf" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "nhis" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "nsitf" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "rentRelief" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "chargeableAnnual" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "annualTax" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "paye" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "advanceRecovery" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "otherDeductions" JSONB,
    "otherDeductionsTotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "broughtForward" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "netPay" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "salaryDue" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "amountPaid" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "balanceRetained" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "comment" TEXT,
    "adminComment" TEXT,
    "calcSnapshot" JSONB,
    "flags" TEXT[],
    "manuallyAdjusted" BOOLEAN NOT NULL DEFAULT false,
    "highlightForAdmin" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_adjustments" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "kind" "PayrollAdjustmentKind" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "advances" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requestedById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "status" "AdvanceStatus" NOT NULL DEFAULT 'PENDING',
    "plan" "AdvancePlan" NOT NULL DEFAULT 'LUMP_SUM',
    "instalmentAmount" DECIMAL(18,2),
    "instalments" INTEGER,
    "balance" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "advances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "advance_repayments" (
    "id" TEXT NOT NULL,
    "advanceId" TEXT NOT NULL,
    "payrollLineId" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,

    CONSTRAINT "advance_repayments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslips" (
    "id" TEXT NOT NULL,
    "payrollLineId" TEXT NOT NULL,
    "pdfFileId" TEXT NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "emailStatus" "PayslipEmailStatus" NOT NULL DEFAULT 'NOT_SENT',
    "sentAt" TIMESTAMP(3),
    "sentById" TEXT,
    "messageId" TEXT,

    CONSTRAINT "payslips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_payments" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "reference" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_schedule_exports" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_schedule_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "recurring_expense_rules_isActive_idx" ON "recurring_expense_rules"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "pig_sales_number_key" ON "pig_sales"("number");

-- CreateIndex
CREATE INDEX "pig_sales_date_idx" ON "pig_sales"("date");

-- CreateIndex
CREATE UNIQUE INDEX "headcount_snapshots_unitId_month_key" ON "headcount_snapshots"("unitId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "closed_periods_month_key" ON "closed_periods"("month");

-- CreateIndex
CREATE INDEX "weekly_summary_runs_windowEnd_idx" ON "weekly_summary_runs"("windowEnd");

-- CreateIndex
CREATE UNIQUE INDEX "dashboard_preferences_userId_key" ON "dashboard_preferences"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "employees_staffCode_key" ON "employees"("staffCode");

-- CreateIndex
CREATE UNIQUE INDEX "employees_userId_key" ON "employees"("userId");

-- CreateIndex
CREATE INDEX "employees_unitId_idx" ON "employees"("unitId");

-- CreateIndex
CREATE INDEX "employees_status_payFrequency_idx" ON "employees"("status", "payFrequency");

-- CreateIndex
CREATE INDEX "salary_components_employeeId_type_idx" ON "salary_components"("employeeId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_entries_employeeId_periodStart_key" ON "attendance_entries"("employeeId", "periodStart");

-- CreateIndex
CREATE INDEX "tax_rule_sets_effectiveFrom_idx" ON "tax_rule_sets"("effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "tax_rule_sets_name_effectiveFrom_key" ON "tax_rule_sets"("name", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_number_key" ON "payroll_runs"("number");

-- CreateIndex
CREATE INDEX "payroll_runs_status_idx" ON "payroll_runs"("status");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_frequency_periodStart_key" ON "payroll_runs"("frequency", "periodStart");

-- CreateIndex
CREATE INDEX "payroll_lines_employeeId_idx" ON "payroll_lines"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_lines_runId_employeeId_key" ON "payroll_lines"("runId", "employeeId");

-- CreateIndex
CREATE INDEX "payroll_adjustments_runId_employeeId_idx" ON "payroll_adjustments"("runId", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "advances_number_key" ON "advances"("number");

-- CreateIndex
CREATE INDEX "advances_employeeId_status_idx" ON "advances"("employeeId", "status");

-- CreateIndex
CREATE INDEX "advance_repayments_advanceId_idx" ON "advance_repayments"("advanceId");

-- CreateIndex
CREATE UNIQUE INDEX "payslips_payrollLineId_key" ON "payslips"("payrollLineId");

-- CreateIndex
CREATE INDEX "payroll_payments_runId_employeeId_idx" ON "payroll_payments"("runId", "employeeId");

-- CreateIndex
CREATE INDEX "bank_schedule_exports_runId_idx" ON "bank_schedule_exports"("runId");

-- AddForeignKey
ALTER TABLE "pig_sales" ADD CONSTRAINT "pig_sales_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_components" ADD CONSTRAINT "salary_components_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_entries" ADD CONSTRAINT "attendance_entries_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_taxRuleSetId_fkey" FOREIGN KEY ("taxRuleSetId") REFERENCES "tax_rule_sets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_runId_fkey" FOREIGN KEY ("runId") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_runId_fkey" FOREIGN KEY ("runId") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advances" ADD CONSTRAINT "advances_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advance_repayments" ADD CONSTRAINT "advance_repayments_advanceId_fkey" FOREIGN KEY ("advanceId") REFERENCES "advances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advance_repayments" ADD CONSTRAINT "advance_repayments_payrollLineId_fkey" FOREIGN KEY ("payrollLineId") REFERENCES "payroll_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_payrollLineId_fkey" FOREIGN KEY ("payrollLineId") REFERENCES "payroll_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_runId_fkey" FOREIGN KEY ("runId") REFERENCES "payroll_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_schedule_exports" ADD CONSTRAINT "bank_schedule_exports_runId_fkey" FOREIGN KEY ("runId") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
