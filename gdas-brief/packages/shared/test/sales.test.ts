import { describe, expect, it } from 'vitest';
import {
  cashVariance,
  computeCart,
  discountNeedsApproval,
  expectedCash,
  isBelowCost,
  splitPayments,
  withinCashTolerance,
} from '../src/calc/sales';

const money = (v: { toFixed(n: number): string }) => v.toFixed(2);

describe('cart pricing and discounts (docs/05 §8)', () => {
  it('prices lines as qty × unit price, rounded to 2 dp (produce by weight)', () => {
    const r = computeCart([{ qty: '2.345', unitPrice: '850' }]); // 2.345 kg at ₦850/kg = 1993.25
    expect(money(r.lines[0]!.gross)).toBe('1993.25');
    expect(money(r.subtotal)).toBe('1993.25');
    expect(money(r.discountTotal)).toBe('0.00');
    expect(money(r.total)).toBe('1993.25');
  });

  it('a line discount can be an amount or a percentage of that line', () => {
    const r = computeCart([
      { qty: '2', unitPrice: '1000', discount: { kind: 'AMOUNT', value: '150' } },
      { qty: '1', unitPrice: '500', discount: { kind: 'PCT', value: '10' } },
    ]);
    expect(r.lines.map((l) => money(l.discountAmount))).toEqual(['150.00', '50.00']);
    expect(r.lines.map((l) => money(l.net))).toEqual(['1850.00', '450.00']);
    expect(money(r.subtotal)).toBe('2500.00');
    expect(money(r.discountTotal)).toBe('200.00');
    expect(money(r.total)).toBe('2300.00');
  });

  it('a bill discount is shared over the lines by line total, with the remainder on the last line', () => {
    const r = computeCart(
      [
        { qty: '1', unitPrice: '100' },
        { qty: '1', unitPrice: '100' },
        { qty: '1', unitPrice: '100' },
      ],
      { kind: 'AMOUNT', value: '10' },
    );
    expect(r.lines.map((l) => money(l.discountAmount))).toEqual(['3.33', '3.33', '3.34']);
    expect(money(r.discountTotal)).toBe('10.00');
    expect(money(r.total)).toBe('290.00');
    // the document total is exactly the sum of its lines
    expect(r.lines.reduce((s, l) => s.plus(l.net), r.total.minus(r.total)).toFixed(2)).toBe(
      '290.00',
    );
  });

  it('a percentage bill discount applies to what is left after line discounts', () => {
    const r = computeCart(
      [
        { qty: '1', unitPrice: '1000', discount: { kind: 'AMOUNT', value: '200' } },
        { qty: '1', unitPrice: '1000' },
      ],
      { kind: 'PCT', value: '10' },
    ); // after line discounts: 800 + 1000 = 1800; 10% = 180
    expect(money(r.discountTotal)).toBe('380.00');
    expect(money(r.total)).toBe('1620.00');
    // 180 shared by 800:1000 → 80 and 100; line 1 also kept its own 200
    expect(r.lines.map((l) => money(l.discountAmount))).toEqual(['280.00', '100.00']);
  });

  it('refuses a discount larger than the line, a zero or negative qty, and an empty cart', () => {
    expect(() =>
      computeCart([{ qty: '1', unitPrice: '100', discount: { kind: 'AMOUNT', value: '100.01' } }]),
    ).toThrow(/more than/);
    expect(() => computeCart([{ qty: '0', unitPrice: '100' }])).toThrow();
    expect(() => computeCart([{ qty: '-1', unitPrice: '100' }])).toThrow();
    expect(() => computeCart([])).toThrow();
    expect(() =>
      computeCart([{ qty: '1', unitPrice: '100' }], { kind: 'AMOUNT', value: '100.01' }),
    ).toThrow(/more than/);
  });

  it('a 100% discount makes a zero total (the caller refuses zero-value sales)', () => {
    const r = computeCart([
      { qty: '1', unitPrice: '100', discount: { kind: 'PCT', value: '100' } },
    ]);
    expect(money(r.total)).toBe('0.00');
  });
});

describe('discount limit and selling below cost (docs/05 §8)', () => {
  it('the attendant limit is a share of the subtotal; exactly the limit is allowed, above needs approval', () => {
    expect(
      discountNeedsApproval({ discountTotal: '500', subtotal: '10000', limitPct: '0.05' }),
    ).toBe(false);
    expect(
      discountNeedsApproval({ discountTotal: '500.01', subtotal: '10000', limitPct: '0.05' }),
    ).toBe(true);
    expect(discountNeedsApproval({ discountTotal: '0', subtotal: '10000', limitPct: '0' })).toBe(
      false,
    );
    expect(discountNeedsApproval({ discountTotal: '0.01', subtotal: '10000', limitPct: '0' })).toBe(
      true,
    );
  });

  it('a line whose net total is below the cost of its quantity is below cost', () => {
    expect(isBelowCost({ lineNet: '1000', qtyBase: '10', avgCost: '100' })).toBe(false); // exactly cost
    expect(isBelowCost({ lineNet: '999.99', qtyBase: '10', avgCost: '100' })).toBe(true);
  });

  it('unknown cost (zero) is never flagged', () => {
    expect(isBelowCost({ lineNet: '1', qtyBase: '10', avgCost: '0' })).toBe(false);
  });
});

describe('splitting payments (docs/modules/sales-pos §4)', () => {
  it('cash alone: the amount applied is the total and the rest is change', () => {
    const r = splitPayments('4300', [{ method: 'CASH', amount: '5000' }]);
    expect(r.rows).toEqual([{ method: 'CASH', amount: '4300.00', reference: undefined }]);
    expect(money(r.change)).toBe('700.00');
    expect(money(r.paidNow)).toBe('4300.00');
    expect(money(r.creditAmount)).toBe('0.00');
  });

  it('split cash and transfer: transfer is exact, cash covers what is left', () => {
    const r = splitPayments('10000', [
      { method: 'TRANSFER', amount: '6000', reference: 'TRF-9' },
      { method: 'CASH', amount: '5000' },
    ]);
    expect(r.rows.map((x) => [x.method, x.amount])).toEqual([
      ['TRANSFER', '6000.00'],
      ['CASH', '4000.00'],
    ]);
    expect(money(r.change)).toBe('1000.00');
  });

  it('credit is part of the total but not paid now', () => {
    const r = splitPayments('10000', [
      { method: 'CASH', amount: '3000' },
      { method: 'CREDIT', amount: '7000' },
    ]);
    expect(money(r.creditAmount)).toBe('7000.00');
    expect(money(r.paidNow)).toBe('3000.00');
    expect(money(r.change)).toBe('0.00');
  });

  it('short payment is refused with how much is missing', () => {
    expect(() => splitPayments('1000', [{ method: 'CASH', amount: '999.99' }])).toThrow(/0\.01/);
    expect(() => splitPayments('1000', [])).toThrow();
  });

  it('only cash may be overpaid', () => {
    expect(() => splitPayments('1000', [{ method: 'CARD', amount: '1000.01' }])).toThrow(
      /more than/,
    );
    expect(() =>
      splitPayments('1000', [
        { method: 'TRANSFER', amount: '1000', reference: 'r' },
        { method: 'CASH', amount: '50' },
      ]),
    ).toThrow(/more than/);
    expect(() =>
      splitPayments('1000', [
        { method: 'CREDIT', amount: '1000' },
        { method: 'CASH', amount: '1' },
      ]),
    ).toThrow(/more than/);
  });

  it('a transfer needs a reference; amounts must be positive; a zero-total sale is refused', () => {
    expect(() => splitPayments('100', [{ method: 'TRANSFER', amount: '100' }])).toThrow(
      /reference/,
    );
    expect(() =>
      splitPayments('100', [{ method: 'TRANSFER', amount: '100', reference: '  ' }]),
    ).toThrow(/reference/);
    expect(() => splitPayments('100', [{ method: 'CASH', amount: '0' }])).toThrow();
    expect(() => splitPayments('0', [{ method: 'CASH', amount: '10' }])).toThrow(/zero/i);
  });

  it('exact money: 0.1 + 0.2 style amounts never drift', () => {
    const r = splitPayments('0.30', [
      { method: 'CARD', amount: '0.10' },
      { method: 'CASH', amount: '0.20' },
    ]);
    expect(r.rows.map((x) => x.amount)).toEqual(['0.10', '0.20']);
    expect(money(r.change)).toBe('0.00');
  });
});

describe('expected cash and variance (docs/05 §10)', () => {
  it('D1: float 10,000 + cash sales 150,000 + cash customer payments 20,000 − cash refunds 5,000 = 175,000', () => {
    const exp = expectedCash({
      openingFloat: '10000',
      cashSales: '150000',
      cashCustomerPayments: '20000',
      cashRefunds: '5000',
    });
    expect(money(exp)).toBe('175000.00');
    const v = cashVariance('174500', exp);
    expect(money(v)).toBe('-500.00');
    expect(withinCashTolerance(v, '500')).toBe(true); // exactly the tolerance
  });

  it('a variance beyond the tolerance, short or over, is outside it', () => {
    expect(withinCashTolerance('-500.01', '500')).toBe(false);
    expect(withinCashTolerance('500.01', '500')).toBe(false);
    expect(withinCashTolerance('0', '500')).toBe(true);
  });
});
