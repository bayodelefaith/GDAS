import { describe, expect, it } from 'vitest';
import {
  allocateReturnToBatches,
  refundNeedsApproval,
  returnLineAmount,
  splitRefund,
} from '../src/calc/returns';

const m = (v: { toFixed(n: number): string }) => v.toFixed(2);

describe('refund amount per returned line (docs/modules/sales-pos §6)', () => {
  it('is the returned share of what the customer actually paid for the line, after discounts', () => {
    // 3 sold for 2,850 after a 5% discount: one unit back refunds 950, not the 1,000 list price
    const one = returnLineAmount({
      lineTotal: '2850',
      qtySold: '3',
      qtyAlreadyReturned: '0',
      qtyReturning: '1',
      amountAlreadyRefunded: '0',
    });
    expect(m(one)).toBe('950.00');
  });

  it('the last unit takes the remainder so the refunds add up to exactly what was paid', () => {
    const args = { lineTotal: '100', qtySold: '3' };
    const a = returnLineAmount({
      ...args,
      qtyAlreadyReturned: '0',
      qtyReturning: '1',
      amountAlreadyRefunded: '0',
    });
    const b = returnLineAmount({
      ...args,
      qtyAlreadyReturned: '1',
      qtyReturning: '1',
      amountAlreadyRefunded: a,
    });
    const c = returnLineAmount({
      ...args,
      qtyAlreadyReturned: '2',
      qtyReturning: '1',
      amountAlreadyRefunded: a.plus(b),
    });
    expect([m(a), m(b), m(c)]).toEqual(['33.33', '33.33', '33.34']);
    expect(m(a.plus(b).plus(c))).toBe('100.00');
  });

  it('returning everything at once refunds the whole line', () => {
    expect(
      m(
        returnLineAmount({
          lineTotal: '4300',
          qtySold: '4',
          qtyAlreadyReturned: '0',
          qtyReturning: '4',
          amountAlreadyRefunded: '0',
        }),
      ),
    ).toBe('4300.00');
  });

  it('works for produce sold by weight', () => {
    // 2.345 kg for 1,993.25; 1.000 kg back
    expect(
      m(
        returnLineAmount({
          lineTotal: '1993.25',
          qtySold: '2.345',
          qtyAlreadyReturned: '0',
          qtyReturning: '1',
          amountAlreadyRefunded: '0',
        }),
      ),
    ).toBe('850.00');
  });

  it('refuses more than was sold less what already came back, and zero or negative quantities', () => {
    const base = { lineTotal: '100', qtySold: '3', amountAlreadyRefunded: '0' };
    expect(() => returnLineAmount({ ...base, qtyAlreadyReturned: '2', qtyReturning: '2' })).toThrow(
      /at most 1/,
    );
    expect(() => returnLineAmount({ ...base, qtyAlreadyReturned: '3', qtyReturning: '1' })).toThrow(
      /already been returned/,
    );
    expect(() =>
      returnLineAmount({ ...base, qtyAlreadyReturned: '0', qtyReturning: '0' }),
    ).toThrow();
    expect(() =>
      returnLineAmount({ ...base, qtyAlreadyReturned: '0', qtyReturning: '-1' }),
    ).toThrow();
  });
});

describe('where the refund goes (cash back vs credit note)', () => {
  it('a fully paid sale refunds in the chosen method', () => {
    const r = splitRefund({
      refundAmount: '4300',
      method: 'CASH',
      paidNow: '4300',
      alreadyRefundedMoney: '0',
    });
    expect([m(r.money), m(r.creditNote)]).toEqual(['4300.00', '0.00']);
  });

  it('a credit sale: only what was paid comes back as money, the rest comes off what is owed', () => {
    // total 10,000: 3,000 paid, 7,000 on credit. Everything returned.
    const first = splitRefund({
      refundAmount: '10000',
      method: 'CASH',
      paidNow: '3000',
      alreadyRefundedMoney: '0',
    });
    expect([m(first.money), m(first.creditNote)]).toEqual(['3000.00', '7000.00']);
  });

  it('money already paid back is not paid back twice', () => {
    const second = splitRefund({
      refundAmount: '2000',
      method: 'TRANSFER',
      paidNow: '3000',
      alreadyRefundedMoney: '3000',
    });
    expect([m(second.money), m(second.creditNote)]).toEqual(['0.00', '2000.00']);
  });

  it('a credit note refunds nothing in cash, whatever was paid', () => {
    const r = splitRefund({
      refundAmount: '4300',
      method: 'CREDIT_NOTE',
      paidNow: '4300',
      alreadyRefundedMoney: '0',
    });
    expect([m(r.money), m(r.creditNote)]).toEqual(['0.00', '4300.00']);
  });

  it('money plus credit note always equals the refund', () => {
    for (const [refund, paid, done] of [
      ['1', '0', '0'],
      ['500', '499.99', '0'],
      ['500', '1000', '600'],
    ] as const) {
      const r = splitRefund({
        refundAmount: refund,
        method: 'CARD',
        paidNow: paid,
        alreadyRefundedMoney: done,
      });
      expect(m(r.money.plus(r.creditNote))).toBe(Number(refund).toFixed(2));
    }
  });
});

describe('refund approval (docs/05 §8; setting sales.refundApprovalThreshold, default ₦20,000)', () => {
  it('exactly the threshold needs no approval, above it does, and a manager never does', () => {
    expect(
      refundNeedsApproval({ refundAmount: '20000', threshold: '20000', isManager: false }),
    ).toBe(false);
    expect(
      refundNeedsApproval({ refundAmount: '20000.01', threshold: '20000', isManager: false }),
    ).toBe(true);
    expect(
      refundNeedsApproval({ refundAmount: '5000000', threshold: '20000', isManager: true }),
    ).toBe(false);
  });
});

describe('putting returned goods back in the batches they came from', () => {
  const links = [
    { batchId: 'A', qtyBase: '4' },
    { batchId: 'B', qtyBase: '1' },
  ];

  it('fills the batches in the order they were sold', () => {
    expect(
      allocateReturnToBatches(links, new Map(), '4').map((x) => [x.batchId, x.qtyBase.toFixed(3)]),
    ).toEqual([['A', '4.000']]);
    expect(
      allocateReturnToBatches(links, new Map(), '5').map((x) => [x.batchId, x.qtyBase.toFixed(3)]),
    ).toEqual([
      ['A', '4.000'],
      ['B', '1.000'],
    ]);
  });

  it('skips what an earlier return already put back', () => {
    const done = new Map([['A', '1']]);
    expect(
      allocateReturnToBatches(links, done, '3').map((x) => [x.batchId, x.qtyBase.toFixed(3)]),
    ).toEqual([['A', '3.000']]);
    expect(
      allocateReturnToBatches(links, done, '4').map((x) => [x.batchId, x.qtyBase.toFixed(3)]),
    ).toEqual([
      ['A', '3.000'],
      ['B', '1.000'],
    ]);
  });

  it('refuses to return more than was sold from the batches', () => {
    expect(() => allocateReturnToBatches(links, new Map([['A', '4']]), '2')).toThrow(/more than/);
  });

  it('no batch links (not batch-tracked) means one unassigned allocation', () => {
    expect(
      allocateReturnToBatches([], new Map(), '2').map((x) => [x.batchId, x.qtyBase.toFixed(3)]),
    ).toEqual([[null, '2.000']]);
  });
});
