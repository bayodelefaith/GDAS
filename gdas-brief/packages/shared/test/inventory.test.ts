import { describe, expect, it } from 'vitest';
import {
  allocateFefo,
  applyInbound,
  applyOutbound,
  InsufficientStockError,
} from '../src/calc/inventory';

describe('WAC (docs/05 §4)', () => {
  it('W1: receive 20 @ 1150 on 10 @ 1000 gives avg 1100; selling 5 costs 5500', () => {
    const r = applyInbound({ qtyOnHand: '10', avgCost: '1000' }, '20', '1150');
    expect(r.qtyOnHand.toFixed(3)).toBe('30.000');
    expect(r.avgCost.toFixed(4)).toBe('1100.0000');
    const s = applyOutbound({ qtyOnHand: r.qtyOnHand, avgCost: r.avgCost }, '5');
    expect(s.totalCost.toFixed(2)).toBe('5500.00');
    expect(s.qtyOnHand.toFixed(3)).toBe('25.000');
    expect(s.avgCost.toFixed(4)).toBe('1100.0000');
  });

  it('W2: receiving into zero stock takes the inbound cost', () => {
    const r = applyInbound({ qtyOnHand: '0', avgCost: '1100' }, '12', '1250');
    expect(r.avgCost.toFixed(4)).toBe('1250.0000');
  });

  it('W2b: receiving into negative stock takes the inbound cost', () => {
    const r = applyInbound({ qtyOnHand: '-2', avgCost: '1100' }, '12', '1250');
    expect(r.avgCost.toFixed(4)).toBe('1250.0000');
    expect(r.qtyOnHand.toFixed(3)).toBe('10.000');
  });

  it('W3: rounds to 4 dp half-up', () => {
    const r = applyInbound({ qtyOnHand: '3', avgCost: '333.3333' }, '1', '500');
    expect(r.avgCost.toFixed(4)).toBe('375.0000');
  });

  it('W4: pack cost per base unit', () => {
    // 108,000 / (24 × 250 ml) = 18.0000 per ml; shown via inbound into empty stock
    const r = applyInbound({ qtyOnHand: '0', avgCost: '0' }, '6000', '18.0000');
    expect(r.avgCost.toFixed(4)).toBe('18.0000');
  });

  it('refuses outbound beyond stock unless negative stock is allowed', () => {
    expect(() => applyOutbound({ qtyOnHand: '2', avgCost: '10' }, '3')).toThrow(
      InsufficientStockError,
    );
    const r = applyOutbound({ qtyOnHand: '2', avgCost: '10' }, '3', { allowNegative: true });
    expect(r.qtyOnHand.toFixed(3)).toBe('-1.000');
  });

  it('rejects non-positive quantities', () => {
    expect(() => applyInbound({ qtyOnHand: '1', avgCost: '1' }, '0', '1')).toThrow(RangeError);
    expect(() => applyOutbound({ qtyOnHand: '1', avgCost: '1' }, '-1')).toThrow(RangeError);
  });
});

describe('FEFO (docs/05 §5)', () => {
  const day = (s: string) => new Date(`${s}T00:00:00Z`);
  const A = {
    batchId: 'A',
    batchNo: 'A',
    qty: '5',
    expiryDate: day('2027-01-31'),
    receivedAt: day('2026-01-01'),
    isBlocked: false,
  };
  const B = {
    batchId: 'B',
    batchNo: 'B',
    qty: '3',
    expiryDate: day('2026-12-31'),
    receivedAt: day('2026-01-02'),
    isBlocked: false,
  };
  const C = {
    batchId: 'C',
    batchNo: 'C',
    qty: '10',
    expiryDate: null,
    receivedAt: day('2026-01-03'),
    isBlocked: false,
  };

  it('F1: need 6 takes B 3 then A 3', () => {
    const out = allocateFefo([A, B, C], '6', day('2026-11-20'));
    expect(out.map((o) => [o.batchId, o.qty.toFixed(3)])).toEqual([
      ['B', '3.000'],
      ['A', '3.000'],
    ]);
  });

  it('puts no-expiry batches last', () => {
    const out = allocateFefo([C, A, B], '9', day('2026-11-20'));
    expect(out.map((o) => o.batchId)).toEqual(['B', 'A', 'C']);
    expect(out[2]!.qty.toFixed(3)).toBe('1.000');
  });

  it('skips blocked and expired batches', () => {
    const blocked = { ...B, isBlocked: true };
    const expired = { ...A, expiryDate: day('2026-11-19') };
    const out = allocateFefo([blocked, expired, C], '4', day('2026-11-20'));
    expect(out.map((o) => o.batchId)).toEqual(['C']);
  });

  it('a batch expiring today is still sellable', () => {
    const today = { ...A, expiryDate: day('2026-11-20') };
    expect(allocateFefo([today], '1', day('2026-11-20'))[0]!.batchId).toBe('A');
  });

  it('breaks expiry ties by receivedAt then batchNo', () => {
    const x = { ...A, batchId: 'X', batchNo: 'X', receivedAt: day('2026-02-01') };
    const y = { ...A, batchId: 'Y', batchNo: 'Y', receivedAt: day('2026-01-01') };
    const z = { ...A, batchId: 'Z', batchNo: 'A0', receivedAt: day('2026-01-01') };
    const out = allocateFefo([x, y, z], '15', day('2026-11-20'));
    expect(out.map((o) => o.batchId)).toEqual(['Z', 'Y', 'X']);
  });

  it('throws INSUFFICIENT_STOCK when usable batches cannot cover the quantity', () => {
    expect(() => allocateFefo([A, B], '9', day('2026-11-20'))).toThrow(InsufficientStockError);
  });
});
