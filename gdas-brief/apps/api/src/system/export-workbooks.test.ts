import { describe, expect, it } from 'vitest';
import { EXPORT_AREA_TABLES, cellValue, isSecretColumn, words } from './export-workbooks';
import { CLEARED_ON_RESET, KEPT_ON_RESET } from './table-classes';

describe('the workbooks in "Download everything"', () => {
  it('keeps money exact: a number Excel would round stays as text', () => {
    expect(cellValue('1234567.89', 'numeric(18,2)')).toBe(1234567.89);
    expect(cellValue('4500.00', 'numeric(18,2)')).toBe(4500);
    expect(cellValue('0.00', 'numeric(18,2)')).toBe(0);
    expect(cellValue('100', 'integer')).toBe(100);
    expect(cellValue('12345678901234.5678', 'numeric(18,4)')).toBe('12345678901234.5678');
  });

  it('shows times in Lagos, dates as dates, and yes or no', () => {
    expect(cellValue('2027-01-01 23:30:00', 'timestamp(3) without time zone')).toEqual(
      new Date('2027-01-02T00:30:00Z'),
    );
    expect(cellValue('2027-01-02', 'date')).toEqual(new Date('2027-01-02T00:00:00Z'));
    expect(cellValue('true', 'boolean')).toBe('Yes');
    expect(cellValue(null, 'text')).toBeNull();
  });

  it('cuts a text Excel cannot hold, and takes the secret out of sign-in links', () => {
    expect(cellValue('x'.repeat(40_000), 'text')).toHaveLength(32_767);
    expect(cellValue('Open https://x.test/reset?token=abc123 today', 'text')).toBe(
      'Open https://x.test/reset?token=... today',
    );
  });

  it('knows a secret column by its name', () => {
    for (const c of [
      'passwordHash',
      'pinHash',
      'recoveryCodeHashes',
      'bankAccountNoEnc',
      'apiKeyEnc',
    ])
      expect(isSecretColumn(c), c).toBe(true);
    for (const c of ['name', 'bankName', 'pensionPin']) expect(isSecretColumn(c), c).toBe(false);
  });

  it('names real tables, each once, with sheet names Excel takes', () => {
    const real = new Set<string>([...Object.keys(KEPT_ON_RESET), ...CLEARED_ON_RESET]);
    expect(EXPORT_AREA_TABLES.filter((t) => !real.has(t))).toEqual([]);
    expect(new Set(EXPORT_AREA_TABLES).size).toBe(EXPORT_AREA_TABLES.length);
    const names = [...real].map((t) => words(t).slice(0, 27));
    expect(new Set(names).size).toBe(names.length);
  });
});
