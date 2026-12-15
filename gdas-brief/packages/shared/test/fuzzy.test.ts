import { describe, expect, it } from 'vitest';
import { closestMatch, typoDistance } from '../src/fuzzy';

const products = [
  'Maize seed (25 kg bag)',
  'NPK fertiliser 15-15-15',
  'Tomatoes',
  'Glyphosate 1 L',
  'Layer mash 25 kg',
];

describe('typo distance', () => {
  it('counts a missing, extra, wrong or swapped letter as one typo', () => {
    expect(typoDistance('maize', 'maze')).toBe(1);
    expect(typoDistance('maize', 'maizze')).toBe(1);
    expect(typoDistance('maize', 'maise')).toBe(1);
    expect(typoDistance('maize', 'miaze')).toBe(1);
    expect(typoDistance('tomatoes', 'tomatoes')).toBe(0);
  });
});

describe('did you mean', () => {
  it('suggests the product meant despite a typo', () => {
    expect(closestMatch('maze seed', products)).toBe('Maize seed (25 kg bag)');
    expect(closestMatch('tomatos', products)).toBe('Tomatoes');
    expect(closestMatch('glyphosphate', products)).toBe('Glyphosate 1 L');
    expect(closestMatch('fertilizer', products)).toBe('NPK fertiliser 15-15-15');
  });

  it('understands the start of a long word', () => {
    expect(closestMatch('fertl', products)).toBe('NPK fertiliser 15-15-15');
  });

  it('suggests nothing when nothing is close, or when the search already matches', () => {
    expect(closestMatch('tractor', products)).toBeNull();
    expect(closestMatch('xy', products)).toBeNull();
    expect(closestMatch('Tomatoes', products)).toBeNull();
    expect(closestMatch('', products)).toBeNull();
  });

  it('prefers the closest, then the shortest name', () => {
    expect(closestMatch('mash', ['Layer mash 25 kg', 'Mask'])).toBeNull(); // "mash" matches exactly
    expect(closestMatch('mashh', ['Layer mash 25 kg', 'Grower mash 50 kg bag'])).toBe(
      'Layer mash 25 kg',
    );
  });
});
