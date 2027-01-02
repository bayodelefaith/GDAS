import { z } from 'zod';
import { normalizePhone } from './phone';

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

/** The SMS companies GDAS can send texts through (D45). */
export const SMS_COMPANIES = ['BULKSMS_NIGERIA', 'TERMII'] as const;
export type SmsCompany = (typeof SMS_COMPANIES)[number];
export const SMS_COMPANY_NAME: Record<SmsCompany, string> = {
  BULKSMS_NIGERIA: 'BulkSMSNigeria',
  TERMII: 'Termii',
};

/** Saves an SMS company's details and sends texts through it from now on. */
export const saveSmsAccountSchema = z
  .object({
    provider: z.enum(SMS_COMPANIES),
    senderId: z
      .string()
      .trim()
      .regex(
        /^(?=.*[A-Za-z])[A-Za-z0-9][A-Za-z0-9 .&-]{1,9}[A-Za-z0-9]$/,
        'Use 3 to 11 letters and numbers, as registered with the SMS company.',
      ),
    /** Left out to keep the key already saved. */
    apiKey: z
      .string()
      .trim()
      .regex(
        /^[\x21-\x7e]{8,500}$/,
        'That does not look like an API key. Copy all of it, without spaces.',
      )
      .optional(),
    /** Termii only: the web address on the account's dashboard. Fixed to Termii's own domain so the key goes nowhere else. */
    baseUrl: z
      .string()
      .trim()
      .regex(
        /^https:\/\/([a-z0-9-]+\.)*termii\.com\/?$/i,
        'Use the address on your Termii dashboard, for example https://v3.api.termii.com',
      )
      .optional(),
  })
  .strict();
export type SaveSmsAccountInput = z.infer<typeof saveSmsAccountSchema>;

export const testSmsSchema = z
  .object({
    phone: z
      .string()
      .transform((v) => normalizePhone(v))
      .pipe(z.string({ error: 'Enter a valid phone number, such as 0803 123 4567' })),
  })
  .strict();

// Template editing (ADMIN only). An edit never changes a version: it adds a new one.
const channelEnum = z.enum(['EMAIL', 'SMS', 'IN_APP']);
const templateText = z.string().max(8000);

export const previewTemplateSchema = z
  .object({
    channel: channelEnum,
    subject: z.string().max(300).nullable().optional(),
    body: templateText.min(1),
  })
  .strict();

export const updateTemplateSchema = z
  .object({
    channel: channelEnum,
    subject: z.string().trim().max(300).nullable().optional(),
    body: templateText.trim().min(1, 'The message cannot be empty'),
    /** The version the editor started from; refuses an edit made on top of another admin's. */
    basedOnVersion: z.number().int().positive(),
    reason: z.string().trim().min(3).max(300),
  })
  .strict();

// ------------------------------------------------------------------------------------- message log and jobs

export const MESSAGE_STATUSES = [
  'QUEUED',
  'SENT',
  'DELIVERED',
  'FAILED',
  'BOUNCED',
  'SUPPRESSED',
] as const;

/** The message log (Admin): every email and SMS, with the filters the screen offers. Dates are business dates. */
export const messageLogQuerySchema = z
  .object({
    channel: z.enum(['EMAIL', 'SMS']).optional(),
    status: z.enum(MESSAGE_STATUSES).optional(),
    templateKey: z.string().min(1).max(80).optional(),
    /** Part of the address, name or subject. */
    q: z.string().trim().min(1).max(100).optional(),
    vendorId: idStr.optional(),
    customerId: idStr.optional(),
    entityType: z.string().min(1).max(40).optional(),
    entityId: idStr.optional(),
    from: businessDateStr.optional(),
    to: businessDateStr.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

/** Send a message again. A reason is kept in the audit log. */
export const resendMessageSchema = z.object({ reason: z.string().trim().min(3).max(200) }).strict();

export const jobRunListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
