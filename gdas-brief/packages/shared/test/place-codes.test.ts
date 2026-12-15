import { describe, expect, it } from 'vitest';
import { locationCodeFor, setupPlaceSchema, unitCodeFor } from '../src/admin-schemas';

describe('codes for a new store or farm', () => {
  it.each([
    ['Ikeja store', 'LOC-IKE', 'IKEJA_STORE'],
    ['Oyo farm', 'LOC-OYO', 'OYO_FARM'],
    ["St. Mary's store", 'LOC-ST', 'ST_MARY_S_STORE'],
    ['  oda  annex ', 'LOC-ODA', 'ODA_ANNEX'],
  ])('%s → %s and %s', (name, loc, unit) => {
    expect(locationCodeFor(name)).toBe(loc);
    expect(unitCodeFor(name)).toBe(unit);
  });

  it('keeps farm-only and store-only answers apart', () => {
    expect(setupPlaceSchema.safeParse({ kind: 'STORE', name: 'Ikeja', sizeHa: '2' }).success).toBe(
      false,
    );
    expect(
      setupPlaceSchema.safeParse({ kind: 'FARM', name: 'Oyo', copyReorderFromLocationId: 'x' })
        .success,
    ).toBe(false);
    expect(setupPlaceSchema.parse({ kind: 'FARM', name: 'Oyo', sizeHa: '12.5' })).toMatchObject({
      staffUserIds: [],
    });
    expect(setupPlaceSchema.safeParse({ kind: 'STORE', name: 'X', code: 'IKJ' }).success).toBe(
      false,
    );
    expect(setupPlaceSchema.parse({ kind: 'STORE', name: 'Ikeja', code: 'loc-ikj' }).code).toBe(
      'LOC-IKJ',
    );
  });
});
