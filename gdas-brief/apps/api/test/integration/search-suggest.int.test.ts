import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { mkProduct } from '../helpers/fixtures';
import { startTestApp, type TestApp } from '../helpers/harness';

/** "Did you mean …?" for a search that found nothing. */
describe('search suggestions', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  it('suggests the product or customer meant despite a typo, and nothing for a good match', async () => {
    await mkProduct(t, { name: 'Maize seed (25 kg bag)' });
    await mkProduct(t, { name: 'Glyphosate 1 L' });
    await t.prisma.customer.create({ data: { name: 'Chukwuemeka Obi', phone: '+2348030000999' } });
    const att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
    );
    const p = await att.get('/search/suggest/products?q=maze%20seed');
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body).toEqual({ suggestion: 'Maize seed (25 kg bag)' });
    expect((await att.get('/search/suggest/products?q=glyphosphate')).body.suggestion).toBe(
      'Glyphosate 1 L',
    );
    expect((await att.get('/search/suggest/products?q=tractor')).body.suggestion).toBeNull();
    expect((await att.get('/search/suggest/customers?q=chukwuemka')).body.suggestion).toBe(
      'Chukwuemeka Obi',
    );
    expect((await att.get('/search/suggest/products?q=m')).status).toBe(400);
  });

  it('only suggests names the person could already search for', async () => {
    const farm = await t.as(
      await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }),
    );
    const r = await farm.get('/search/suggest/customers?q=chukwuemka');
    expect([200, 403]).toContain(r.status);
    const canRead = (await farm.get('/customers?q=Chukwuemeka')).status === 200;
    expect(r.status === 200).toBe(canRead);
  });
});
