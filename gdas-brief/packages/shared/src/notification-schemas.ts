import { z } from 'zod';

const idStr = z.string().min(1).max(40);
const email = z.string().trim().toLowerCase().email().max(200);
const businessDateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** The bell: my notifications, newest first. */
export const notificationListQuerySchema = z
  .object({
    unread: z.enum(['true', 'false']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export const setPreferenceSchema = z
  .object({
    type: z.string().min(1).max(80),
    email: z.boolean().optional(),
    inApp: z.boolean().optional(),
    digest: z.boolean().optional(),
  })
  .strict();

/** Email a receipt: to the customer's address, or to one typed now (optionally kept on the customer). */
export const emailReceiptSchema = z
  .object({ email: email.optional(), saveToCustomer: z.boolean().optional() })
  .strict();

export const emailDocumentSchema = z.object({ email: email.optional() }).strict();

export const emailStatementSchema = z
  .object({
    email: email.optional(),
    from: businessDateStr.optional(),
    to: businessDateStr.optional(),
  })
  .strict();

export const messageIdParam = idStr;
