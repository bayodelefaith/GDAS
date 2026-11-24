import { z } from 'zod';

const idStr = z.string().min(1).max(40);
const businessDateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date such as 2026-11-19');
const monthStr = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month such as 2026-11');
const money = z.string().regex(/^\d{1,16}(\.\d{1,2})?$/, 'Use an amount such as 12500.00');

/** A period for the finance views: a whole month, or a from/to range of business dates. */
export const financePeriodQuerySchema = z
  .object({
    month: monthStr.optional(),
    from: businessDateStr.optional(),
    to: businessDateStr.optional(),
    unitId: idStr.optional(),
    /** Add the previous period (or the same period last year) for comparison. */
    compare: z.enum(['previous', 'lastYear']).optional(),
  })
  .strict()
  .refine(
    (q) => !(q.month && (q.from || q.to)),
    'Use either a month or a from and to date, not both.',
  )
  .refine((q) => Boolean(q.month) || (Boolean(q.from) && Boolean(q.to)), {
    message: 'Give a month, or both a from and a to date.',
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, 'The from date is after the to date.');
export type FinancePeriodQuery = z.infer<typeof financePeriodQuerySchema>;

export const recurringExpenseRuleSchema = z
  .object({
    unitId: idStr,
    categoryId: idStr,
    description: z.string().trim().min(1).max(200),
    amount: money,
    frequency: z.enum(['MONTHLY', 'WEEKLY']),
    /** Day of the month (1 to 28) for a monthly rule, day of the week (1 Monday to 7 Sunday) for a weekly one. */
    dayOfPeriod: z.number().int().min(1).max(28),
    startDate: businessDateStr,
    endDate: businessDateStr.optional(),
  })
  .strict()
  .refine((r) => r.frequency === 'MONTHLY' || r.dayOfPeriod <= 7, {
    message: 'A weekly rule runs on a day from 1 (Monday) to 7 (Sunday).',
    path: ['dayOfPeriod'],
  })
  .refine((r) => !r.endDate || r.endDate >= r.startDate, {
    message: 'The end date is before the start date.',
    path: ['endDate'],
  });
export type RecurringExpenseRuleInput = z.infer<typeof recurringExpenseRuleSchema>;

export const updateRecurringExpenseRuleSchema = z
  .object({
    categoryId: idStr.optional(),
    description: z.string().trim().min(1).max(200).optional(),
    amount: money.optional(),
    dayOfPeriod: z.number().int().min(1).max(28).optional(),
    endDate: businessDateStr.nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();
export type UpdateRecurringExpenseRuleInput = z.infer<typeof updateRecurringExpenseRuleSchema>;

export const closeMonthSchema = z.object({ month: monthStr }).strict();
export const reopenMonthSchema = z
  .object({ month: monthStr, reason: z.string().trim().min(5).max(500) })
  .strict();
export type CloseMonthInput = z.infer<typeof closeMonthSchema>;
export type ReopenMonthInput = z.infer<typeof reopenMonthSchema>;
