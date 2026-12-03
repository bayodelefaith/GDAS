import { z } from 'zod';

const idStr = z.string().min(1).max(40);
const qty = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a quantity with up to 3 decimals');
const posQty = qty.refine((v) => Number(v) > 0, 'Must be greater than zero');
const signedQty = z
  .string()
  .regex(/^-?\d{1,15}(\.\d{1,3})?$/, 'Use a quantity with up to 3 decimals')
  .refine((v) => Number(v) !== 0, 'Must not be zero');
const reason = z.string().trim().min(3).max(300);
const page = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
};

// ------------------------------------------------------------------ transfers

export const transferLineInput = z
  .object({ productId: idStr, batchId: idStr.nullable().optional(), qtyRequested: posQty })
  .strict();

export const createTransferSchema = z
  .object({
    fromLocationId: idStr,
    toLocationId: idStr,
    notes: z.string().trim().max(500).optional(),
    lines: z.array(transferLineInput).min(1).max(200),
  })
  .strict()
  .refine((v) => v.fromLocationId !== v.toLocationId, {
    message: 'The source and destination must be different.',
    path: ['toLocationId'],
  });

export const updateTransferSchema = z
  .object({
    version: z.number().int().positive(),
    notes: z.string().trim().max(500).nullable().optional(),
    lines: z.array(transferLineInput).min(1).max(200).optional(),
  })
  .strict();

export const dispatchTransferSchema = z
  .object({
    lines: z
      .array(z.object({ lineId: idStr, qtySent: qty }).strict())
      .max(200)
      .optional(),
  })
  .strict();

export const receiveTransferSchema = z
  .object({
    /** Confirms everything arrived as sent. Otherwise list each line. */
    receiveAll: z.boolean().optional(),
    lines: z
      .array(
        z
          .object({
            lineId: idStr,
            qtyReceived: qty,
            discrepancyNote: z.string().trim().max(300).optional(),
          })
          .strict(),
      )
      .max(200)
      .optional(),
  })
  .strict()
  .refine((v) => v.receiveAll || (v.lines && v.lines.length > 0), {
    message: 'Confirm each line, or choose receive all.',
  });

export const transferListQuerySchema = z
  .object({
    ...page,
    status: z
      .enum([
        'DRAFT',
        'PENDING_APPROVAL',
        'APPROVED',
        'DISPATCHED',
        'RECEIVED',
        'RECEIVED_WITH_DISCREPANCY',
        'CANCELLED',
      ])
      .optional(),
    locationId: idStr.optional(),
    direction: z.enum(['in', 'out']).optional(),
    /**
     * `true`: requests waiting on my place (docs/13 C2): transfers out of a place I work at, raised for another place, not
     * yet dispatched.
     */
    incoming: z.enum(['true', 'false']).optional(),
    q: z.string().trim().max(60).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .strict();

export const reasonSchema = z.object({ reason }).strict();
export const noteSchema = z.object({ note: z.string().trim().max(300).optional() }).strict();

// ------------------------------------------------------------------ stock counts

export const createStockCountSchema = z
  .object({
    locationId: idStr,
    scope: z.enum(['FULL', 'CATEGORY', 'SELECTED']),
    categoryId: idStr.optional(),
    productIds: z.array(idStr).max(500).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.scope === 'CATEGORY' && !v.categoryId)
      ctx.addIssue({ code: 'custom', path: ['categoryId'], message: 'Choose a category.' });
    if (v.scope === 'SELECTED' && !(v.productIds && v.productIds.length > 0))
      ctx.addIssue({
        code: 'custom',
        path: ['productIds'],
        message: 'Choose at least one product.',
      });
  });

export const putCountLinesSchema = z
  .object({
    lines: z
      .array(
        z
          .object({
            lineId: idStr,
            countedQty: qty.nullable(),
            note: z.string().trim().max(300).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(1000),
  })
  .strict();

export const countListQuerySchema = z
  .object({
    ...page,
    status: z.enum(['OPEN', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED']).optional(),
    locationId: idStr.optional(),
  })
  .strict();

// ------------------------------------------------------------------ adjustments and write-offs

export const ADJUSTMENT_KINDS = [
  'ADJUSTMENT',
  'WASTE',
  'EXPIRY_WRITE_OFF',
  'DAMAGE_WRITE_OFF',
] as const;

export const createAdjustmentSchema = z
  .object({
    locationId: idStr,
    kind: z.enum(ADJUSTMENT_KINDS),
    reason,
    photoFileIds: z.array(idStr).max(5).optional(),
    /** Create and send for approval in one step (the quick spoilage button). */
    submit: z.boolean().optional(),
    lines: z
      .array(
        z
          .object({
            productId: idStr,
            batchId: idStr.nullable().optional(),
            qtyChange: signedQty,
            note: z.string().trim().max(300).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.kind !== 'ADJUSTMENT') {
      v.lines.forEach((l, i) => {
        if (Number(l.qtyChange) > 0)
          ctx.addIssue({
            code: 'custom',
            path: ['lines', i, 'qtyChange'],
            message: 'A write-off or waste entry must reduce stock (use a negative quantity).',
          });
      });
    }
  });

export const adjustmentListQuerySchema = z
  .object({
    ...page,
    status: z.enum(['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED']).optional(),
    locationId: idStr.optional(),
    kind: z.enum(ADJUSTMENT_KINDS).optional(),
  })
  .strict();

export const addCountItemSchema = z
  .object({ productId: idStr, batchId: idStr.nullable().optional() })
  .strict();

// ------------------------------------------------------------------ customer referrals (docs/13 C3)

export const REFERRAL_STATUSES = ['OPEN', 'COLLECTED', 'CANCELLED'] as const;
export const createReferralSchema = z
  .object({
    fromLocationId: idStr,
    toLocationId: idStr,
    productId: idStr,
    qty: z
      .string()
      .regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a number with up to 3 decimals')
      .optional(),
    customerId: idStr.optional(),
    customerName: z.string().trim().min(1).max(120).optional(),
    saleId: idStr.optional(),
    consultationId: idStr.optional(),
    /** Ask the other place to keep the quantity for the customer for `sales.referralHoldHours`. */
    hold: z.boolean().optional(),
    note: z.string().trim().min(1).max(300).optional(),
  })
  .strict()
  .refine((r) => r.fromLocationId !== r.toLocationId, {
    message: 'Refer the customer to another place',
    path: ['toLocationId'],
  });
export const referralListQuerySchema = z
  .object({
    status: z.enum(REFERRAL_STATUSES).optional(),
    /** `in`: customers sent to my place; `out`: customers my place sent elsewhere. */
    direction: z.enum(['in', 'out']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();
export type CreateReferralInput = z.infer<typeof createReferralSchema>;
