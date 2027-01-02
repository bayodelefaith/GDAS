import { describe, expect, it } from 'vitest';
import {
  parseBool,
  parseDate,
  parseDecimal,
  parseEnum,
  parseInteger,
  parseMoney,
  parsePhone,
  parseQty,
  parseString,
  parseUnitCost,
} from './parsers';

const val = <T>(c: { ok: boolean; value?: T; message?: string }) =>
  c.ok ? c.value : `ERR:${c.message}`;

describe('parseDecimal / money / qty', () => {
  it('accepts plain numbers and numeric cells', () => {
    expect(val(parseMoney('1250.50'))).toBe('1250.50');
    expect(val(parseMoney(1250))).toBe('1250');
    expect(val(parseQty('0.125'))).toBe('0.125');
    expect(val(parseUnitCost('18.0000'))).toBe('18.0000');
  });
  it('strips the naira sign and commas, with a warning', () => {
    const c = parseMoney('₦1,234,567.89');
    expect(c).toMatchObject({ ok: true, value: '1234567.89' });
    expect((c as { warning?: string }).warning).toMatch(/removed/);
  });
  it('rejects text, too many decimals and negatives', () => {
    expect(parseMoney('abc').ok).toBe(false);
    expect(parseMoney('10.123').ok).toBe(false);
    expect(parseQty('1.2345').ok).toBe(false);
    expect(parseMoney('-5').ok).toBe(false);
    expect(parseDecimal('0', { decimals: 2, allowZero: false }).ok).toBe(false);
  });
  it('handles blanks by the required flag, and never uses floating point on the way through', () => {
    expect(val(parseMoney(''))).toBeNull();
    expect(parseMoney('', { required: true }).ok).toBe(false);
    expect(val(parseMoney('0.10'))).toBe('0.10');
    expect(val(parseMoney('00012.5'))).toBe('12.5');
  });
});

describe('parseDate', () => {
  it.each([
    ['2026-12-31', '2026-12-31'],
    ['2026-1-5', '2026-01-05'],
    ['31/12/2026', '2026-12-31'],
    ['05/01/2026', '2026-01-05'], // day first
  ])('%s -> %s', (input, expected) => expect(val(parseDate(input))).toBe(expected));
  it('reads Excel date cells without shifting the day', () =>
    expect(val(parseDate(new Date('2026-03-01T00:00:00Z')))).toBe('2026-03-01'));
  it('rejects impossible and malformed dates', () => {
    for (const bad of ['2026-02-30', '31/02/2026', '12-31-2026', 'tomorrow', '1999-01-01'])
      expect(parseDate(bad).ok, bad).toBe(false);
  });
});

describe('parseEnum / parseBool / parseInteger / parseString / parsePhone', () => {
  it('matches enums case-insensitively and with spaces', () => {
    expect(val(parseEnum('vet drug', ['VET_DRUG', 'FEED'] as const))).toBe('VET_DRUG');
    expect(val(parseEnum(' feed ', ['VET_DRUG', 'FEED'] as const))).toBe('FEED');
    expect(parseEnum('cattle', ['VET_DRUG', 'FEED'] as const).ok).toBe(false);
    expect(parseEnum('', ['A'] as const, { required: true }).ok).toBe(false);
  });
  it('understands yes/no', () => {
    expect(val(parseBool('Yes'))).toBe(true);
    expect(val(parseBool('N'))).toBe(false);
    expect(val(parseBool(true))).toBe(true);
    expect(val(parseBool(''))).toBeNull();
    expect(parseBool('maybe').ok).toBe(false);
  });
  it('integers with bounds', () => {
    expect(val(parseInteger('14', { min: 0, max: 365 }))).toBe(14);
    expect(parseInteger('1.5').ok).toBe(false);
    expect(parseInteger('400', { max: 365 }).ok).toBe(false);
  });
  it('strings and hyperlink/formula cells', () => {
    expect(val(parseString('  hello '))).toBe('hello');
    expect(val(parseString({ text: 'linked' }))).toBe('linked');
    expect(val(parseString({ result: 42 }))).toBe('42');
    expect(parseString('x'.repeat(10), { max: 5 }).ok).toBe(false);
  });
  it('partly formatted cells give their words, and a formula error is reported as written', () => {
    const formatted = { richText: [{ text: 'Spray ' }, { font: { bold: true }, text: 'early' }] };
    expect(val(parseString(formatted))).toBe('Spray early');
    expect(val(parseString({ text: formatted, hyperlink: 'https://example.com' }))).toBe(
      'Spray early',
    );
    expect(val(parseQty({ richText: [{ text: '30' }] }))).toBe('30');
    expect(val(parseString({ error: '#N/A' }))).toBe('#N/A');
    expect(val(parseString({ formula: 'A1', result: { error: '#REF!' } }))).toBe('#REF!');
  });
  it('phones to E.164', () => {
    expect(val(parsePhone('0803 123 4567'))).toBe('+2348031234567');
    expect(parsePhone('123').ok).toBe(false);
  });
});
