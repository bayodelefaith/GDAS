import { describe, expect, it } from 'vitest';
import { createWaterPumpingSchema, poPayment, waterPumpedLitres } from '../src';

describe('water pumped (D40)', () => {
  it('is the rate for the time the pump ran', () => {
    expect(waterPumpedLitres('2000', 'L_PER_HOUR', 90).toFixed(3)).toBe('3000.000');
    expect(waterPumpedLitres('50', 'L_PER_MIN', 45).toFixed(3)).toBe('2250.000');
    expect(waterPumpedLitres('12.5', 'M3_PER_HOUR', 20).toFixed(3)).toBe('4166.667');
  });
  it('takes 1 minute to 24 hours at a rate above zero', () => {
    const ok = {
      farmId: 'f',
      date: '2026-12-01',
      minutes: 60,
      rate: '1500',
      rateUnit: 'L_PER_HOUR',
    };
    expect(createWaterPumpingSchema.safeParse(ok).success).toBe(true);
    expect(createWaterPumpingSchema.safeParse({ ...ok, minutes: 0 }).success).toBe(false);
    expect(createWaterPumpingSchema.safeParse({ ...ok, minutes: 1441 }).success).toBe(false);
    expect(createWaterPumpingSchema.safeParse({ ...ok, rate: '0' }).success).toBe(false);
  });
});

describe('is the order paid (D41)', () => {
  const bill = (amount: string, amountPaid = '0', cancelled = false) => ({
    amount,
    amountPaid,
    writtenOffAmount: '0',
    cancelled,
  });
  it('is not billed until a bill is entered', () => {
    expect(poPayment('100000', [])).toMatchObject({
      status: 'NOT_BILLED',
      outstanding: '0.00',
      notBilled: '100000.00',
    });
    expect(poPayment('100000', [bill('100000', '0', true)]).status).toBe('NOT_BILLED');
  });
  it('is unpaid, part paid, then paid', () => {
    expect(poPayment('100000', [bill('100000')])).toMatchObject({
      status: 'UNPAID',
      outstanding: '100000.00',
    });
    expect(poPayment('100000', [bill('100000', '40000')])).toMatchObject({
      status: 'PART_PAID',
      paid: '40000.00',
      outstanding: '60000.00',
    });
    expect(poPayment('100000', [bill('100000', '100000')])).toMatchObject({
      status: 'PAID',
      outstanding: '0.00',
    });
  });
  it('a paid bill for only part of the order is part paid', () => {
    expect(poPayment('100000', [bill('30000', '30000')])).toMatchObject({
      status: 'PART_PAID',
      notBilled: '70000.00',
    });
  });
});
