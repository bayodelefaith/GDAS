import { describe, expect, it } from 'vitest';
import { createEmployeeSchema, payComponentFor } from '../src/payroll-schemas';

describe('the pay entered with a new employee', () => {
  it('is the basic salary for monthly staff, and pension is worked out on it', () => {
    expect(payComponentFor('MONTHLY', 'FIXED')).toEqual({
      type: 'BASIC',
      name: 'Basic salary',
      isPensionable: true,
    });
  });

  it('is the weekly amount for weekly staff on a fixed wage', () => {
    expect(payComponentFor('WEEKLY', 'FIXED').type).toBe('BASIC');
  });

  it('is the day or hour rate for weekly staff paid by attendance', () => {
    expect(payComponentFor('WEEKLY', 'DAILY')).toMatchObject({ type: 'DAILY_RATE' });
    expect(payComponentFor('WEEKLY', 'HOURLY')).toMatchObject({ type: 'HOURLY_RATE' });
  });

  it('is optional, and must be an amount when given', () => {
    const base = {
      staffCode: 'S1',
      fullName: 'Ada',
      designation: 'Cashier',
      unitId: 'u1',
      startDate: '2026-12-01',
      payFrequency: 'MONTHLY',
    };
    expect(createEmployeeSchema.safeParse(base).success).toBe(true);
    expect(createEmployeeSchema.safeParse({ ...base, pay: '85000.00' }).success).toBe(true);
    expect(createEmployeeSchema.safeParse({ ...base, pay: '85,000' }).success).toBe(false);
  });
});
