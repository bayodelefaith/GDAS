import { describe, expect, it } from 'vitest';
import {
  allocate,
  dec,
  formatNaira,
  round2,
  round4,
  sumMoney,
  toMoneyString,
  toQtyString,
  toUnitCostString,
} from '../src';

describe('dec', () => {
  it('accepts strings, integers, bigint', () => {
    expect(dec('1250.50').toFixed(2)).toBe('1250.50');
    expect(dec(5).toFixed(0)).toBe('5');
    expect(dec(10n).toFixed(0)).toBe('10');
  });

  it('rejects fractional JS numbers (float contamination)', () => {
    expect(() => dec(0.1)).toThrow(TypeError);
  });

  it('rejects non-finite values', () => {
    expect(() => dec('Infinity')).toThrow();
    expect(() => dec(Number.NaN)).toThrow();
  });
});

describe('rounding (half-up)', () => {
  it('rounds money half-up to 2 dp', () => {
    expect(toMoneyString('2.345')).toBe('2.35');
    expect(toMoneyString('1.005')).toBe('1.01'); // would be 1.00 with binary floats
    expect(toMoneyString('-2.345')).toBe('-2.35');
  });

  it('formats unit cost to 4 dp and quantity to 3 dp', () => {
    expect(toUnitCostString('1.23455')).toBe('1.2346');
    expect(toQtyString('0.0005')).toBe('0.001');
  });

  it('has no floating point drift', () => {
    expect(dec('0.1').plus(dec('0.2')).toString()).toBe('0.3');
    expect(round4(dec('2').div(3)).toString()).toBe('0.6667');
  });
});

describe('sumMoney', () => {
  it('sums rounded lines', () => {
    expect(sumMoney(['0.005', '0.005', '0.005']).toFixed(2)).toBe('0.03');
  });
});

describe('allocate', () => {
  it('gives the last item the remainder so shares sum exactly', () => {
    const shares = allocate('100.00', [1, 1, 1]);
    expect(shares.map((s) => s.toFixed(2))).toEqual(['33.33', '33.33', '33.34']);
    expect(sumMoney(shares).toFixed(2)).toBe('100.00');
  });

  it('allocates proportionally to weights', () => {
    const shares = allocate('1000.00', ['30', '70']);
    expect(shares.map((s) => s.toFixed(2))).toEqual(['300.00', '700.00']);
  });

  it('always reconciles to the total', () => {
    const shares = allocate('12345.67', ['3.3', '7.1', '2.9', '11.4']);
    expect(sumMoney(shares).toFixed(2)).toBe(round2('12345.67').toFixed(2));
  });

  it('returns an empty list for no weights and rejects zero weights', () => {
    expect(allocate('10.00', [])).toEqual([]);
    expect(() => allocate('10.00', [0, 0])).toThrow(RangeError);
  });
});

describe('formatNaira', () => {
  it('formats with symbol, grouping and 2 dp', () => {
    expect(formatNaira('1234567.89')).toBe('₦1,234,567.89');
    expect(formatNaira('0')).toBe('₦0.00');
    expect(formatNaira('999')).toBe('₦999.00');
    expect(formatNaira('1000')).toBe('₦1,000.00');
  });

  it('formats negatives and does not show -₦0.00', () => {
    expect(formatNaira('-1234.5')).toBe('-₦1,234.50');
    expect(formatNaira('-0.001')).toBe('₦0.00');
  });
});
