import { z } from 'zod';
import { CATEGORY_KINDS } from './catalogue-schemas';
import { normalizePhone } from './phone';

const money = z
  .string()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'Use a naira amount such as 1250 or 1250.50');
const posMoney = money.refine((v) => Number(v) > 0, 'Must be more than zero');
const posQty = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a quantity with up to 3 decimals')
  .refine((v) => Number(v) > 0, 'Must be more than zero');
const idStr = z.string().min(1).max(40);
const text = (max: number) => z.string().trim().min(1).max(max);
const businessDateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date such as 2026-11-24');
const email = z.string().trim().toLowerCase().email().max(200);

// ------------------------------------------------------------------------------------------------ vendors

/** A phone number typed by a person; stored as E.164 like customers'. */
const vendorPhone = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const n = normalizePhone(v);
    if (!n) {
      ctx.addIssue({ code: 'custom', message: `"${v}" is not a valid phone number` });
      return z.NEVER;
    }
    return n;
  });

const accountNumber = z
  .string()
  .trim()
  .regex(/^\d{6,20}$/, 'An account number is digits only, 6 to 20 of them');

const vendorFields = {
  contactPerson: text(120).optional(),
  phones: z.array(vendorPhone).max(5).default([]),
  emails: z.array(email).max(5).default([]),
  address: text(300).optional(),
  categoryKinds: z.array(z.enum(CATEGORY_KINDS)).max(CATEGORY_KINDS.length).default([]),
  paymentTermsDays: z.number().int().min(0).max(365).default(0),
  paymentTermsText: text(200).optional(),
  bankName: text(120).optional(),
  bankAccountNo: accountNumber.optional(),
  bankAccountName: text(120).optional(),
  taxId: text(60).optional(),
  notes: text(1000).optional(),
};

export const createVendorSchema = z
  .object({ name: z.string().trim().min(2).max(120), ...vendorFields })
  .strict();

/** Only the fields sent change. `null` clears an optional field. `version` is the one the editor started from. */
export const updateVendorSchema = z
  .object({
    version: z.number().int().positive(),
    name: z.string().trim().min(2).max(120).optional(),
    contactPerson: text(120).nullable().optional(),
    phones: z.array(vendorPhone).max(5).optional(),
    emails: z.array(email).max(5).optional(),
    address: text(300).nullable().optional(),
    categoryKinds: z.array(z.enum(CATEGORY_KINDS)).max(CATEGORY_KINDS.length).optional(),
    paymentTermsDays: z.number().int().min(0).max(365).optional(),
    paymentTermsText: text(200).nullable().optional(),
    bankName: text(120).nullable().optional(),
    bankAccountNo: accountNumber.nullable().optional(),
    bankAccountName: text(120).nullable().optional(),
    taxId: text(60).nullable().optional(),
    notes: text(1000).nullable().optional(),
    reason: text(300).optional(),
  })
  .strict();

export const vendorStatusSchema = z.object({ reason: text(300) }).strict();

export const vendorListQuerySchema = z
  .object({
    q: z.string().trim().max(80).optional(),
    active: z.enum(['true', 'false', 'all']).default('true'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

// ------------------------------------------------------------------------------------------ vendor products

export const createVendorProductSchema = z
  .object({
    productId: idStr,
    packId: idStr,
    price: posMoney,
    /** Leave out to start today. */
    effectiveFrom: businessDateStr.optional(),
    leadTimeDays: z.number().int().min(0).max(365).optional(),
    minOrderQty: posQty.optional(),
    isPreferred: z.boolean().default(false),
    rank: z.number().int().min(1).max(99).default(1),
  })
  .strict();

export const updateVendorProductSchema = z
  .object({
    leadTimeDays: z.number().int().min(0).max(365).nullable().optional(),
    minOrderQty: posQty.nullable().optional(),
    isPreferred: z.boolean().optional(),
    rank: z.number().int().min(1).max(99).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

/** A new price. It starts on `effectiveFrom` (today by default); the old one stays in the history. */
export const addVendorPriceSchema = z
  .object({
    price: posMoney,
    effectiveFrom: businessDateStr.optional(),
    reason: text(300).optional(),
  })
  .strict();

export const vendorProductListQuerySchema = z
  .object({
    productId: idStr.optional(),
    vendorId: idStr.optional(),
    active: z.enum(['true', 'false', 'all']).default('true'),
  })
  .strict();

// ------------------------------------------------------------------------------------------ purchase orders

export const PO_STATUSES = [
  'DRAFT',
  'PENDING_APPROVAL',
  'APPROVED',
  'SENT',
  'CONFIRMED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CLOSED',
  'CANCELLED',
] as const;

/** An attendant sends no `unitPrice`: prices come from the vendor's price list when an Admin or Ops Manager opens the draft. */
const poLine = z
  .object({
    productId: idStr,
    packId: idStr,
    qtyPacks: posQty,
    unitPrice: posMoney.optional(),
    note: text(200).optional(),
  })
  .strict();

const poLines = z
  .array(poLine)
  .min(1, 'Add at least one item')
  .max(100)
  .refine(
    (ls) => new Set(ls.map((l) => `${l.productId}|${l.packId}`)).size === ls.length,
    'An item is listed twice. Add its quantities together.',
  );

export const createPoSchema = z
  .object({
    vendorId: idStr,
    deliveryLocationId: idStr.optional(),
    deliverToPiggery: z.boolean().default(false),
    expectedDate: businessDateStr.optional(),
    notes: text(1000).optional(),
    lines: poLines,
    /** D41: signed LPOs uploaded first through /files (purpose `lpo`). Admin and Operations Manager only. */
    lpoFileIds: z.array(idStr).max(5).optional(),
  })
  .strict();

/** Draft only. `lines`, when sent, replaces the whole set. */
export const updatePoSchema = z
  .object({
    version: z.number().int().positive(),
    deliveryLocationId: idStr.nullable().optional(),
    deliverToPiggery: z.boolean().optional(),
    expectedDate: businessDateStr.nullable().optional(),
    notes: text(1000).nullable().optional(),
    lines: poLines.optional(),
  })
  .strict();

/** Admin and Ops set prices on a draft that was made without them. */
export const setPoPricesSchema = z
  .object({
    prices: z
      .array(z.object({ lineNo: z.number().int().min(1), unitPrice: posMoney }).strict())
      .min(1)
      .max(100),
  })
  .strict();

export const cancelPoSchema = z.object({ reason: text(300) }).strict();
export const confirmPoSchema = z.object({ promisedDate: businessDateStr.optional() }).strict();

/** After an order has gone out. The whole line set is given again, with the reason. */
export const amendPoSchema = z
  .object({
    version: z.number().int().positive(),
    lines: poLines,
    expectedDate: businessDateStr.nullable().optional(),
    reason: text(300),
  })
  .strict();

export const PO_PAYMENT_FILTERS = ['OWED', 'NOT_BILLED', 'UNPAID', 'PART_PAID', 'PAID'] as const;
export const poListQuerySchema = z
  .object({
    status: z.enum(PO_STATUSES).optional(),
    vendorId: idStr.optional(),
    locationId: idStr.optional(),
    /** D41, Admin and Operations Manager: `OWED` is every order not yet fully paid (not billed, unpaid or part paid). */
    payment: z.enum(PO_PAYMENT_FILTERS).optional(),
    /** Order number or vendor name, any part, any case. */
    q: z.string().trim().max(60).optional(),
    /** Groups of statuses for the list's quick filter: still with GDAS, with the vendor, delivered. */
    stage: z.enum(['NEEDS_ACTION', 'SENT', 'RECEIVED']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

// ------------------------------------------------------------------------------------------------ reorder

export const reorderListQuerySchema = z.object({ locationId: idStr.optional() }).strict();

/** One draft order per vendor and delivery place. `vendorId` and `packId` default to the product's preferred ones. */
export const draftPosFromReorderSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            productId: idStr,
            locationId: idStr,
            packId: idStr.optional(),
            vendorId: idStr.optional(),
            qtyPacks: posQty,
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict();

// ------------------------------------------------------------------------------------------------ sending

/**
 * What the Send screen posts: who gets the email and the SMS, and the wording if the sender changed it. Leaving out
 * `subject`, `body` or `smsBody` uses the template's wording.
 */
export const sendPoSchema = z
  .object({
    emailTo: z.array(email).min(1, 'Choose at least one email address').max(5),
    smsTo: z.array(vendorPhone).max(5).default([]),
    subject: text(300).optional(),
    body: z.string().trim().min(1).max(5000).optional(),
    smsBody: z.string().trim().min(1).max(320).optional(),
  })
  .strict();

export const poSendPreviewQuerySchema = z
  .object({ mode: z.enum(['send', 'cancel']).default('send') })
  .strict();

// ------------------------------------------------------------------------------------------ goods received

export const GRN_CONDITIONS = ['OK', 'SHORT', 'DAMAGED', 'WRONG_ITEM', 'EXPIRED'] as const;
export const GRN_STATUSES = ['DRAFT', 'POSTED', 'CANCELLED'] as const;

/** Zero is allowed here: "nothing of this arrived" is recorded with a condition and a note. */
const qtyOrZero = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a quantity with up to 3 decimals');
const unitCost = z
  .string()
  .regex(/^\d{1,14}(\.\d{1,4})?$/, 'Use a cost with up to 4 decimals')
  .refine((v) => Number(v) > 0, 'Must be more than zero');

/**
 * Against an order, a line names its `poLineId` and the product, pack and price come from the order (so a storekeeper
 * never sees or types a price). Without an order (Admin and Ops only) it names the product and pack and gives a price.
 */
const grnLine = z
  .object({
    poLineId: idStr.optional(),
    productId: idStr.optional(),
    packId: idStr.optional(),
    qtyPacks: qtyOrZero,
    pricePerPack: posMoney.optional(),
    batchNo: text(60).optional(),
    expiryDate: businessDateStr.optional(),
    condition: z.enum(GRN_CONDITIONS).default('OK'),
    note: text(300).optional(),
    photoFileIds: z.array(idStr).max(6).default([]),
  })
  .strict();

const grnHeader = {
  vendorInvoiceNo: text(60).optional(),
  deliveryNoteNo: text(60).optional(),
  notes: text(1000).optional(),
  /** Needed (Admin and Ops only) when a line brings in more than the order still has to come. */
  overReceiptReason: text(300).optional(),
};

export const createGrnSchema = z
  .object({
    poId: idStr.optional(),
    vendorId: idStr.optional(),
    locationId: idStr.optional(),
    toPiggery: z.boolean().default(false),
    ...grnHeader,
    lines: z.array(grnLine).min(1, 'Add at least one line').max(100),
  })
  .strict();

/** A draft only. `lines`, when sent, replaces the whole set. */
export const updateGrnSchema = z
  .object({
    version: z.number().int().positive(),
    vendorInvoiceNo: text(60).nullable().optional(),
    deliveryNoteNo: text(60).nullable().optional(),
    notes: text(1000).nullable().optional(),
    overReceiptReason: text(300).nullable().optional(),
    lines: z.array(grnLine).min(1).max(100).optional(),
  })
  .strict();

/** The prices on the vendor's invoice, per pack, so what the goods really cost replaces what the order said. */
export const confirmGrnCostSchema = z
  .object({
    lines: z
      .array(z.object({ lineId: idStr, pricePerPack: posMoney }).strict())
      .min(1)
      .max(100),
    reason: text(300),
  })
  .strict();

export const grnListQuerySchema = z
  .object({
    status: z.enum(GRN_STATUSES).optional(),
    poId: idStr.optional(),
    vendorId: idStr.optional(),
    locationId: idStr.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export const openOrdersQuerySchema = z.object({ locationId: idStr.optional() }).strict();

/** Closes what is still owed on a part-delivered order (a reason is needed) or a fully delivered one. */
export const closePoSchema = z.object({ reason: text(300).optional() }).strict();

// ------------------------------------------------------------------------------------------- vendor returns

export const VENDOR_RETURN_STATUSES = [
  'DRAFT',
  'PENDING_APPROVAL',
  'COMPLETED',
  'CANCELLED',
] as const;

export const createVendorReturnSchema = z
  .object({
    vendorId: idStr,
    grnId: idStr.optional(),
    locationId: idStr,
    reason: text(300),
    lines: z
      .array(
        z
          .object({
            productId: idStr,
            batchId: idStr.optional(),
            qtyBase: posQty,
            /** What the vendor is credited per base unit. Leave out for what it cost us. */
            unitCost: unitCost.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

export const approveVendorReturnSchema = z
  .object({ creditAmount: money.optional(), note: text(300).optional() })
  .strict();

export const decideVendorReturnSchema = z.object({ note: text(300) }).strict();

export const vendorReturnListQuerySchema = z
  .object({
    status: z.enum(VENDOR_RETURN_STATUSES).optional(),
    vendorId: idStr.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

// ------------------------------------------------------------------------------------- vendor invoices and payments

export const VENDOR_INVOICE_STATUSES = [
  'UNPAID',
  'PART_PAID',
  'PAID',
  'OVERDUE',
  'CANCELLED',
  'WRITTEN_OFF',
] as const;
export const MATCH_STATUSES = ['MATCHED', 'PRICE_VARIANCE', 'QTY_VARIANCE', 'UNMATCHED'] as const;
export const VENDOR_PAYMENT_METHODS = ['TRANSFER', 'CASH', 'CHEQUE', 'OTHER'] as const;

const zeroOrMoney = z
  .string()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'Use a naira amount such as 1250 or 1250.50');

/** The vendor's invoice. Lines are optional; with them the quantities can be matched as well as the total. */
export const createVendorInvoiceSchema = z
  .object({
    vendorId: idStr,
    invoiceNo: text(60),
    invoiceDate: businessDateStr,
    /** Leave out for the invoice date plus the vendor's payment terms. */
    dueDate: businessDateStr.optional(),
    amount: posMoney,
    vatAmount: zeroOrMoney.optional(),
    whtAmount: zeroOrMoney.optional(),
    poIds: z.array(idStr).max(20).default([]),
    grnIds: z.array(idStr).max(20).default([]),
    fileId: idStr.optional(),
    notes: text(500).optional(),
    lines: z
      .array(
        z
          .object({ productId: idStr, packId: idStr, qtyPacks: posQty, unitPrice: posMoney })
          .strict(),
      )
      .max(100)
      .optional(),
  })
  .strict();

export const updateVendorInvoiceSchema = z
  .object({
    version: z.number().int().positive(),
    dueDate: businessDateStr.optional(),
    vatAmount: zeroOrMoney.nullable().optional(),
    whtAmount: zeroOrMoney.nullable().optional(),
    notes: text(500).nullable().optional(),
    fileId: idStr.nullable().optional(),
  })
  .strict();

export const vendorInvoiceListQuerySchema = z
  .object({
    vendorId: idStr.optional(),
    status: z.enum(VENDOR_INVOICE_STATUSES).optional(),
    matchStatus: z.enum(MATCH_STATUSES).optional(),
    openOnly: z.enum(['true', 'false']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export const cancelVendorInvoiceSchema = z.object({ reason: text(300) }).strict();
export const writeOffVendorInvoiceSchema = z.object({ reason: text(300) }).strict();

const settleLines = z.array(z.object({ invoiceId: idStr, amount: posMoney }).strict()).max(100);

/**
 * A payment to a vendor. Without `allocations` it is spread over their open invoices, oldest due first; what is left
 * stays on account. An invoice whose match found a variance is paid only when the payer says they know.
 */
export const createVendorPaymentSchema = z
  .object({
    vendorId: idStr,
    amount: posMoney,
    method: z.enum(VENDOR_PAYMENT_METHODS),
    reference: text(120).optional(),
    paidOn: businessDateStr.optional(),
    notes: text(500).optional(),
    allocations: settleLines.optional(),
    acknowledgeVariance: z.boolean().default(false),
  })
  .strict()
  .refine((v) => !['TRANSFER', 'CHEQUE'].includes(v.method) || Boolean(v.reference), {
    message: 'Enter the transfer reference or the cheque number',
    path: ['reference'],
  });

/** Puts money paid on account, or a credit note, against invoices. */
export const settleVendorInvoicesSchema = z
  .object({ allocations: settleLines.min(1), acknowledgeVariance: z.boolean().default(false) })
  .strict();

export const vendorPaymentListQuerySchema = z
  .object({
    vendorId: idStr.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export const payablesAgingQuerySchema = z.object({ vendorId: idStr.optional() }).strict();
export const vendorStatementQuerySchema = z
  .object({ from: businessDateStr.optional(), to: businessDateStr.optional() })
  .strict();

/** D41: the signed LPO uploaded first through /files (purpose `lpo`), then attached to the order. */
export const attachLpoSchema = z.object({ fileId: idStr }).strict();
