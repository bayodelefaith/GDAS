import { z } from 'zod';
import { normalizePhone } from './phone';

export const CUSTOMER_TYPES = [
  'FARMER',
  'TRADER',
  'INSTITUTION',
  'HOTEL_RESTAURANT',
  'RETAIL',
  'OTHER',
] as const;
export const CREDIT_STATUSES = ['CASH_ONLY', 'APPROVED', 'PAUSED'] as const;
export const PAYMENT_METHODS = ['CASH', 'TRANSFER', 'CARD'] as const; // CREDIT is only ever a sale method

const money = z
  .string()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'Use a naira amount such as 1250 or 1250.50');
const posMoney = money.refine((v) => Number(v) > 0, 'Must be more than zero');
const idStr = z.string().min(1).max(40);
const text = (max: number) => z.string().trim().min(1).max(max);

/** A phone number the user typed; stored as E.164. */
export const customerPhoneSchema = z
  .string()
  .trim()
  .min(1, 'Enter a phone number')
  .transform((v, ctx) => {
    const n = normalizePhone(v);
    if (!n) {
      ctx.addIssue({
        code: 'custom',
        message: 'Enter a valid phone number, such as 0803 123 4567',
      });
      return z.NEVER;
    }
    return n;
  });

const emailSchema = z.string().trim().toLowerCase().email().max(200);

export const createCustomerSchema = z
  .object({
    name: text(120),
    phone: customerPhoneSchema,
    email: emailSchema.optional(),
    address: text(300).optional(),
    farmLocation: text(200).optional(),
    type: z.enum(CUSTOMER_TYPES).default('FARMER'),
    isSupplyBuyer: z.boolean().default(false),
    consentSms: z.boolean().default(false),
    consentEmail: z.boolean().default(false),
    notes: text(1000).optional(),
  })
  .strict();
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;

/** Basic details only. Credit fields and consent have their own endpoints (and permissions). */
export const updateCustomerSchema = z
  .object({
    name: text(120).optional(),
    phone: customerPhoneSchema.optional(),
    email: emailSchema.nullable().optional(),
    address: text(300).nullable().optional(),
    farmLocation: text(200).nullable().optional(),
    type: z.enum(CUSTOMER_TYPES).optional(),
    isSupplyBuyer: z.boolean().optional(),
    notes: text(1000).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;

export const customerListQuerySchema = z
  .object({
    q: z.string().trim().max(80).optional(),
    creditStatus: z.enum(CREDIT_STATUSES).optional(),
    type: z.enum(CUSTOMER_TYPES).optional(),
    isSupplyBuyer: z.enum(['true', 'false']).optional(),
    includeInactive: z.enum(['true', 'false']).optional(),
    /** Only customers recorded on or after this business date (the "new this month" count). */
    createdFrom: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

/** `?q=` searches name or phone; `?phone=` finds the one customer with exactly that number (duplicate check). */
export const customerLookupQuerySchema = z
  .object({
    q: z.string().trim().min(2).max(80).optional(),
    phone: z.string().trim().min(1).max(30).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.q) !== Boolean(v.phone), 'Give either q or phone');

export const setConsentSchema = z
  .object({ consentSms: z.boolean(), consentEmail: z.boolean() })
  .strict();

export const optOutSchema = z
  .object({ channel: z.enum(['SMS', 'EMAIL']), optedOut: z.boolean() })
  .strict();

// Credit control (ADMIN only, docs/03 §2)
export const approveCreditSchema = z
  .object({ creditLimit: posMoney, reason: text(300).optional() })
  .strict();
export const changeCreditLimitSchema = z.object({ creditLimit: money, reason: text(300) }).strict();
export const pauseCreditSchema = z.object({ reason: text(300) }).strict();
export const reinstateCreditSchema = z.object({ reason: text(300).optional() }).strict();

export const mergeCustomersSchema = z.object({ sourceId: idStr, reason: text(300) }).strict();

// Receivables
export const recordPaymentSchema = z
  .object({
    customerId: idStr,
    amount: posMoney,
    method: z.enum(PAYMENT_METHODS),
    reference: text(120).optional(),
    locationId: idStr.optional(),
    /** Leave out to allocate oldest-due first. When given, only these are allocated and the rest stays on account. */
    allocations: z
      .array(z.object({ invoiceId: idStr, amount: posMoney }).strict())
      .max(100)
      .optional(),
    notes: text(500).optional(),
  })
  .strict();
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;

export const allocateExistingSchema = z
  .object({
    allocations: z
      .array(z.object({ invoiceId: idStr, amount: posMoney }).strict())
      .min(1)
      .max(100),
  })
  .strict();

export const invoiceListQuerySchema = z
  .object({
    customerId: idStr.optional(),
    status: z
      .enum(['DRAFT', 'ISSUED', 'PART_PAID', 'PAID', 'OVERDUE', 'CANCELLED', 'WRITTEN_OFF'])
      .optional(),
    source: z.enum(['STORE_CREDIT_SALE', 'SUPPLY', 'FARM_SALE', 'PIGGERY_SALE']).optional(),
    unitId: idStr.optional(),
    openOnly: z.enum(['true', 'false']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export const writeOffInvoiceSchema = z.object({ reason: text(300) }).strict();
export const cancelInvoiceSchema = z.object({ reason: text(300) }).strict();

export const agingQuerySchema = z
  .object({ unitId: idStr.optional(), customerId: idStr.optional() })
  .strict();
