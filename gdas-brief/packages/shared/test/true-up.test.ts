import { describe, expect, it } from 'vitest';
import { cycleTrueUp } from '../src/calc/farms';

/**
 * D32 (docs/13 #9): at cycle close, everything shared out earlier is re-valued at the cycle's final cost per kg. The
 * difference is posted between the farm and the unit that received it.
 *
 * Worked example: a tomato cycle.
 *  - Week 1: ₦100,000 spent, 500 kg harvested → ₦200.0000/kg. 400 kg to Cathedral at ₦200 (₦80,000).
 *  - Week 3: ₦20,000 more spent, 300 kg harvested → ₦120,000 / 800 kg = ₦150.0000/kg. 300 kg to supply at ₦150 (₦45,000).
 *  - Before close: a late ₦40,000 bill. Final: ₦160,000 / 800 kg = ₦200.0000/kg.
 *  - True-up: Cathedral 400 kg × (200 − 200) = ₦0; supply 300 kg × (200 − 150) = ₦15,000.
 */
describe('true-up at cycle close (D32)', () => {
  it('re-values earlier share-outs at the final cost per kg and gives the difference per share-out', () => {
    const r = cycleTrueUp('160000', '800', [
      { allocationId: 'a1', qty: '400', valuedAt: '200.0000' },
      { allocationId: 'a2', qty: '300', valuedAt: '150.0000' },
    ]);
    expect(r.finalUnitCost).toBe('200.0000');
    expect(r.lines).toEqual([
      { allocationId: 'a2', qty: '300', valuedAt: '150.0000', amount: '15000.00' },
    ]);
    expect(r.total).toBe('15000.00');
  });

  it('can go down: a cycle that turned out cheaper gives cost back to the receiver', () => {
    const r = cycleTrueUp('90000', '600', [
      { allocationId: 'a1', qty: '200', valuedAt: '200.0000' },
    ]);
    expect(r.finalUnitCost).toBe('150.0000');
    expect(r.lines[0]!.amount).toBe('-10000.00');
  });

  it('values a share-out made before any cost was known (pending) from zero', () => {
    const r = cycleTrueUp('5000', '100', [{ allocationId: 'a1', qty: '40', valuedAt: null }]);
    expect(r.lines).toEqual([
      { allocationId: 'a1', qty: '40', valuedAt: '0.0000', amount: '2000.00' },
    ]);
  });

  it('works to the kobo on each line', () => {
    const r = cycleTrueUp('100000', '3', [
      { allocationId: 'a1', qty: '1', valuedAt: '33333.0000' },
    ]);
    expect(r.finalUnitCost).toBe('33333.3333');
    // 1 × 33,333.3333 = 33,333.33 at final, less 33,333.00 = 0.33
    expect(r.lines[0]!.amount).toBe('0.33');
  });

  it('has nothing to true up when nothing was harvested', () => {
    expect(cycleTrueUp('5000', '0', [])).toEqual({ finalUnitCost: null, lines: [], total: '0.00' });
  });
});
