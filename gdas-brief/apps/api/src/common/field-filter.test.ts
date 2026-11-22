import { FieldClass, Role } from '@gdas/shared';
import { describe, expect, it } from 'vitest';
import { Prisma } from '../generated/prisma/client';
import { FIELD_NAME_CLASSES, filterFields } from './field-filter';

const stockLine = {
  productId: 'p1',
  qtyOnHand: new Prisma.Decimal('12.500'),
  avgCost: new Prisma.Decimal('1100.0000'),
  sellingPrice: new Prisma.Decimal('1500.00'),
  nested: [{ unitCost: '10.0000', note: 'ok' }],
  passwordHash: 'x',
  totpSecretEnc: 'y',
  recoveryCodeHashes: ['z'],
};

describe('filterFields', () => {
  it('ADMIN and OPS see cost and selling price', () => {
    for (const role of [Role.ADMIN, Role.OPS_MANAGER]) {
      const out = filterFields(stockLine, role) as Record<string, unknown>;
      expect(out.avgCost).toBe('1100');
      expect(out.sellingPrice).toBe('1500');
      expect((out.nested as { unitCost: string }[])[0]!.unitCost).toBe('10.0000');
    }
  });

  it('attendants see selling price but never cost (also when nested)', () => {
    const out = filterFields(stockLine, Role.STORE_ATTENDANT) as Record<string, unknown>;
    expect(out.sellingPrice).toBe('1500');
    expect(out).not.toHaveProperty('avgCost');
    expect((out.nested as object[])[0]).toEqual({ note: 'ok' });
  });

  it('supply officers and farm managers receive no money field at all', () => {
    for (const role of [Role.SUPPLY_OFFICER, Role.FARM_MANAGER]) {
      const out = filterFields(stockLine, role) as Record<string, unknown>;
      expect(out).not.toHaveProperty('avgCost');
      expect(out).not.toHaveProperty('sellingPrice');
      expect(out.qtyOnHand).toBe('12.5');
    }
  });

  it('never exposes hashes or encrypted secrets, to anyone', () => {
    for (const role of Object.values(Role)) {
      const out = filterFields(stockLine, role) as Record<string, unknown>;
      expect(out).not.toHaveProperty('passwordHash');
      expect(out).not.toHaveProperty('totpSecretEnc');
      expect(out).not.toHaveProperty('recoveryCodeHashes');
    }
  });

  it('serialises decimals as strings and keeps dates', () => {
    const at = new Date('2026-11-20T10:00:00Z');
    const out = filterFields({ qty: new Prisma.Decimal('0.1'), at }, Role.ADMIN) as {
      qty: string;
      at: Date;
    };
    expect(out.qty).toBe('0.1');
    expect(out.at).toBe(at);
  });

  it('a per-route map adds to the global table', () => {
    const out = filterFields({ weird: 5 }, Role.FARM_MANAGER, { weird: FieldClass.COST });
    expect(out).toEqual({});
  });

  it('handles null, primitives and empty arrays', () => {
    expect(filterFields(null, Role.ADMIN)).toBeNull();
    expect(filterFields('x', Role.ADMIN)).toBe('x');
    expect(filterFields([], Role.ADMIN)).toEqual([]);
  });
});

describe('field name table', () => {
  it('pins the money field names so removals are deliberate', () => {
    expect(Object.keys(FIELD_NAME_CLASSES).sort()).toMatchSnapshot();
  });
});
