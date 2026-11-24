import { describe, expect, it } from 'vitest';
import {
  addSourcingSchema,
  canMoveSupplyOrder,
  createSupplyOrderSchema,
  createTripSchema,
  deliverySchema,
  sourcePaymentSchema,
  tripCostSchema,
} from '../src';

describe('supply order status', () => {
  it('moves forward one step at a time, and is cancelled only before it goes out', () => {
    expect(canMoveSupplyOrder('ORDERED', 'SOURCED')).toBe(true);
    expect(canMoveSupplyOrder('SOURCED', 'ORDERED')).toBe(true);
    expect(canMoveSupplyOrder('SOURCED', 'DISPATCHED')).toBe(true);
    expect(canMoveSupplyOrder('ORDERED', 'DISPATCHED')).toBe(false);
    expect(canMoveSupplyOrder('DISPATCHED', 'CANCELLED')).toBe(false);
    expect(canMoveSupplyOrder('DELIVERED', 'INVOICED')).toBe(true);
    expect(canMoveSupplyOrder('PAID', 'INVOICED')).toBe(false);
    expect(canMoveSupplyOrder('CANCELLED', 'ORDERED')).toBe(false);
  });
});

describe('supply requests', () => {
  const lines = [{ productId: 'p', qtyRequestedKg: '10' }];
  it('an order names a buyer or a store, not both, and each produce once', () => {
    const ok = (o: object) => createSupplyOrderSchema.safeParse({ lines, ...o }).success;
    expect(ok({ destinationType: 'EXTERNAL_BUYER', customerId: 'c' })).toBe(true);
    expect(ok({ destinationType: 'EXTERNAL_BUYER' })).toBe(false);
    expect(
      ok({ destinationType: 'EXTERNAL_BUYER', customerId: 'c', destinationLocationId: 'l' }),
    ).toBe(false);
    expect(ok({ destinationType: 'OWN_STORE', destinationLocationId: 'l' })).toBe(true);
    expect(ok({ destinationType: 'OWN_STORE', destinationLocationId: 'l', customerId: 'c' })).toBe(
      false,
    );
    expect(
      createSupplyOrderSchema.safeParse({
        destinationType: 'OWN_STORE',
        destinationLocationId: 'l',
        lines: [...lines, ...lines],
      }).success,
    ).toBe(false);
  });
  it('a collection is a source and kilograms, or a farm’s allocation and nothing else', () => {
    const base = { collectedAt: '2026-11-20' };
    const ok = (o: object) => addSourcingSchema.safeParse({ ...base, ...o }).success;
    expect(ok({ sourceId: 's', qtyCollectedKg: '60' })).toBe(true);
    expect(ok({ sourceId: 's' })).toBe(false);
    expect(ok({ harvestAllocationId: 'h' })).toBe(true);
    expect(ok({ harvestAllocationId: 'h', sourceId: 's' })).toBe(false);
    expect(ok({ harvestAllocationId: 'h', qtyCollectedKg: '5' })).toBe(false);
    expect(ok({ harvestAllocationId: 'h', purchasePricePerKg: '5' })).toBe(false);
    expect(ok({ sourceId: 's', qtyCollectedKg: '60.1234' })).toBe(false);
  });
  it('a trip carries each order once; its cost shared by hand needs the amounts', () => {
    const order = { supplyOrderId: 'o', lines: [{ lineId: 'l', kg: '5' }] };
    expect(createTripSchema.safeParse({ tripDate: '2026-11-20', orders: [order] }).success).toBe(
      true,
    );
    expect(
      createTripSchema.safeParse({ tripDate: '2026-11-20', orders: [order, order] }).success,
    ).toBe(false);
    expect(tripCostSchema.safeParse({ cost: '6000.00', allocationBasis: 'WEIGHT' }).success).toBe(
      true,
    );
    expect(tripCostSchema.safeParse({ cost: '6000.00', allocationBasis: 'MANUAL' }).success).toBe(
      false,
    );
    expect(tripCostSchema.safeParse({ cost: '6000.005', allocationBasis: 'WEIGHT' }).success).toBe(
      false,
    );
  });
  it('a delivery says who received it and how much of each line', () => {
    const line = { lineId: 'l', qtyDeliveredKg: '98', qtyRejectedKg: '3' };
    expect(deliverySchema.safeParse({ receivedByName: 'Chef', lines: [line] }).success).toBe(true);
    expect(deliverySchema.safeParse({ lines: [line] }).success).toBe(false);
    expect(deliverySchema.safeParse({ receivedByName: 'Chef', lines: [] }).success).toBe(false);
  });
  it('a payment to a source is in naira and kobo and above zero', () => {
    const base = { sourceId: 's', paidAt: '2026-11-20', method: 'TRANSFER' };
    expect(sourcePaymentSchema.safeParse({ ...base, amount: '4000.00' }).success).toBe(true);
    expect(sourcePaymentSchema.safeParse({ ...base, amount: '0' }).success).toBe(false);
    expect(sourcePaymentSchema.safeParse({ ...base, amount: '10.123' }).success).toBe(false);
    expect(sourcePaymentSchema.safeParse({ ...base, amount: '10', method: 'BARTER' }).success).toBe(
      false,
    );
  });
});
