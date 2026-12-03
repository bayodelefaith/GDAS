import { z } from 'zod';

const qty = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a quantity with up to 3 decimals');
const posQty = qty.refine((v) => Number(v) > 0, 'Must be more than zero');
const idStr = z.string().min(1).max(40);
const note = z.string().trim().min(1).max(500);
const businessDateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const REFUND_METHODS = ['CASH', 'TRANSFER', 'CARD', 'CREDIT_NOTE'] as const;

/** Starts a return of goods from a completed sale. `restock: false` means the goods are written off as damaged. */
export const createSaleReturnSchema = z
  .object({
    saleId: idStr,
    reason: note,
    refundMethod: z.enum(REFUND_METHODS),
    lines: z
      .array(z.object({ saleLineId: idStr, qty: posQty, restock: z.boolean() }).strict())
      .min(1)
      .max(200),
  })
  .strict();

export const saleReturnListQuerySchema = z
  .object({
    saleId: idStr.optional(),
    locationId: idStr.optional(),
    status: z.enum(['DRAFT', 'PENDING_APPROVAL', 'COMPLETED', 'REJECTED']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export const decideReturnSchema = z.object({ note }).strict();

// Receipts
export const receiptPrintQuerySchema = z
  .object({ width: z.enum(['58', '80']).default('80') })
  .strict();
export const reprintReceiptSchema = z
  .object({ reason: note, width: z.enum(['58', '80']).default('80') })
  .strict();

// Documents (PDF jobs)
export const DOCUMENT_KINDS = [
  'RECEIPT',
  'PAYMENT_RECEIPT',
  'INVOICE',
  'STATEMENT',
  'PURCHASE_ORDER',
  'GOODS_RECEIVED',
  'PRESCRIPTION',
  'DELIVERY_NOTE',
  'PAYSLIP',
  'WEEKLY_SUMMARY',
  'MONTH_END_PACK',
  'SUPPLY_ORDER',
] as const;
export const createDocumentSchema = z
  .object({
    kind: z.enum(DOCUMENT_KINDS),
    /** The sale, customer payment, invoice or customer the document is about. */
    entityId: idStr,
    /** Statements only. */
    from: businessDateStr.optional(),
    to: businessDateStr.optional(),
  })
  .strict();
