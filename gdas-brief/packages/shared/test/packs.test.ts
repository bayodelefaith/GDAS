import { describe, expect, it } from 'vitest';
import { packBreakdown } from '../src/packs';

const packs = [
  { name: 'carton', unitsPerPack: '6000' },
  { name: 'bottle', unitsPerPack: '250' },
];

describe('packBreakdown', () => {
  it('shows largest packs first and the rest in base units', () => {
    expect(packBreakdown('6004', packs, 'ml')).toBe('1 carton + 4 ml');
    expect(packBreakdown('13750', packs, 'ml')).toBe('2 cartons + 7 bottles');
    expect(packBreakdown('13800', packs, 'ml')).toBe('2 cartons + 7 bottles + 50 ml');
  });
  it('handles exact packs, zero and only-base quantities', () => {
    expect(packBreakdown('12000', packs, 'ml')).toBe('2 cartons');
    expect(packBreakdown('0', packs, 'ml')).toBe('0 ml');
    expect(packBreakdown('100', packs, 'ml')).toBe('100 ml');
  });
  it('keeps decimals for produce and ignores packs of one base unit', () => {
    expect(packBreakdown('12.5', [{ name: 'each', unitsPerPack: '1' }], 'kg')).toBe('12.5 kg');
    expect(packBreakdown('27.250', [{ name: 'crate', unitsPerPack: '10' }], 'kg')).toBe(
      '2 crates + 7.25 kg',
    );
  });
  it('works with only one pack', () => {
    expect(packBreakdown('3', [{ name: 'bag', unitsPerPack: '25' }], 'kg')).toBe('3 kg');
    expect(packBreakdown('75', [{ name: 'bag', unitsPerPack: '25' }], 'kg')).toBe('3 bags');
  });
});
