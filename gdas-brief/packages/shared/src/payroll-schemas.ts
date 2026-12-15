import { z } from 'zod';
import { validateTaxBands } from './calc/payroll';

const idStr = z.string().min(1).max(40);
const text = (max: number) => z.string().trim().min(1).max(max);
const businessDateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date such as 2026-11-19');
const monthStr = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month such as 2026-11');
const money = z.string().regex(/^\d{1,16}(\.\d{1,2})?$/, 'Use an amount such as 12500.00');
const qty = z.string().regex(/^\d{1,12}(\.\d{1,3})?$/, 'Use a number such as 5 or 2.5');
const fraction = z.string().regex(/^(0|1|0?\.\d{1,4})$/, 'Use a fraction such as 0.15 for 15%');
const email = z.string().trim().toLowerCase().email().max(200);
const phone = z.string().trim().min(7).max(20);

export const PAY_FREQUENCIES = ['MONTHLY', 'WEEKLY'] as const;
export const RATE_BASES = ['FIXED', 'DAILY', 'HOURLY'] as const;
export const SALARY_COMPONENT_TYPES = [
  'BASIC',
  'HOUSING',
  'TRANSPORT',
  'OTHER_ALLOWANCE',
  'DAILY_RATE',
  'HOURLY_RATE',
  'OVERTIME_RATE',
] as const;

// ------------------------------------------------------------------------------------------------ employees

const bankFields = {
  bankName: text(100).optional(),
  /** Ten-digit NUBAN account number. Stored encrypted; the Admin and Operations Manager see it, nobody else. */
  accountNumber: z
    .string()
    .trim()
    .regex(/^\d{10}$/, 'A bank account number has ten digits')
    .optional(),
  bankAccountName: text(150).optional(),
};

export const createEmployeeSchema = z
  .object({
    staffCode: text(30),
    fullName: text(150),
    designation: text(100),
    unitId: idStr,
    locationId: idStr.optional(),
    startDate: businessDateStr,
    payFrequency: z.enum(PAY_FREQUENCIES),
    rateBasis: z.enum(RATE_BASES).default('FIXED'),
    /**
     * The pay, entered with the person so a payroll run has something to pay: a monthly or weekly fixed amount, or the
     * daily or hourly rate. Saved as the matching pay component from the start date (see payComponentFor).
     */
    pay: money.optional(),
    email: email.optional(),
    phone: phone.optional(),
    ...bankFields,
    pensionPin: text(40).optional(),
    pfaName: text(100).optional(),
    taxId: text(40).optional(),
    pensionApplies: z.boolean().default(true),
    nhfOptIn: z.boolean().default(false),
    nhisAmount: money.optional(),
    annualRentPaid: money.optional(),
    rentEvidenceFileIds: z.array(idStr).max(10).default([]),
    /** Link to the sign-in account of this person (so the Admin can see changes to an Operations Manager's own pay). */
    userId: idStr.optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();
export type CreateEmployeeInput = z.infer<typeof createEmployeeSchema>;

/** Which pay component the pay entered on a new employee becomes, and whether pension is worked out on it. */
export function payComponentFor(
  payFrequency: (typeof PAY_FREQUENCIES)[number],
  rateBasis: (typeof RATE_BASES)[number],
): { type: 'BASIC' | 'DAILY_RATE' | 'HOURLY_RATE'; name: string; isPensionable: boolean } {
  if (payFrequency === 'WEEKLY' && rateBasis === 'DAILY')
    return { type: 'DAILY_RATE', name: 'Daily rate', isPensionable: false };
  if (payFrequency === 'WEEKLY' && rateBasis === 'HOURLY')
    return { type: 'HOURLY_RATE', name: 'Hourly rate', isPensionable: false };
  return { type: 'BASIC', name: 'Basic salary', isPensionable: true };
}

export const updateEmployeeSchema = z
  .object({
    version: z.number().int().min(1),
    fullName: text(150).optional(),
    designation: text(100).optional(),
    unitId: idStr.optional(),
    locationId: idStr.nullable().optional(),
    endDate: businessDateStr.nullable().optional(),
    status: z.enum(['ACTIVE', 'ON_LEAVE', 'EXITED']).optional(),
    payFrequency: z.enum(PAY_FREQUENCIES).optional(),
    rateBasis: z.enum(RATE_BASES).optional(),
    email: email.nullable().optional(),
    phone: phone.nullable().optional(),
    ...bankFields,
    pensionPin: text(40).nullable().optional(),
    pfaName: text(100).nullable().optional(),
    taxId: text(40).nullable().optional(),
    pensionApplies: z.boolean().optional(),
    nhfOptIn: z.boolean().optional(),
    nhisAmount: money.nullable().optional(),
    annualRentPaid: money.nullable().optional(),
    rentEvidenceFileIds: z.array(idStr).max(10).optional(),
    userId: idStr.nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();
export type UpdateEmployeeInput = z.infer<typeof updateEmployeeSchema>;

export const employeeListQuerySchema = z
  .object({
    status: z.enum(['ACTIVE', 'ON_LEAVE', 'EXITED']).optional(),
    payFrequency: z.enum(PAY_FREQUENCIES).optional(),
    unitId: idStr.optional(),
    q: z.string().trim().max(100).optional(),
  })
  .strict();

export const salaryComponentSchema = z
  .object({
    type: z.enum(SALARY_COMPONENT_TYPES),
    name: text(100),
    /** Per pay period for the fixed components; per day or per hour for the rates. */
    amount: money,
    isPensionable: z.boolean().default(false),
    isTaxable: z.boolean().default(true),
    effectiveFrom: businessDateStr,
    effectiveTo: businessDateStr.optional(),
  })
  .strict()
  .refine((c) => !c.effectiveTo || c.effectiveTo >= c.effectiveFrom, {
    message: 'The end date is before the start date.',
    path: ['effectiveTo'],
  });
export type SalaryComponentInput = z.infer<typeof salaryComponentSchema>;

export const endSalaryComponentSchema = z.object({ effectiveTo: businessDateStr }).strict();

// ------------------------------------------------------------------------------------------------ attendance

export const attendanceSchema = z
  .object({
    employeeId: idStr,
    /** Monday for weekly staff; the first of the month for monthly staff. */
    periodStart: businessDateStr,
    periodEnd: businessDateStr,
    daysWorked: qty.optional(),
    hoursWorked: qty.optional(),
    overtimeHours: qty.optional(),
    absenceDays: qty.optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((a) => a.periodEnd >= a.periodStart, {
    message: 'The end date is before the start date.',
    path: ['periodEnd'],
  })
  .refine(
    (a) =>
      !a.daysWorked ||
      Number(a.daysWorked) <=
        Math.round((Date.parse(a.periodEnd) - Date.parse(a.periodStart)) / 86_400_000) + 1,
    { message: 'Days worked cannot be more than the days in the period.', path: ['daysWorked'] },
  );
export type AttendanceEntryInput = z.infer<typeof attendanceSchema>;

export const attendanceQuerySchema = z
  .object({
    periodStart: businessDateStr,
    payFrequency: z.enum(PAY_FREQUENCIES).optional(),
  })
  .strict();

// ------------------------------------------------------------------------------------------------ tax rule sets

const bandSchema = z.object({ upTo: money.nullable(), rate: fraction }).strict();

const taxRuleBody = {
  name: text(150),
  effectiveFrom: businessDateStr,
  bands: z.array(bandSchema).min(1).max(12),
  rentReliefPct: fraction,
  rentReliefCap: money,
  pensionEmployeePct: fraction,
  pensionEmployerPct: fraction,
  pensionBase: z
    .enum(['GROSS', 'BASIC_HOUSING_TRANSPORT', 'PENSIONABLE_COMPONENTS'])
    .default('GROSS'),
  nhfPct: fraction,
  nhfBase: z.enum(['GROSS', 'BASIC']).default('GROSS'),
  nsitfEmployerPct: fraction,
  minimumWageAnnual: money,
  exemptAtOrBelowMinimumWage: z.boolean().default(true),
  weeklyMethod: z.enum(['ANNUALISE_52']).default('ANNUALISE_52'),
};

export const createTaxRuleSetSchema = z
  .object(taxRuleBody)
  .strict()
  .superRefine((r, ctx) => {
    const problem = validateTaxBands(r.bands);
    if (problem) ctx.addIssue({ code: 'custom', message: problem, path: ['bands'] });
  });
export type CreateTaxRuleSetInput = z.infer<typeof createTaxRuleSetSchema>;

/** The Admin records that the accountant confirmed the figures, with who and when in the note. */
export const signOffTaxRuleSetSchema = z.object({ note: text(500) }).strict();
export const setTaxRuleSetActiveSchema = z.object({ isActive: z.boolean() }).strict();

// ------------------------------------------------------------------------------------------------ runs

export const createPayrollRunSchema = z
  .object({
    frequency: z.enum(PAY_FREQUENCIES),
    periodStart: businessDateStr,
    periodEnd: businessDateStr,
    payDate: businessDateStr,
    notes: z.string().trim().max(1000).optional(),
  })
  .strict()
  .refine((r) => r.payDate >= r.periodStart, {
    message: 'The pay date is before the period starts.',
    path: ['payDate'],
  });
export type CreatePayrollRunInput = z.infer<typeof createPayrollRunSchema>;

export const payrollRunListQuerySchema = z
  .object({
    frequency: z.enum(PAY_FREQUENCIES).optional(),
    status: z
      .enum(['DRAFT', 'IN_REVIEW', 'APPROVED', 'PARTIALLY_PAID', 'PAID', 'LOCKED', 'CANCELLED'])
      .optional(),
  })
  .strict();

export const payrollAdjustmentSchema = z
  .object({
    employeeId: idStr,
    kind: z.enum(['BONUS', 'COMMISSION', 'ALLOWANCE', 'DEDUCTION', 'OVERTIME_AMOUNT']),
    amount: money.refine((a) => Number(a) > 0, 'The amount must be above zero'),
    reason: text(300),
  })
  .strict();
export type PayrollAdjustmentInput = z.infer<typeof payrollAdjustmentSchema>;

export const payrollLineCommentSchema = z
  .object({
    version: z.number().int().min(1),
    comment: z.string().trim().max(500).nullable().optional(),
    adminComment: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

export const rejectPayrollRunSchema = z.object({ note: text(500) }).strict();

export const payrollPaymentSchema = z
  .object({
    payments: z
      .array(
        z
          .object({
            employeeId: idStr,
            amount: money.refine((a) => Number(a) > 0, 'The amount must be above zero'),
            reference: z.string().trim().max(100).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(500),
    paidAt: businessDateStr,
  })
  .strict();
export type PayrollPaymentInput = z.infer<typeof payrollPaymentSchema>;

export const remittanceQuerySchema = z.object({ month: monthStr }).strict();

// ------------------------------------------------------------------------------------------------ advances

export const createAdvanceSchema = z
  .object({
    employeeId: idStr,
    amount: money.refine((a) => Number(a) > 0, 'The amount must be above zero'),
    reason: text(300),
    plan: z.enum(['LUMP_SUM', 'INSTALMENTS']),
    instalmentAmount: money.optional(),
    instalments: z.number().int().min(2).max(36).optional(),
  })
  .strict()
  .superRefine((a, ctx) => {
    if (a.plan === 'INSTALMENTS' && !a.instalmentAmount && !a.instalments)
      ctx.addIssue({
        code: 'custom',
        message: 'Give the instalment amount or the number of instalments.',
        path: ['instalmentAmount'],
      });
    if (a.plan === 'LUMP_SUM' && (a.instalmentAmount || a.instalments))
      ctx.addIssue({
        code: 'custom',
        message: 'A lump sum has no instalments.',
        path: ['plan'],
      });
  });
export type CreateAdvanceInput = z.infer<typeof createAdvanceSchema>;

export const advanceRepaymentSchema = z
  .object({
    amount: money.refine((a) => Number(a) > 0, 'The amount must be above zero'),
    note: z.string().trim().max(300).optional(),
  })
  .strict();

export const advanceListQuerySchema = z
  .object({
    employeeId: idStr.optional(),
    status: z.enum(['PENDING', 'ACTIVE', 'SETTLED', 'CANCELLED']).optional(),
  })
  .strict();

export const confirmAttendanceSchema = z.object({ ids: z.array(idStr).min(1).max(500) }).strict();

export const approvePayrollRunSchema = z
  .object({
    note: z.string().trim().max(500).optional(),
    /** The tax rules have no accountant sign-off; the Admin approves anyway, on purpose. */
    acknowledgeUnsignedTax: z.boolean().optional(),
  })
  .strict();

// ------------------------------------------------------------------------------------------------ farm attendance

/** A farm manager's week for one weekly-paid worker of their farm (docs/13 #15): numbers only, never pay. */
export const farmAttendanceSchema = z
  .object({
    employeeId: idStr,
    /** The Monday the week starts on. */
    periodStart: businessDateStr,
    daysWorked: qty.optional(),
    hoursWorked: qty.optional(),
    overtimeHours: qty.optional(),
    absenceDays: qty.optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export const farmAttendanceQuerySchema = z.object({ periodStart: businessDateStr }).strict();
export type FarmAttendanceInput = z.infer<typeof farmAttendanceSchema>;
