import { describe, expect, it } from 'vitest';
import { threeWayMatch, vendorInvoiceBalance, vendorInvoiceStatus } from '../src/calc/payables';

const rec = (productId: string, qtyPacks: string, agreedPricePerPack: string, packId = 'k') => ({
  productId,
  packId,
  qtyPacks,
  agreedPricePerPack,
});
const inv = (productId: string, qtyPacks: string, unitPrice: string, packId = 'k') => ({
  productId,
  packId,
  qtyPacks,
  unitPrice,
});
const TOL = '0.0200'; // purchasing.priceVariancePct: 2%

describe('three-way match: invoice lines against what arrived and the agreed price (docs/05 §13)', () => {
  it('matches when the quantities are what arrived and the prices are the agreed ones', () => {
    const r = threeWayMatch({
      goodsAmount: '300000',
      invoiced: [inv('a', '3', '100000')],
      received: [rec('a', '3', '100000')],
      tolerance: TOL,
    });
    expect(r).toMatchObject({ status: 'MATCHED', issues: [], expected: '300000.00' });
  });

  it('a price up to 2% above the agreed one still matches, in either direction', () => {
    expect(
      threeWayMatch({
        goodsAmount: '1020',
        invoiced: [inv('a', '1', '1020')],
        received: [rec('a', '1', '1000')],
        tolerance: TOL,
      }).status,
    ).toBe('MATCHED');
    expect(
      threeWayMatch({
        goodsAmount: '985',
        invoiced: [inv('a', '1', '985')],
        received: [rec('a', '1', '1000')],
        tolerance: TOL,
      }).status,
    ).toBe('MATCHED');
  });

  it('a price more than 2% off is a PRICE_VARIANCE, with the item and the percentage', () => {
    const r = threeWayMatch({
      goodsAmount: '1030',
      invoiced: [inv('a', '1', '1030')],
      received: [rec('a', '1', '1000')],
      tolerance: TOL,
    });
    expect(r.status).toBe('PRICE_VARIANCE');
    expect(r.issues).toEqual([
      {
        productId: 'a',
        packId: 'k',
        kind: 'PRICE',
        invoicedPrice: '1030',
        agreedPrice: '1000',
        pct: '3.00',
      },
    ]);
  });

  it('a price cut beyond tolerance also needs a look', () => {
    expect(
      threeWayMatch({
        goodsAmount: '900',
        invoiced: [inv('a', '1', '900')],
        received: [rec('a', '1', '1000')],
        tolerance: TOL,
      }).status,
    ).toBe('PRICE_VARIANCE');
  });

  it('billing for more than arrived is a QTY_VARIANCE', () => {
    const r = threeWayMatch({
      goodsAmount: '500',
      invoiced: [inv('a', '5', '100')],
      received: [rec('a', '4', '100')],
      tolerance: TOL,
    });
    expect(r.status).toBe('QTY_VARIANCE');
    expect(r.issues).toEqual([
      { productId: 'a', packId: 'k', kind: 'QTY', invoicedQty: '5', receivedQty: '4' },
    ]);
  });

  it('billing for less than arrived is also a QTY_VARIANCE: the quantities must agree', () => {
    expect(
      threeWayMatch({
        goodsAmount: '300',
        invoiced: [inv('a', '3', '100')],
        received: [rec('a', '4', '100')],
        tolerance: TOL,
      }).status,
    ).toBe('QTY_VARIANCE');
  });

  it('billing for something that was never received is a QTY_VARIANCE', () => {
    const r = threeWayMatch({
      goodsAmount: '200',
      invoiced: [inv('b', '2', '100')],
      received: [rec('a', '2', '100')],
      tolerance: TOL,
    });
    expect(r.status).toBe('QTY_VARIANCE');
    expect(r.issues[0]).toMatchObject({ productId: 'b', kind: 'NOT_RECEIVED' });
  });

  it('when both are wrong the quantity problem is the one reported, with both listed', () => {
    const r = threeWayMatch({
      goodsAmount: '1090',
      invoiced: [inv('a', '5', '110'), inv('b', '4', '135')],
      received: [rec('a', '4', '100'), rec('b', '4', '100')],
      tolerance: TOL,
    });
    expect(r.status).toBe('QTY_VARIANCE');
    expect(r.issues.map((i) => `${i.productId}:${i.kind}`).sort()).toEqual([
      'a:PRICE',
      'a:QTY',
      'b:PRICE',
    ]);
  });

  it('adds up what was received across several notes for the same item', () => {
    expect(
      threeWayMatch({
        goodsAmount: '500',
        invoiced: [inv('a', '5', '100')],
        received: [rec('a', '2', '100'), rec('a', '3', '100')],
        tolerance: TOL,
      }).status,
    ).toBe('MATCHED');
  });

  it('items received but not on this invoice are fine: they may be on another invoice', () => {
    expect(
      threeWayMatch({
        goodsAmount: '200',
        invoiced: [inv('a', '2', '100')],
        received: [rec('a', '2', '100'), rec('b', '9', '50')],
        tolerance: TOL,
      }).status,
    ).toBe('MATCHED');
  });

  it('a different pack of the same product is a different item', () => {
    expect(
      threeWayMatch({
        goodsAmount: '100',
        invoiced: [inv('a', '1', '100', 'box')],
        received: [rec('a', '1', '100', 'carton')],
        tolerance: TOL,
      }).status,
    ).toBe('QTY_VARIANCE');
  });

  it('nothing received to compare with is UNMATCHED', () => {
    expect(
      threeWayMatch({
        goodsAmount: '100',
        invoiced: [inv('a', '1', '100')],
        received: [],
        tolerance: TOL,
      }),
    ).toMatchObject({
      status: 'UNMATCHED',
      expected: null,
      issues: [],
    });
  });

  describe('with no invoice lines, only the total can be compared', () => {
    it('within tolerance of what arrived at the agreed prices matches', () => {
      const r = threeWayMatch({
        goodsAmount: '305000',
        received: [rec('a', '3', '100000'), rec('b', '1', '5000')],
        tolerance: TOL,
      });
      expect(r).toMatchObject({ status: 'MATCHED', expected: '305000.00' });
    });
    it('beyond tolerance is a PRICE_VARIANCE with the overall percentage', () => {
      const r = threeWayMatch({
        goodsAmount: '330000',
        received: [rec('a', '3', '100000')],
        tolerance: TOL,
      });
      expect(r).toMatchObject({
        status: 'PRICE_VARIANCE',
        expected: '300000.00',
        differencePct: '10.00',
      });
    });
  });
});

describe('vendor invoice balance and status', () => {
  it('the balance is what is left after payments, credits and write-offs', () => {
    expect(
      vendorInvoiceBalance({ amount: '100000', amountPaid: '40000', writtenOff: '10000' }),
    ).toBe('50000.00');
  });
  it('never below zero', () => {
    expect(vendorInvoiceBalance({ amount: '100', amountPaid: '100', writtenOff: '5' })).toBe(
      '0.00',
    );
  });

  const base = {
    amount: '100000',
    amountPaid: '0',
    writtenOff: '0',
    dueDate: '2026-12-10',
    today: '2026-12-01',
  };
  it('unpaid before it is due', () => {
    expect(vendorInvoiceStatus(base)).toBe('UNPAID');
  });
  it('part paid once some has been paid', () => {
    expect(vendorInvoiceStatus({ ...base, amountPaid: '1' })).toBe('PART_PAID');
  });
  it('paid when payments and write-offs cover it', () => {
    expect(vendorInvoiceStatus({ ...base, amountPaid: '90000', writtenOff: '10000' })).toBe('PAID');
  });
  it('overdue the day after its due date, whether or not part was paid', () => {
    expect(vendorInvoiceStatus({ ...base, today: '2026-12-10' })).toBe('UNPAID'); // due today is not late
    expect(vendorInvoiceStatus({ ...base, today: '2026-12-11' })).toBe('OVERDUE');
    expect(vendorInvoiceStatus({ ...base, today: '2026-12-11', amountPaid: '5000' })).toBe(
      'OVERDUE',
    );
  });
  it('a fully paid invoice is paid however late it was', () => {
    expect(vendorInvoiceStatus({ ...base, today: '2027-03-01', amountPaid: '100000' })).toBe(
      'PAID',
    );
  });
});
