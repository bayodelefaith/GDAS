import { z } from 'zod';

/** Request shapes for farm requisitions (docs/modules/inventory.md §5). Quantities only: no prices or costs are asked for or shown. */

const idStr = z.string().min(1).max(40);
const text = (max: number) => z.string().trim().min(1).max(max);
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date such as 2026-12-01');
const qty = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a number with up to 3 decimals')
  .refine((v) => Number(v) > 0, 'Must be more than zero');
const qtyOrZero = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a number with up to 3 decimals');
const page = z.coerce.number().int().min(1).default(1);
const pageSize = z.coerce.number().int().min(1).max(200).default(50);

export const REQUISITION_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'APPROVED',
  'PARTIALLY_ISSUED',
  'ISSUED',
  'REJECTED',
  'CANCELLED',
] as const;
export type RequisitionStatusName = (typeof REQUISITION_STATUSES)[number];

const line = z.object({ productId: idStr, qtyRequested: qty, note: text(200).optional() }).strict();
const lines = z
  .array(line)
  .min(1)
  .max(60)
  .refine((ls) => new Set(ls.map((l) => l.productId)).size === ls.length, {
    message: 'Each item can be asked for only once',
  });

export const createRequisitionSchema = z
  .object({
    /** The farm's store. A farm manager can leave it out. */
    requestingLocationId: idStr.optional(),
    sourceLocationId: idStr,
    purpose: z.enum(['FARM']).default('FARM'),
    neededBy: dateStr.optional(),
    notes: text(500).optional(),
    lines,
  })
  .strict();

export const updateRequisitionSchema = z
  .object({
    version: z.number().int().positive(),
    sourceLocationId: idStr.optional(),
    neededBy: dateStr.nullable().optional(),
    notes: text(500).nullable().optional(),
    lines: lines.optional(),
  })
  .strict();

/** Admin or Operations Manager. A line left out is approved as asked; a smaller quantity, or zero, approves less. */
export const approveRequisitionSchema = z
  .object({
    lines: z
      .array(z.object({ lineId: idStr, qtyApproved: qtyOrZero }).strict())
      .max(60)
      .optional(),
    note: text(300).optional(),
  })
  .strict();
export const rejectRequisitionSchema = z.object({ note: text(300) }).strict();
export const cancelRequisitionSchema = z.object({ reason: text(300) }).strict();

/** The source sends some or all of what was approved; it goes out as a transfer the farm then receives. */
export const issueRequisitionSchema = z
  .object({
    lines: z
      .array(z.object({ lineId: idStr, qty }).strict())
      .min(1)
      .max(60),
  })
  .strict();

/**
 * The farm sends back what it did not use (docs/13 #2): per line, a quantity (and the batch, for batch-tracked items). It
 * cannot be more than was issued less what is already on its way back or returned.
 */
export const returnRequisitionSchema = z
  .object({
    lines: z
      .array(z.object({ lineId: idStr, qty, batchId: idStr.optional() }).strict())
      .min(1)
      .max(60),
    notes: text(300).optional(),
  })
  .strict();
export type ReturnRequisitionInput = z.infer<typeof returnRequisitionSchema>;

export const requisitionListQuerySchema = z
  .object({
    status: z.enum(REQUISITION_STATUSES).optional(),
    requestingLocationId: idStr.optional(),
    sourceLocationId: idStr.optional(),
    page,
    pageSize,
  })
  .strict();

export type CreateRequisitionInput = z.infer<typeof createRequisitionSchema>;
export type UpdateRequisitionInput = z.infer<typeof updateRequisitionSchema>;

// ------------------------------------------------------------------------------------------------ Issue to Piggery

export const PIGGERY_ISSUE_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'ISSUED', 'CANCELLED'] as const;

const issueLine = z.object({ productId: idStr, batchId: idStr.optional(), qty }).strict();
/** Feed and drugs moved from a store to the piggery (docs/modules/inventory.md §6). The cost follows at what the stock cost. */
export const createPiggeryIssueSchema = z
  .object({
    sourceLocationId: idStr,
    notes: text(500).optional(),
    lines: z
      .array(issueLine)
      .min(1)
      .max(60)
      .refine(
        (ls) => new Set(ls.map((l) => `${l.productId}|${l.batchId ?? ''}`)).size === ls.length,
        {
          message: 'Each item can be on the issue only once',
        },
      ),
  })
  .strict();
export const piggeryIssueListQuerySchema = z
  .object({
    status: z.enum(PIGGERY_ISSUE_STATUSES).optional(),
    sourceLocationId: idStr.optional(),
    page,
    pageSize,
  })
  .strict();
export const cancelPiggeryIssueSchema = z.object({ reason: text(300) }).strict();
export type CreatePiggeryIssueInput = z.infer<typeof createPiggeryIssueSchema>;
