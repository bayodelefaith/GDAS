import { z } from 'zod';

const money = z
  .string()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'Use a naira amount such as 1250 or 1250.50');
const posMoney = money.refine((v) => Number(v) > 0, 'Must be more than zero');
const qty = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a quantity with up to 3 decimals');
const posQty = qty.refine((v) => Number(v) > 0, 'Must be more than zero');
const pct = z.string().regex(/^\d{1,3}(\.\d{1,2})?$/, 'Use a percentage such as 10 or 7.5');
const idStr = z.string().min(1).max(40);
const note = z.string().trim().min(1).max(500);
const businessDateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// Shifts
export const openShiftSchema = z.object({ locationId: idStr, openingFloat: money }).strict();
export const closeShiftSchema = z.object({ countedCash: money, note: note.optional() }).strict();
export const approveVarianceSchema = z.object({ note }).strict();
export const forceCloseShiftSchema = z.object({ note }).strict();
export const shiftListQuerySchema = z
  .object({
    locationId: idStr.optional(),
    businessDate: businessDateStr.optional(),
    status: z.enum(['OPEN', 'PENDING_VARIANCE', 'CLOSED', 'APPROVED']).optional(),
  })
  .strict();

// Sales
export const discountSchema = z
  .object({ kind: z.enum(['AMOUNT', 'PCT']), value: z.union([money, pct]) })
  .strict();

export const createSaleSchema = z
  .object({
    locationId: idStr,
    customerId: idStr.optional(),
    prescriptionId: idStr.optional(),
    heldLabel: z.string().trim().max(60).optional(),
  })
  .strict();

export const saleLineSchema = z
  .object({
    productId: idStr,
    packId: idStr.optional(),
    qty: posQty,
    discount: discountSchema.optional(),
  })
  .strict();

/** The whole line set at once: the cart is replaced, repriced and recalculated in one step. */
export const setSaleLinesSchema = z
  .object({
    lines: z.array(saleLineSchema).max(200),
    billDiscount: discountSchema.optional(),
  })
  .strict();

export const setSaleCustomerSchema = z.object({ customerId: idStr.nullable() }).strict();
export const holdLabelSchema = z.object({ heldLabel: z.string().trim().max(60) }).strict();

export const SALE_APPROVAL_TYPES = ['DISCOUNT', 'RESTRICTED_PRODUCT', 'CREDIT_EXCEPTION'] as const;
/**
 * Asks for a manager's approval of what is in the cart now. Either an approver types their PIN on the spot, or the
 * request goes to the approvals inbox (`requestRemote`).
 */
export const requestSaleApprovalSchema = z
  .object({
    type: z.enum(SALE_APPROVAL_TYPES),
    approver: z
      .object({ identifier: z.string().trim().min(1).max(120), pin: z.string().regex(/^\d{4,6}$/) })
      .strict()
      .optional(),
    requestRemote: z.boolean().optional(),
    note: note.optional(),
    /** For CREDIT_EXCEPTION: how much of the sale would go on credit. */
    creditAmount: posMoney.optional(),
  })
  .strict()
  .refine(
    (v) => Boolean(v.approver) !== Boolean(v.requestRemote),
    'Give an approver PIN or ask remotely',
  )
  .refine(
    (v) => v.type !== 'CREDIT_EXCEPTION' || Boolean(v.creditAmount),
    'Say how much of the sale would go on credit',
  );

export const completeSaleSchema = z
  .object({
    payments: z
      .array(
        z
          .object({
            method: z.enum(['CASH', 'TRANSFER', 'CARD', 'CREDIT']),
            amount: posMoney,
            reference: z.string().trim().max(120).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(10),
    emailReceipt: z.boolean().optional(),
  })
  .strict();

export const voidSaleSchema = z.object({ reason: note }).strict();

export const saleListQuerySchema = z
  .object({
    locationId: idStr.optional(),
    from: businessDateStr.optional(),
    to: businessDateStr.optional(),
    cashierId: idStr.optional(),
    customerId: idStr.optional(),
    status: z.enum(['HELD', 'COMPLETED', 'VOIDED']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export const heldSalesQuerySchema = z.object({ locationId: idStr.optional() }).strict();

// Quick-pick grid on the till (Admin sets it per store; docs/07 §3.1 suggests 12 to 24 items).
export const MAX_FAVOURITES = 24;
export const favouritesQuerySchema = z.object({ locationId: idStr }).strict();
export const setFavouritesSchema = z
  .object({
    locationId: idStr,
    productIds: z.array(idStr).max(MAX_FAVOURITES, `At most ${MAX_FAVOURITES} items`),
  })
  .strict()
  .refine((v) => new Set(v.productIds).size === v.productIds.length, 'An item is listed twice');
