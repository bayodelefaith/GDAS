import { describe, expect, it } from 'vitest';
import {
  costAdjustedAverage,
  isOverReceipt,
  lineTotal,
  poTotals,
  priceVariance,
  remainingPacks,
  splitFlagged,
  suggestOrder,
  unitCostPerBase,
} from '../src/calc/purchasing';

describe('suggested order quantity (docs/05 §6, example R1)', () => {
  const r1 = {
    soldInLookback: '112',
    lookbackDays: 56,
    leadTimeDays: 7,
    coverDays: 14,
    qtyOnHand: '10',
    qtyOnOpenPos: '0',
    unitsPerPack: '12',
  };

  it('R1: 112 sold in 56 days is 2 a day; target 42; need 32; a carton of 12 means 3 cartons (36)', () => {
    expect(suggestOrder(r1)).toEqual({
      avgDailySales: '2',
      target: '42',
      need: '32',
      packs: '3',
      qtyBase: '36',
    });
  });

  it('what is already on order counts against the need', () => {
    // 42 − 10 on hand − 12 on order = 20, which is 2 cartons
    expect(suggestOrder({ ...r1, qtyOnOpenPos: '12' })).toMatchObject({ need: '20', packs: '2' });
  });

  it('suggests nothing when stock plus open orders already cover the target', () => {
    expect(suggestOrder({ ...r1, qtyOnHand: '30', qtyOnOpenPos: '12' })).toBeNull();
  });

  it('a fixed reorder quantity is the floor when it is larger than the need', () => {
    expect(suggestOrder({ ...r1, reorderQtyBase: '60' })).toMatchObject({
      packs: '5',
      qtyBase: '60',
    });
  });

  it('a product that has not sold still gets its fixed reorder quantity', () => {
    expect(
      suggestOrder({ ...r1, soldInLookback: '0', qtyOnHand: '2', reorderQtyBase: '24' }),
    ).toMatchObject({ need: '-2', packs: '2', qtyBase: '24' });
  });

  it('a product that has not sold and has no fixed quantity gets no suggestion', () => {
    expect(suggestOrder({ ...r1, soldInLookback: '0' })).toBeNull();
  });

  it('respects the vendor minimum order, in packs', () => {
    expect(suggestOrder({ ...r1, minOrderPacks: '5' })).toMatchObject({
      packs: '5',
      qtyBase: '60',
    });
  });

  it('rounds up, never down: a need of 1 base unit still orders a whole pack', () => {
    expect(suggestOrder({ ...r1, qtyOnHand: '41' })).toMatchObject({
      need: '1',
      packs: '1',
      qtyBase: '12',
    });
  });

  it('handles a fractional daily average without floating point', () => {
    // 10 sold in 56 days = 0.178571… a day; target = ×21 = 3.75; on hand 0 → need 3.75 → 1 pack of 12
    expect(suggestOrder({ ...r1, soldInLookback: '10', qtyOnHand: '0' })).toMatchObject({
      avgDailySales: '0.178571',
      target: '3.75',
      packs: '1',
    });
  });

  it('produce sold by weight orders in whole packs of its own size', () => {
    expect(
      suggestOrder({ ...r1, unitsPerPack: '25', soldInLookback: '280', qtyOnHand: '12.5' }),
    ).toMatchObject({ target: '105', need: '92.5', packs: '4', qtyBase: '100' });
  });
});

describe('PO totals', () => {
  it('a line is packs × price per pack, to the kobo', () => {
    expect(lineTotal('3', '108000')).toBe('324000.00');
    expect(lineTotal('2.5', '1000.50')).toBe('2501.25');
  });

  it('the PO total is the sum of its line totals, and lines without a price count for nothing', () => {
    expect(
      poTotals([
        { qtyPacks: '2', unitPrice: '1000.10' },
        { qtyPacks: '1', unitPrice: '0.05' },
        { qtyPacks: '9', unitPrice: null },
      ]),
    ).toEqual({ subtotal: '2000.25', total: '2000.25', priced: false });
  });

  it('says it is fully priced only when every line has a price', () => {
    expect(
      poTotals([
        { qtyPacks: '1', unitPrice: '10' },
        { qtyPacks: '1', unitPrice: '5' },
      ]).priced,
    ).toBe(true);
  });
});

describe('split purchase orders (docs/05 §13, example P1)', () => {
  it('P1: A is ₦150,000, B is ₦80,000 to the same vendor the same day; together ₦230,000 flags B', () => {
    expect(splitFlagged({ thisTotal: '80000', otherTotals: ['150000'], threshold: '200000' })).toBe(
      true,
    );
  });
  it('not flagged when the combined total stays within the threshold', () => {
    expect(splitFlagged({ thisTotal: '40000', otherTotals: ['150000'], threshold: '200000' })).toBe(
      false,
    );
  });
  it('not flagged when this PO is itself above the threshold (Admin already decides it)', () => {
    expect(splitFlagged({ thisTotal: '250000', otherTotals: ['10000'], threshold: '200000' })).toBe(
      false,
    );
  });
  it('exactly the threshold is not above it', () => {
    expect(splitFlagged({ thisTotal: '50000', otherTotals: ['150000'], threshold: '200000' })).toBe(
      false,
    );
  });
  it('several small orders add up', () => {
    expect(
      splitFlagged({ thisTotal: '60000', otherTotals: ['70000', '75000'], threshold: '200000' }),
    ).toBe(true);
  });
});

describe('cost of received goods (docs/05 §4)', () => {
  it('W4: a carton of 24 × 250 ml at ₦108,000 costs ₦18.0000 per ml', () => {
    expect(unitCostPerBase('108000', '6000')).toBe('18.0000');
  });
  it('rounds to four decimals, half up', () => {
    expect(unitCostPerBase('1000', '3')).toBe('333.3333');
    expect(unitCostPerBase('1500', '8')).toBe('187.5000');
  });
  it('refuses a pack with no size', () => {
    expect(() => unitCostPerBase('1000', '0')).toThrow(RangeError);
  });
});

describe('cost confirmation changes the average only for stock still on hand', () => {
  it('adds the value difference over what is on hand: 30 @ 1,100 plus ₦3,000 is 1,200', () => {
    expect(costAdjustedAverage({ qtyOnHand: '30', avgCost: '1100', amount: '3000' })).toEqual({
      avgAfter: '1200.0000',
    });
  });
  it('a negative adjustment lowers the average', () => {
    expect(costAdjustedAverage({ qtyOnHand: '30', avgCost: '1100', amount: '-3000' })).toEqual({
      avgAfter: '1000.0000',
    });
  });
  it('nothing on hand means nothing to adjust (the difference is a variance, not stock value)', () => {
    expect(costAdjustedAverage({ qtyOnHand: '0', avgCost: '1100', amount: '3000' })).toBeNull();
  });
  it('the average never goes below zero', () => {
    expect(costAdjustedAverage({ qtyOnHand: '10', avgCost: '100', amount: '-5000' })).toEqual({
      avgAfter: '0.0000',
    });
  });
});

describe('receiving against a PO', () => {
  it('what is still to come, in packs, after earlier receipts', () => {
    // ordered 5 cartons of 12; 24 base received so far → 3 cartons left
    expect(remainingPacks({ qtyPacks: '5', unitsPerPack: '12', receivedBase: '24' })).toBe('3');
  });
  it('never negative after an over-receipt', () => {
    expect(remainingPacks({ qtyPacks: '5', unitsPerPack: '12', receivedBase: '72' })).toBe('0');
  });
  it('flags receiving more than is left', () => {
    expect(isOverReceipt({ receivingPacks: '4', remainingPacks: '3' })).toBe(true);
    expect(isOverReceipt({ receivingPacks: '3', remainingPacks: '3' })).toBe(false);
  });
});

describe('price variance against the agreed price (docs/05 §13: tolerance is a setting, 0.0200 = 2%)', () => {
  it('reports the difference as a percentage of the agreed price', () => {
    expect(priceVariance({ agreed: '1000', actual: '1050', tolerance: '0.0200' })).toEqual({
      pct: '5.00',
      beyond: true,
    });
  });
  it('within tolerance is not beyond, in either direction', () => {
    expect(priceVariance({ agreed: '1000', actual: '1020', tolerance: '0.0200' })).toEqual({
      pct: '2.00',
      beyond: false,
    });
    expect(priceVariance({ agreed: '1000', actual: '985', tolerance: '0.0200' })).toEqual({
      pct: '-1.50',
      beyond: false,
    });
  });
  it('a price cut beyond tolerance is beyond too (it still needs a look)', () => {
    expect(priceVariance({ agreed: '1000', actual: '900', tolerance: '0.0200' })).toEqual({
      pct: '-10.00',
      beyond: true,
    });
  });
  it('an agreed price of zero cannot be compared', () => {
    expect(priceVariance({ agreed: '0', actual: '10', tolerance: '0.0200' })).toBeNull();
  });
});
