import { z } from 'zod';

const idStr = z.string().min(1).max(40);
const businessDateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date such as 2026-11-19');
const monthStr = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month such as 2026-11');
const money = z.string().regex(/^\d{1,16}(\.\d{1,2})?$/, 'Use an amount such as 12500.00');
const weight = z.string().regex(/^\d{1,12}(\.\d{1,3})?$/, 'Use a weight such as 85.5');

/**
 * A pig sale (docs/modules/finance.md §7). What the buyer pays now is `amountPaidNow` (all of it when left out); anything left is
 * sold on credit, which needs a registered customer whose credit the Admin has approved, and an invoice is raised for it.
 */
export const createPigSaleSchema = z
  .object({
    date: businessDateStr,
    customerId: idStr.optional(),
    buyerName: z.string().trim().min(1).max(150).optional(),
    pigsCount: z.number().int().min(1).max(100000),
    totalWeightKg: weight.optional(),
    amount: money.refine((a) => Number(a) > 0, 'The amount must be above zero'),
    amountPaidNow: money.optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((s) => Boolean(s.customerId) || Boolean(s.buyerName), {
    message: 'Name the buyer, or choose a customer.',
    path: ['buyerName'],
  })
  .refine((s) => !s.amountPaidNow || Number(s.amountPaidNow) <= Number(s.amount), {
    message: 'The buyer cannot have paid more than the sale.',
    path: ['amountPaidNow'],
  });
export type CreatePigSaleInput = z.infer<typeof createPigSaleSchema>;

/** The Admin voids a wrong pig sale, saying why (docs/13 #16). */
export const voidPigSaleSchema = z.object({ reason: z.string().trim().min(5).max(300) }).strict();

export const pigSaleListQuerySchema = z
  .object({
    from: businessDateStr.optional(),
    to: businessDateStr.optional(),
    status: z.enum(['UNPAID', 'PART_PAID', 'PAID', 'VOIDED']).optional(),
  })
  .strict();

/** The number of pigs on the farm at a month end: optional, with a note (docs/modules/finance.md §7). */
export const headcountSchema = z
  .object({
    month: monthStr,
    count: z.number().int().min(0).max(1_000_000),
    note: z.string().trim().max(300).optional(),
  })
  .strict();
export type HeadcountInput = z.infer<typeof headcountSchema>;
