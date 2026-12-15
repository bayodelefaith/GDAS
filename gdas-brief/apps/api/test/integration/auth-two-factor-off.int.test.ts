import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { startTestApp, type TestApp } from '../helpers/harness';

/** D38: with TWO_FACTOR=off (the default), nobody is asked for a two-step code at sign-in. */
describe('sign-in with two-step verification switched off', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startTestApp({ env: { TWO_FACTOR: 'off' } });
  });
  afterAll(async () => {
    await t?.close();
  });

  it('an Admin signs in with the password alone and can use Admin pages', async () => {
    const admin = await t.createUser({ role: Role.ADMIN });
    const { res, client } = await t.loginAs(admin.email);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ requires2fa: false, requires2faEnrolment: false });
    const me = await client.get('/auth/me');
    expect(me.body).toMatchObject({ pending: [], requiresTwoFactor: false, twoFactorOn: false });
    expect((await client.get('/users')).status).toBe(200);
  });

  it('an Operations Manager who set up an authenticator earlier is not asked for a code', async () => {
    const ops = await t.createUser({ role: Role.OPS_MANAGER });
    await t.prisma.user.update({ where: { id: ops.id }, data: { totpEnabled: true } });
    const { res, client } = await t.loginAs(ops.email);
    expect(res.body).toMatchObject({ requires2fa: false, requires2faEnrolment: false });
    expect((await client.get('/auth/me')).body.pending).toEqual([]);
  });
});
