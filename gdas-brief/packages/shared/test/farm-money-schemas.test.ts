import { describe, expect, it } from 'vitest';
import {
  allocateHarvestSchema,
  confirmExpenseSchema,
  createFarmSaleSchema,
  createHarvestSchema,
  farmSaleTotals,
  submitExpenseSchema,
} from '../src';

describe('farm sale totals', () => {
  it('works out the total to the kobo and what is left after the agent and transport', () => {
    expect(farmSaleTotals('12.5', '400', '500', '300')).toEqual({
      total: '5000.00',
      net: '4200.00',
    });
    expect(farmSaleTotals('3', '33.335')).toEqual({ total: '100.01', net: '100.01' });
    expect(farmSaleTotals('0.333', '100')).toEqual({ total: '33.30', net: '33.30' });
  });
  it('refuses a sale of nothing or a negative price', () => {
    expect(() => farmSaleTotals('0', '10')).toThrow();
    expect(() => farmSaleTotals('1', '-1')).toThrow();
    expect(() => farmSaleTotals('1', '10', '-5')).toThrow();
  });
});

describe('expense requests', () => {
  const base = { date: '2026-11-20', categoryId: 'c', description: 'Fuel' };
  it('a report needs a date, a category and what it was for', () => {
    expect(submitExpenseSchema.safeParse(base).success).toBe(true);
    expect(submitExpenseSchema.safeParse({ ...base, description: '' }).success).toBe(false);
    expect(submitExpenseSchema.safeParse({ ...base, date: '20/11/2026' }).success).toBe(false);
  });
  it('an amount is in naira and kobo and above zero', () => {
    expect(submitExpenseSchema.safeParse({ ...base, amount: '1500.50' }).success).toBe(true);
    expect(submitExpenseSchema.safeParse({ ...base, amount: '1500.505' }).success).toBe(false);
    expect(submitExpenseSchema.safeParse({ ...base, amount: '0' }).success).toBe(false);
    expect(confirmExpenseSchema.safeParse({ version: 1, amount: '-5' }).success).toBe(false);
    expect(confirmExpenseSchema.safeParse({ version: 1, amount: '900' }).success).toBe(true);
  });
});

describe('harvest requests', () => {
  it('a harvest has something harvested or wasted', () => {
    const h = { date: '2026-11-20', marketableQty: '0', wasteQty: '0' };
    expect(createHarvestSchema.safeParse(h).success).toBe(false);
    expect(createHarvestSchema.safeParse({ ...h, wasteQty: '2' }).success).toBe(true);
    expect(createHarvestSchema.safeParse({ ...h, marketableQty: '40' }).success).toBe(true);
  });
  it('an allocation names what its destination needs and nothing it does not', () => {
    const a = (o: object) => allocateHarvestSchema.safeParse({ qty: '5', ...o }).success;
    expect(a({ destination: 'STORE', locationId: 'l', productId: 'p' })).toBe(true);
    expect(a({ destination: 'STORE', locationId: 'l' })).toBe(false);
    expect(a({ destination: 'DIRECT_SALE', buyerName: 'Mama' })).toBe(true);
    expect(a({ destination: 'DIRECT_SALE' })).toBe(false);
    expect(a({ destination: 'WASTE' })).toBe(true);
    expect(a({ destination: 'WASTE', buyerName: 'x' })).toBe(false);
    expect(a({ destination: 'SUPPLY', locationId: 'l' })).toBe(false);
  });
  it('a farm sale has a buyer and no price', () => {
    const s = { farmId: 'f', date: '2026-11-20', qtySold: '3' };
    expect(createFarmSaleSchema.safeParse({ ...s, buyerName: 'x' }).success).toBe(true);
    expect(createFarmSaleSchema.safeParse(s).success).toBe(false);
    expect(createFarmSaleSchema.safeParse({ ...s, buyerName: 'x', unitPrice: '5' }).success).toBe(
      false,
    );
  });
});
