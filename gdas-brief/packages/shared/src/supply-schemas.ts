import { z } from 'zod';

/**
 * Request shapes for the supply module (docs/modules/supply.md). The supply officer works in kilograms and activities: every
 * price, cost and money total is entered by the Admin or Operations Manager, and the service refuses a money field from anyone
 * else.
 */

const idStr = z.string().min(1).max(40);
const text = (max: number) => z.string().trim().min(1).max(max);
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date such as 2026-12-01');
const kg = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use kilograms with up to 3 decimals')
  .refine((v) => Number(v) > 0, 'Must be more than zero');
const kgOrZero = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use kilograms with up to 3 decimals');
/** Naira per kilogram, to four decimals (a farm's production cost has four). */
const pricePerKg = z.string().regex(/^\d{1,14}(\.\d{1,4})?$/, 'Use an amount such as 412.5000');
const page = z.coerce.number().int().min(1).default(1);
const pageSize = z.coerce.number().int().min(1).max(200).default(50);

export const SUPPLY_STATUSES = [
  'ORDERED',
  'SOURCED',
  'DISPATCHED',
  'DELIVERED',
  'INVOICED',
  'PAID',
  'CANCELLED',
] as const;
export type SupplyStatusName = (typeof SUPPLY_STATUSES)[number];
export const SUPPLY_DESTINATIONS = ['EXTERNAL_BUYER', 'OWN_STORE'] as const;

/** Where an order may go next (docs/modules/supply.md §2). An own-store order never reaches invoiced or paid. */
const NEXT: Record<SupplyStatusName, readonly SupplyStatusName[]> = {
  ORDERED: ['SOURCED', 'CANCELLED'],
  SOURCED: ['ORDERED', 'DISPATCHED', 'CANCELLED'],
  DISPATCHED: ['DELIVERED'],
  DELIVERED: ['INVOICED'],
  INVOICED: ['PAID'],
  PAID: [],
  CANCELLED: [],
};
export const canMoveSupplyOrder = (from: SupplyStatusName, to: SupplyStatusName): boolean =>
  NEXT[from].includes(to);

// ------------------------------------------------------------------------------------------------ sources

export const createSupplySourceSchema = z
  .object({
    name: text(120),
    contactPerson: text(120).optional(),
    phone: text(40).optional(),
    location: text(200).optional(),
    produceSupplied: text(200).optional(),
    notes: text(1000).optional(),
    /** Admin and Operations Manager only. */
    bankName: text(80).optional(),
    bankAccountNo: z
      .string()
      .regex(/^\d{6,20}$/, 'Use digits only')
      .optional(),
    bankAccountName: text(120).optional(),
  })
  .strict();
export const updateSupplySourceSchema = z
  .object({
    name: text(120).optional(),
    contactPerson: text(120).nullable().optional(),
    phone: text(40).nullable().optional(),
    location: text(200).nullable().optional(),
    produceSupplied: text(200).nullable().optional(),
    notes: text(1000).nullable().optional(),
    isActive: z.boolean().optional(),
    bankName: text(80).nullable().optional(),
    bankAccountNo: z
      .string()
      .regex(/^\d{6,20}$/, 'Use digits only')
      .nullable()
      .optional(),
    bankAccountName: text(120).nullable().optional(),
  })
  .strict();
export const supplySourceListQuerySchema = z
  .object({
    type: z.enum(['OWN_FARM', 'EXTERNAL']).optional(),
    all: z.enum(['true', 'false']).optional(),
    page,
    pageSize,
  })
  .strict();

// ------------------------------------------------------------------------------------------------ orders

const orderLine = z.object({ productId: idStr, qtyRequestedKg: kg }).strict();

export const createSupplyOrderSchema = z
  .object({
    destinationType: z.enum(SUPPLY_DESTINATIONS),
    /** The buyer, for an order to an external buyer. */
    customerId: idStr.optional(),
    /** The store, for an order to our own store. */
    destinationLocationId: idStr.optional(),
    requiredDate: dateStr.optional(),
    deliveryAddress: text(300).optional(),
    instructions: text(1000).optional(),
    lines: z.array(orderLine).min(1).max(40),
    /** Admin and Operations Manager only: create it although the buyer's credit is on hold. */
    overrideCreditHold: z.boolean().optional(),
  })
  .strict()
  .superRefine((o, ctx) => {
    if (o.destinationType === 'EXTERNAL_BUYER') {
      if (!o.customerId)
        ctx.addIssue({ code: 'custom', path: ['customerId'], message: 'Choose the buyer' });
      if (o.destinationLocationId)
        ctx.addIssue({
          code: 'custom',
          path: ['destinationLocationId'],
          message: 'A store is only for an order to our own store',
        });
    } else {
      if (!o.destinationLocationId)
        ctx.addIssue({
          code: 'custom',
          path: ['destinationLocationId'],
          message: 'Choose the store',
        });
      if (o.customerId)
        ctx.addIssue({
          code: 'custom',
          path: ['customerId'],
          message: 'A buyer is only for an order to an external buyer',
        });
    }
    const products = o.lines.map((l) => l.productId);
    if (new Set(products).size !== products.length)
      ctx.addIssue({
        code: 'custom',
        path: ['lines'],
        message: 'Each produce item can be on the order only once',
      });
  });

export const updateSupplyOrderSchema = z
  .object({
    version: z.number().int().positive(),
    requiredDate: dateStr.nullable().optional(),
    deliveryAddress: text(300).nullable().optional(),
    instructions: text(1000).nullable().optional(),
    /** Change what was asked for, while nothing has been sourced for that line. */
    lines: z.array(orderLine).min(1).max(40).optional(),
  })
  .strict();
export const cancelSupplyOrderSchema = z
  .object({ version: z.number().int().positive(), reason: text(300) })
  .strict();
export const supplyOrderListQuerySchema = z
  .object({
    status: z.enum(SUPPLY_STATUSES).optional(),
    customerId: idStr.optional(),
    destinationType: z.enum(SUPPLY_DESTINATIONS).optional(),
    from: dateStr.optional(),
    to: dateStr.optional(),
    page,
    pageSize,
  })
  .strict();

// ------------------------------------------------------------------------------------------------ sourcing

/**
 * One collection from a source for an order line. Either a source and what was collected, or a harvest allocation set aside for
 * supply (then the source is the farm and the quantity is the allocation's).
 */
export const addSourcingSchema = z
  .object({
    sourceId: idStr.optional(),
    harvestAllocationId: idStr.optional(),
    collectedAt: dateStr,
    qtyCollectedKg: kg.optional(),
    qtyWeighedKg: kgOrZero.optional(),
    grade: text(40).optional(),
    wasteAtPickupKg: kgOrZero.default('0'),
    photoFileIds: z.array(idStr).max(10).default([]),
    /** Admin and Operations Manager only: the price paid per kilogram, for an external source. */
    purchasePricePerKg: pricePerKg.optional(),
  })
  .strict()
  .superRefine((s, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (s.harvestAllocationId) {
      if (s.sourceId) issue('sourceId', 'A harvest from our own farm names no other source');
      if (s.qtyCollectedKg) issue('qtyCollectedKg', 'The quantity is what the farm set aside');
      if (s.purchasePricePerKg)
        issue('purchasePricePerKg', 'An own-farm harvest is costed at the farm’s production cost');
    } else {
      if (!s.sourceId) issue('sourceId', 'Choose the source');
      if (!s.qtyCollectedKg) issue('qtyCollectedKg', 'Enter how many kilograms were collected');
    }
  });

/** Admin and Operations Manager: the price per kilogram paid to a source. */
export const sourcingPriceSchema = z.object({ purchasePricePerKg: pricePerKg }).strict();
export const completeSourcingSchema = z.object({ version: z.number().int().positive() }).strict();

// ------------------------------------------------------------------------------------------------ holding, trips, waste, delivery, prices

const money = z.string().regex(/^\d{1,16}(\.\d{1,2})?$/, 'Use an amount such as 12500.00');
const unitCost = z.string().regex(/^\d{1,14}(\.\d{1,4})?$/, 'Use an amount such as 412.5000');

/** Produce kept overnight at the supply holding place, per order line, in kilograms. */
export const holdProduceSchema = z
  .object({
    lines: z
      .array(z.object({ lineId: idStr, kg }).strict())
      .min(1)
      .max(40),
  })
  .strict();

export const createTripSchema = z
  .object({
    tripDate: dateStr,
    vehicle: text(80).optional(),
    driverName: text(120).optional(),
    routeNote: text(300).optional(),
    distanceKm: kgOrZero.optional(),
    receiptFileIds: z.array(idStr).max(10).default([]),
    /** What the trip carries, per order and line; `fromHolding` takes it out of the holding place. */
    orders: z
      .array(
        z
          .object({
            supplyOrderId: idStr,
            lines: z
              .array(
                z.object({ lineId: idStr, kg, fromHolding: z.boolean().default(false) }).strict(),
              )
              .min(1)
              .max(40),
          })
          .strict(),
      )
      .min(1)
      .max(40),
  })
  .strict()
  .refine((t) => new Set(t.orders.map((o) => o.supplyOrderId)).size === t.orders.length, {
    message: 'Each order can be on a trip only once',
    path: ['orders'],
  });
export const updateTripSchema = z
  .object({
    vehicle: text(80).nullable().optional(),
    driverName: text(120).nullable().optional(),
    routeNote: text(300).nullable().optional(),
    distanceKm: kgOrZero.nullable().optional(),
    arrivedAt: z.string().datetime().nullable().optional(),
    receiptFileIds: z.array(idStr).max(10).optional(),
  })
  .strict();
/** Admin and Operations Manager: what the trip cost and how it is shared over the orders it carried. */
export const tripCostSchema = z
  .object({
    cost: money,
    allocationBasis: z.enum(['WEIGHT', 'EQUAL', 'MANUAL']),
    manual: z
      .array(z.object({ supplyOrderId: idStr, amount: money }).strict())
      .max(40)
      .optional(),
  })
  .strict()
  .refine((c) => c.allocationBasis !== 'MANUAL' || (c.manual && c.manual.length > 0), {
    message: 'Give the amount for each order',
    path: ['manual'],
  });
export const tripListQuerySchema = z
  .object({ from: dateStr.optional(), to: dateStr.optional(), page, pageSize })
  .strict();

export const SUPPLY_WASTE_STAGES = ['TRANSIT', 'HOLDING'] as const;
/** Waste lost on the road or in holding. Waste at pickup is recorded on the collection; rejected produce on the delivery. */
export const supplyWasteSchema = z
  .object({
    lineId: idStr,
    stage: z.enum(SUPPLY_WASTE_STAGES),
    qtyKg: kg,
    reason: text(300),
    photoFileIds: z.array(idStr).max(10).default([]),
  })
  .strict();

export const deliverySchema = z
  .object({
    deliveredAt: z.string().datetime().optional(),
    receivedByName: text(120),
    receivedByPhone: text(40).optional(),
    signatureFileId: idStr.optional(),
    photoFileIds: z.array(idStr).max(10).default([]),
    notes: text(500).optional(),
    lines: z
      .array(
        z
          .object({ lineId: idStr, qtyDeliveredKg: kgOrZero, qtyRejectedKg: kgOrZero.default('0') })
          .strict(),
      )
      .min(1)
      .max(40),
  })
  .strict();

/** Admin and Operations Manager: the price per kilogram the buyer pays, per line. */
export const orderPricesSchema = z
  .object({
    lines: z
      .array(
        z
          .object({
            lineId: idStr,
            pricePerKg: z.string().regex(/^\d{1,14}(\.\d{1,2})?$/, 'Use an amount such as 650.00'),
          })
          .strict(),
      )
      .min(1)
      .max(40),
  })
  .strict();
/** Admin and Operations Manager: the cost per kilogram an own store receives the produce at, until it is received. */
export const storeCostSchema = z
  .object({
    lines: z
      .array(z.object({ lineId: idStr, unitCost }).strict())
      .min(1)
      .max(40),
    reason: text(300),
  })
  .strict();

// ------------------------------------------------------------------------------------------------ paying the sources

/** Admin and Operations Manager: money paid to an outside source, shared over what was collected from them. */
export const sourcePaymentSchema = z
  .object({
    sourceId: idStr,
    paidAt: dateStr,
    amount: money.refine((v) => Number(v) > 0, 'Must be more than zero'),
    method: z.enum(['TRANSFER', 'CASH', 'CHEQUE', 'OTHER']),
    reference: text(120).optional(),
    /** Which collections it pays for, with an amount each. Left out, the oldest owing are paid first. */
    allocations: z
      .array(
        z
          .object({
            sourcingId: idStr,
            amount: money.refine((v) => Number(v) > 0, 'Must be more than zero'),
          })
          .strict(),
      )
      .max(100)
      .optional(),
  })
  .strict();
export const sourcePaymentListQuerySchema = z
  .object({
    sourceId: idStr.optional(),
    from: dateStr.optional(),
    to: dateStr.optional(),
    page,
    pageSize,
  })
  .strict();

/** Admin or Operations Manager: send the supply invoice to the buyer. A person presses it; nothing financial goes out by itself. */
export const sendSupplyInvoiceSchema = z
  .object({ email: z.string().trim().email().max(200).optional() })
  .strict();

export type CreateSupplySourceInput = z.infer<typeof createSupplySourceSchema>;
export type UpdateSupplySourceInput = z.infer<typeof updateSupplySourceSchema>;
export type CreateSupplyOrderInput = z.infer<typeof createSupplyOrderSchema>;
export type UpdateSupplyOrderInput = z.infer<typeof updateSupplyOrderSchema>;
export type AddSourcingInput = z.infer<typeof addSourcingSchema>;
export type CreateTripInput = z.infer<typeof createTripSchema>;
export type DeliveryInput = z.infer<typeof deliverySchema>;
