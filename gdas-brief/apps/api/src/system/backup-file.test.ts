import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { openBackup, readBackupText, sealBackup, writeBackupText } from './backup-file';

const key = `base64:${randomBytes(32).toString('base64')}`;

describe('restore point file', () => {
  const text = writeBackupText({ createdAt: '2026-12-04T10:00:00.000Z', schemaVersion: 'abc' }, [
    {
      table: 'units',
      columns: ['id', 'name'],
      rows: ['["u1","Oda store"]', String.raw`["u2","Line\nbreak"]`],
    },
    { table: 'empty_table', columns: ['id'], rows: [] },
    // A money value is kept as the text Postgres wrote, never parsed to a float.
    {
      table: 'stock_movements',
      columns: ['id', 'unitCost'],
      rows: ['["m1","12345678901234.5678"]'],
    },
  ]);

  it('reads back exactly what was written', () => {
    const back = readBackupText(text);
    expect(back.facts.schemaVersion).toBe('abc');
    expect(back.sections[0]!.columns).toEqual(['id', 'name']);
    expect(back.sections.map((s) => [s.table, s.rows.length])).toEqual([
      ['units', 2],
      ['empty_table', 0],
      ['stock_movements', 1],
    ]);
    expect(back.sections[2]!.rows[0]).toContain('12345678901234.5678');
  });

  it('is encrypted and only opens with the same key', () => {
    const sealed = sealBackup(text, key);
    expect(sealed.toString('latin1')).not.toContain('Oda store');
    expect(openBackup(sealed, key)).toBe(text);
    expect(() => openBackup(sealed, `base64:${randomBytes(32).toString('base64')}`)).toThrow(
      /different encryption key/,
    );
  });

  it('refuses anything that is not a restore point, or is damaged', () => {
    expect(() => openBackup(Buffer.from('hello'), key)).toThrow(/not a GDAS restore point/);
    const sealed = sealBackup(text, key);
    sealed.writeUInt8(sealed.readUInt8(sealed.length - 1) ^ 1, sealed.length - 1);
    expect(() => openBackup(sealed, key)).toThrow(/damaged/);
    const short = ['GDAS-BACKUP 1', '{"schemaVersion":"x"}', '@units 3 ["id"]', '["1"]', ''];
    expect(() => readBackupText(short.join('\n'))).toThrow(/damaged at units/);
  });
});
