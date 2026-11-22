import { describe, expect, it } from 'vitest';
import {
  agingBucket,
  allocatePayment,
  checkCredit,
  creditAvailable,
  daysPastDue,
  deriveInvoiceStatus,
  invoiceDueDate,
  shouldAutoPause,
} from '../src/calc/credit';
import { sumMoney } from '../src/money';

describe('credit available and checks (docs/05 §9)', () => {
  it('C1: limit 200,000, outstanding 150,000 gives 50,000 available; a 60,000 credit portion is blocked', () => {
    expect(creditAvailable('200000', '150000').toFixed(2)).toBe('50000.00');
    const r = checkCredit({
      creditStatus: 'APPROVED',
      creditLimit: '200000',
      outstanding: '150000',
      creditPortion: '60000',
    });
    expect(r).toMatchObject({ ok: false, reason: 'OVER_LIMIT' });
    if (!r.ok) {
      expect(r.available.toFixed(2)).toBe('50000.00');
      expect(r.amountOver.toFixed(2)).toBe('10000.00');
    }
  });

  it('a credit portion exactly equal to the available amount is allowed', () => {
    expect(
      checkCredit({
        creditStatus: 'APPROVED',
        creditLimit: '200000',
        outstanding: '150000',
        creditPortion: '50000.00',
      }),
    ).toEqual({ ok: true });
  });

  it('cash-only and paused customers cannot use credit at all, whatever the limit', () => {
    for (const creditStatus of ['CASH_ONLY', 'PAUSED'] as const) {
      const r = checkCredit({
        creditStatus,
        creditLimit: '1000000',
        outstanding: '0',
        creditPortion: '1',
      });
      expect(r).toMatchObject({
        ok: false,
        reason: creditStatus === 'PAUSED' ? 'PAUSED' : 'NOT_APPROVED',
      });
    }
  });

  it('a zero credit portion never needs credit', () => {
    expect(
      checkCredit({
        creditStatus: 'CASH_ONLY',
        creditLimit: '0',
        outstanding: '0',
        creditPortion: '0',
      }),
    ).toEqual({ ok: true });
  });

  it('an over-extended customer (outstanding above the limit) has negative available and is blocked', () => {
    expect(creditAvailable('100000', '120000').toFixed(2)).toBe('-20000.00');
    const r = checkCredit({
      creditStatus: 'APPROVED',
      creditLimit: '100000',
      outstanding: '120000',
      creditPortion: '1',
    });
    expect(r.ok).toBe(false);
  });
});

describe('payment allocation (docs/05 §9)', () => {
  const inv = [
    { id: 'b', dueDate: '2026-10-15', balance: '50000' },
    { id: 'a', dueDate: '2026-10-01', balance: '40000' },
  ];

  it('C2: 70,000 over invoices due 1 Oct (40,000) and 15 Oct (50,000) gives 40,000 then 30,000', () => {
    const r = allocatePayment('70000', inv);
    expect(r.allocations.map((x) => [x.invoiceId, x.amount.toFixed(2)])).toEqual([
      ['a', '40000.00'],
      ['b', '30000.00'],
    ]);
    expect(r.unallocated.toFixed(2)).toBe('0.00');
  });

  it('what is left over stays unallocated, as customer credit', () => {
    const r = allocatePayment('100000', inv);
    expect(sumMoney(r.allocations.map((x) => x.amount)).toFixed(2)).toBe('90000.00');
    expect(r.unallocated.toFixed(2)).toBe('10000.00');
  });

  it('same due date: the one issued first (earlier id order given) is paid first, deterministically', () => {
    const r = allocatePayment('10', [
      { id: 'x', dueDate: '2026-10-01', balance: '8' },
      { id: 'y', dueDate: '2026-10-01', balance: '8' },
    ]);
    expect(r.allocations.map((x) => [x.invoiceId, x.amount.toFixed(2)])).toEqual([
      ['x', '8.00'],
      ['y', '2.00'],
    ]);
  });

  it('invoices with nothing owing are skipped', () => {
    const r = allocatePayment('5', [
      { id: 'paid', dueDate: '2026-01-01', balance: '0' },
      { id: 'open', dueDate: '2026-02-01', balance: '9' },
    ]);
    expect(r.allocations.map((x) => x.invoiceId)).toEqual(['open']);
  });

  it('explicit allocations are honoured and the rest is unallocated (not auto-spread)', () => {
    const r = allocatePayment('70000', inv, [{ invoiceId: 'b', amount: '20000' }]);
    expect(r.allocations.map((x) => [x.invoiceId, x.amount.toFixed(2)])).toEqual([
      ['b', '20000.00'],
    ]);
    expect(r.unallocated.toFixed(2)).toBe('50000.00');
  });

  it('refuses explicit allocations above the invoice balance, above the payment, or to unknown invoices', () => {
    expect(() => allocatePayment('70000', inv, [{ invoiceId: 'a', amount: '40000.01' }])).toThrow(
      /balance/,
    );
    expect(() => allocatePayment('10', inv, [{ invoiceId: 'a', amount: '10.01' }])).toThrow(
      /payment/,
    );
    expect(() => allocatePayment('10', inv, [{ invoiceId: 'zzz', amount: '1' }])).toThrow(
      /unknown|not/i,
    );
    expect(() =>
      allocatePayment('100', inv, [
        { invoiceId: 'a', amount: '1' },
        { invoiceId: 'a', amount: '1' },
      ]),
    ).toThrow(/twice|duplicate/i);
  });

  it('refuses a zero or negative payment', () => {
    expect(() => allocatePayment('0', inv)).toThrow();
    expect(() => allocatePayment('-5', inv)).toThrow();
  });

  it('cents are exact: 0.10 + 0.20 style amounts never drift', () => {
    const r = allocatePayment('0.30', [
      { id: 'p', dueDate: '2026-01-01', balance: '0.10' },
      { id: 'q', dueDate: '2026-01-02', balance: '0.20' },
    ]);
    expect(r.allocations.map((x) => x.amount.toFixed(2))).toEqual(['0.10', '0.20']);
    expect(r.unallocated.toFixed(2)).toBe('0.00');
  });
});

describe('due dates, days past due and aging buckets (docs/05 §9)', () => {
  it('due date is the issue date plus the credit terms (default 30 days)', () => {
    expect(invoiceDueDate('2026-11-21', 30)).toBe('2026-12-21');
    expect(invoiceDueDate('2026-12-15', 30)).toBe('2027-01-14');
  });

  it('days past due is negative before the due date and zero on it', () => {
    expect(daysPastDue('2026-11-21', '2026-11-20')).toBe(-1);
    expect(daysPastDue('2026-11-21', '2026-11-21')).toBe(0);
    expect(daysPastDue('2026-11-21', '2026-12-21')).toBe(30);
  });

  it('buckets: current, 1–30, 31–60, 61–90, 90+', () => {
    const due = '2026-01-01';
    const at = (n: number) => agingBucket(due, invoiceDueDate(due, n));
    expect(at(-5)).toBe('CURRENT');
    expect(at(0)).toBe('CURRENT'); // due today is not yet overdue
    expect(at(1)).toBe('D1_30');
    expect(at(30)).toBe('D1_30');
    expect(at(31)).toBe('D31_60');
    expect(at(60)).toBe('D31_60');
    expect(at(61)).toBe('D61_90');
    expect(at(90)).toBe('D61_90');
    expect(at(91)).toBe('D90_PLUS');
  });
});

describe('invoice status after payments and time', () => {
  const base = { amount: '1000', dueDate: '2026-11-30', today: '2026-11-21' };

  it('unpaid and not due is ISSUED; part paid is PART_PAID; fully paid is PAID', () => {
    expect(deriveInvoiceStatus({ ...base, amountPaid: '0' })).toBe('ISSUED');
    expect(deriveInvoiceStatus({ ...base, amountPaid: '400' })).toBe('PART_PAID');
    expect(deriveInvoiceStatus({ ...base, amountPaid: '1000' })).toBe('PAID');
  });

  it('past the due date with a balance is OVERDUE; paid in full is never overdue', () => {
    expect(deriveInvoiceStatus({ ...base, today: '2026-12-01', amountPaid: '400' })).toBe(
      'OVERDUE',
    );
    expect(deriveInvoiceStatus({ ...base, today: '2026-12-01', amountPaid: '1000' })).toBe('PAID');
  });

  it('due today is not yet overdue', () => {
    expect(deriveInvoiceStatus({ ...base, today: '2026-11-30', amountPaid: '0' })).toBe('ISSUED');
  });
});

describe('auto-pause (docs/05 §9)', () => {
  const today = '2026-11-21';
  it('pauses when any open invoice is overdue by more than the limit', () => {
    expect(shouldAutoPause([{ dueDate: '2026-10-21', balance: '10' }], today, 30)).toBe(true); // 31 days
  });
  it('exactly the limit is not yet "more than"', () => {
    expect(shouldAutoPause([{ dueDate: '2026-10-22', balance: '10' }], today, 30)).toBe(false); // 30 days
  });
  it('ignores invoices with nothing owing', () => {
    expect(shouldAutoPause([{ dueDate: '2026-01-01', balance: '0' }], today, 30)).toBe(false);
  });
  it('a disabled setting (null) never pauses', () => {
    expect(shouldAutoPause([{ dueDate: '2020-01-01', balance: '10' }], today, null)).toBe(false);
  });
});
