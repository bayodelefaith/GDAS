import { describe, expect, it } from 'vitest';
import { type GlancePart, glanceSentences } from './glance';

const text = (parts: GlancePart[]) =>
  parts.map((p) => (typeof p === 'string' ? p : p.strong)).join('');
const days = (before: number, recent: number) => [
  ...Array<string>(7).fill(String(before)),
  ...Array<string>(7).fill(String(recent)),
];

describe('glanceSentences', () => {
  it('compares the last 7 days with the 7 before and names the store that grew most', () => {
    const out = glanceSentences({
      series: [
        { name: 'Cathedral store', values: days(1000, 1100) },
        { name: 'Oda store', values: days(500, 650) },
      ],
    }).map(text);
    // 7×1100 + 7×650 = 12,250 against 7×1000 + 7×500 = 10,500: 17% more.
    expect(out[0]).toBe(
      'The stores took ₦12,250.00 in the last 7 days, 17% more than the 7 days before.',
    );
    expect(out[1]).toBe('Oda store grew most: 30% more than the week before.');
  });

  it('names the biggest store by share when none grew', () => {
    const out = glanceSentences({
      series: [
        { name: 'Cathedral store', values: days(1000, 750) },
        { name: 'Oda store', values: days(500, 250) },
      ],
    }).map(text);
    expect(out[0]).toContain('33% less than the 7 days before');
    expect(out[1]).toBe('Cathedral store took the most: 75% of the money in.');
  });

  it('gives only the total when there was nothing the week before', () => {
    const out = glanceSentences({ series: [{ name: 'Oda store', values: days(0, 100) }] }).map(
      text,
    );
    expect(out).toEqual(['Money in over the last 7 days: ₦700.00.']);
  });

  it('says plainly when nothing was sold this week', () => {
    const out = glanceSentences({ series: [{ name: 'Oda store', values: days(100, 0) }] }).map(
      text,
    );
    expect(out).toEqual([
      'Nothing was sold in the last 7 days, against ₦700.00 in the 7 days before.',
    ]);
  });

  it('says nothing when there were no sales or no trend', () => {
    expect(glanceSentences({ series: [{ name: 'Oda store', values: days(0, 0) }] })).toEqual([]);
    expect(glanceSentences({})).toEqual([]);
  });
});
