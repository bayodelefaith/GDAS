import { z } from 'zod';

/**
 * Request shapes for expense reports, harvests and their allocations, and farm sales (docs/modules/farms.md, finance.md §2,
 * docs/05 §16 and §19). The people who report an expense or record a harvest send quantities and receipts, never money; money
 * fields exist only on the requests an Admin or Operations Manager makes, and the service refuses them from anyone else.
 */

const idStr = z.string().min(1).max(40);
const text = (max: number) => z.string().trim().min(1).max(max);
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date such as 2026-12-01');
const qty = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a number with up to 3 decimals')
  .refine((v) => Number(v) > 0, 'Must be more than zero');
const qtyOrZero = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a number with up to 3 decimals');
/** Naira to the kobo. */
const money = z
  .string()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'Use an amount such as 12500.00')
  .refine((v) => Number(v) > 0, 'Must be more than zero');
const moneyOrZero = z.string().regex(/^\d{1,16}(\.\d{1,2})?$/, 'Use an amount such as 12500.00');
/** A cost per kilogram, to four decimals. */
const unitCost = z.string().regex(/^\d{1,14}(\.\d{1,4})?$/, 'Use an amount such as 412.5000');
const page = z.coerce.number().int().min(1).default(1);
const pageSize = z.coerce.number().int().min(1).max(200).default(50);

// ------------------------------------------------------------------------------------------------ expenses

export const EXPENSE_STATUSES = [
  'SUBMITTED',
  'QUERIED',
  'CONFIRMED',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
] as const;
export type ExpenseStatusName = (typeof EXPENSE_STATUSES)[number];

/** What a person reports: a date, a category, what it was for, and the receipts. The Admin or Operations Manager may add the amount. */
export const submitExpenseSchema = z
  .object({
    date: dateStr,
    categoryId: idStr,
    description: text(500),
    receiptFileIds: z.array(idStr).max(10).default([]),
    /** Where it was spent. A person with one place can leave it out. */
    locationId: idStr.optional(),
    /** Admin and Operations Manager only: for an expense not tied to a place. */
    unitId: idStr.optional(),
    cropCycleId: idStr.optional(),
    plotId: idStr.optional(),
    /** Admin and Operations Manager only. */
    vendorId: idStr.optional(),
    /** Admin and Operations Manager only: an expense they enter with the amount goes straight to approval. */
    amount: money.optional(),
    /** Admin and Operations Manager only: save although the same amount, day and vendor was entered within a week. */
    allowDuplicate: z.boolean().optional(),
  })
  .strict();

/** The reporter changes what they reported, from the version they saw, while it is waiting or queried. */
export const updateExpenseSchema = z
  .object({
    version: z.number().int().positive(),
    date: dateStr.optional(),
    categoryId: idStr.optional(),
    description: text(500).optional(),
    receiptFileIds: z.array(idStr).max(10).optional(),
    cropCycleId: idStr.nullable().optional(),
    plotId: idStr.nullable().optional(),
  })
  .strict();

export const confirmExpenseSchema = z
  .object({
    version: z.number().int().positive(),
    amount: money,
    categoryId: idStr.optional(),
    description: text(500).optional(),
    cropCycleId: idStr.nullable().optional(),
    plotId: idStr.nullable().optional(),
    vendorId: idStr.nullable().optional(),
    allowDuplicate: z.boolean().optional(),
  })
  .strict();
export const queryExpenseSchema = z
  .object({ version: z.number().int().positive(), note: text(500) })
  .strict();
export const rejectExpenseSchema = z.object({ note: text(500) }).strict();
export const approveExpenseSchema = z.object({ note: text(500).optional() }).strict();

/** How an expense was paid (docs/13 #11). */
export const EXPENSE_PAY_METHODS = ['CASH', 'TRANSFER', 'CARD', 'CHEQUE'] as const;
export const markExpensePaidSchema = z
  .object({
    paidAt: dateStr,
    method: z.enum(EXPENSE_PAY_METHODS),
    reference: text(80).optional(),
  })
  .strict();
export type MarkExpensePaidInput = z.infer<typeof markExpensePaidSchema>;

export const expenseListQuerySchema = z
  .object({
    status: z.enum(EXPENSE_STATUSES).optional(),
    unitId: idStr.optional(),
    categoryId: idStr.optional(),
    farmId: idStr.optional(),
    cropCycleId: idStr.optional(),
    from: dateStr.optional(),
    to: dateStr.optional(),
    /** `true`: only what I reported. */
    mine: z.enum(['true', 'false']).optional(),
    /** `true`: marked paid; `false`: approved and not yet marked paid (automatic expenses are left out). */
    paid: z.enum(['true', 'false']).optional(),
    page,
    pageSize,
  })
  .strict();

export const UNIT_TYPE_NAMES = ['STORE', 'SUPPLY', 'FARM', 'PIGGERY', 'HEAD_OFFICE'] as const;
export const createExpenseCategorySchema = z
  .object({ name: text(80), unitTypes: z.array(z.enum(UNIT_TYPE_NAMES)).min(1) })
  .strict();
export const updateExpenseCategorySchema = z
  .object({
    name: text(80).optional(),
    unitTypes: z.array(z.enum(UNIT_TYPE_NAMES)).min(1).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();
export const expenseCategoryQuerySchema = z
  .object({
    unitType: z.enum(UNIT_TYPE_NAMES).optional(),
    all: z.enum(['true', 'false']).optional(),
  })
  .strict();

// ------------------------------------------------------------------------------------------------ harvests

export const HARVEST_DESTINATIONS = ['STORE', 'SUPPLY', 'DIRECT_SALE', 'WASTE'] as const;
export type HarvestDestinationName = (typeof HARVEST_DESTINATIONS)[number];

export const createHarvestSchema = z
  .object({
    date: dateStr,
    marketableQty: qtyOrZero,
    wasteQty: qtyOrZero.default('0'),
    plantMortality: z.number().int().min(0).max(100_000_000).optional(),
    notes: text(1000).optional(),
  })
  .strict()
  .refine((h) => Number(h.marketableQty) + Number(h.wasteQty) > 0, {
    message: 'Enter what was harvested, or what was wasted',
    path: ['marketableQty'],
  });
export const harvestListQuerySchema = z
  .object({ cropCycleId: idStr.optional(), farmId: idStr.optional(), page, pageSize })
  .strict();

const buyer = {
  customerId: idStr.optional(),
  buyerName: text(120).optional(),
  marketDestination: text(120).optional(),
  agentName: text(120).optional(),
};

/**
 * Sharing out what was harvested. To the store: which store and which produce item, and the store receives it. To supply: kept
 * for the supply order (slice 5 links it to sourcing). A direct sale names the buyer. Waste is only counted.
 */
export const allocateHarvestSchema = z
  .object({
    destination: z.enum(HARVEST_DESTINATIONS),
    qty,
    /** The day it was shared out; today when left out. Never before the harvest. */
    date: dateStr.optional(),
    locationId: idStr.optional(),
    productId: idStr.optional(),
    ...buyer,
    notes: text(300).optional(),
  })
  .strict()
  .superRefine((a, ctx) => {
    const need = (k: string, why: string) =>
      ctx.addIssue({ code: 'custom', path: [k], message: why });
    if (a.destination === 'STORE') {
      if (!a.locationId) need('locationId', 'Choose the store');
      if (!a.productId) need('productId', 'Choose the produce item the store will hold it as');
    }
    if (a.destination === 'DIRECT_SALE' && !a.customerId && !a.buyerName)
      need('buyerName', 'Say who bought it');
    if (a.destination !== 'STORE' && (a.locationId || a.productId))
      need('locationId', 'A store and item are only for produce going to a store');
    if (
      a.destination !== 'DIRECT_SALE' &&
      (a.customerId || a.buyerName || a.marketDestination || a.agentName)
    )
      need('buyerName', 'Buyer details are only for a direct sale');
  });

/** Admin and Operations Manager: set the cost per kilogram on an allocation before it is received. */
export const allocationCostSchema = z.object({ unitCost, reason: text(300) }).strict();

// ------------------------------------------------------------------------------------------------ farm sales

export const FARM_SALE_STATUSES = ['RECORDED', 'PRICED', 'CANCELLED'] as const;

/** The manager records that produce was sold: no price. */
export const createFarmSaleSchema = z
  .object({
    farmId: idStr,
    date: dateStr,
    /**
     * The harvest it came from (docs/13 #7). The sale is then a share-out of that harvest, checked against what is left.
     * Without one, only the Admin or Operations Manager may record it, with a reason.
     */
    harvestId: idStr.optional(),
    reason: text(300).optional(),
    cropId: idStr.optional(),
    productId: idStr.optional(),
    qtySold: qty,
    ...buyer,
  })
  .strict()
  .refine((s) => Boolean(s.customerId) || Boolean(s.buyerName), {
    message: 'Say who bought it',
    path: ['buyerName'],
  });

/** Admin and Operations Manager: what it sold for. Total and net are worked out, never typed. */
export const FARM_SALE_PAY_METHODS = ['CASH', 'TRANSFER', 'CARD'] as const;
export const priceFarmSaleSchema = z
  .object({
    unitPrice: moneyOrZero,
    agentFee: moneyOrZero.optional(),
    logisticsCost: moneyOrZero.optional(),
    /**
     * What the buyer paid at the sale (docs/13 #6); the whole total when left out. Anything unpaid is raised as an
     * invoice, which needs a registered customer approved for credit.
     */
    amountPaid: moneyOrZero.optional(),
    paymentMethod: z.enum(FARM_SALE_PAY_METHODS).optional(),
  })
  .strict();
export const cancelFarmSaleSchema = z.object({ reason: text(300) }).strict();
export const farmSaleListQuerySchema = z
  .object({
    farmId: idStr.optional(),
    harvestId: idStr.optional(),
    status: z.enum(FARM_SALE_STATUSES).optional(),
    from: dateStr.optional(),
    to: dateStr.optional(),
    page,
    pageSize,
  })
  .strict();

export type SubmitExpenseInput = z.infer<typeof submitExpenseSchema>;
export type UpdateExpenseInput = z.infer<typeof updateExpenseSchema>;
export type ConfirmExpenseInput = z.infer<typeof confirmExpenseSchema>;
export type CreateHarvestInput = z.infer<typeof createHarvestSchema>;
export type AllocateHarvestInput = z.infer<typeof allocateHarvestSchema>;
export type CreateFarmSaleInput = z.infer<typeof createFarmSaleSchema>;
export type PriceFarmSaleInput = z.infer<typeof priceFarmSaleSchema>;

/**
 * D31: a store asks a farm for produce harvested and not yet shared out. The Admin approves; it then becomes a share-out
 * of the harvest to that store, as the produce item the store sells.
 */
export const produceRequestSchema = z
  .object({
    locationId: idStr,
    productId: idStr,
    qty,
    note: text(300).optional(),
  })
  .strict();
export type ProduceRequestInput = z.infer<typeof produceRequestSchema>;
