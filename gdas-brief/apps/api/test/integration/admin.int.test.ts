import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { startTestApp, TEST_PASSWORD, type TestApp } from '../helpers/harness';

describe('users, delegations, audit, settings, locations', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  const locId = async (code: string) =>
    (await t.prisma.location.findUniqueOrThrow({ where: { code } })).id;
  const admin = async () => t.as(await t.createUser({ role: Role.ADMIN }));

  describe('permissions', () => {
    it.each([Role.OPS_MANAGER, Role.STORE_ATTENDANT, Role.SUPPLY_OFFICER, Role.FARM_MANAGER])(
      '%s cannot touch users, settings, audit or sequences',
      async (role) => {
        const c = await t.as(
          await t.createUser({
            role,
            locationCodes: role === Role.STORE_ATTENDANT ? ['LOC-CAT'] : undefined,
          }),
        );
        for (const url of ['/users', '/settings', '/audit-logs', '/sequences', '/delegations']) {
          const res = await c.get(url);
          expect(res.status, `${role} GET ${url}`).toBe(403);
        }
        expect(
          (await c.post('/users', { name: 'X Y', email: 'x@y.co', role: 'ADMIN' })).status,
        ).toBe(403);
      },
    );

    it('anonymous callers get 401', async () => {
      expect((await t.http().get('/api/v1/users')).status).toBe(401);
    });
  });

  describe('users', () => {
    it('creates an invited attendant with a location and an invite link, then activates on first password', async () => {
      const a = await admin();
      const res = await a.post('/users', {
        name: 'New Attendant',
        email: 'New.Attendant@Test.example',
        phone: '0803 222 0001',
        role: 'STORE_ATTENDANT',
        locationIds: [await locId('LOC-CAT')],
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        status: 'INVITED',
        email: 'new.attendant@test.example',
        phone: '+2348032220001',
        isAdvisor: true,
      });
      expect(res.body.inviteLink).toMatch(/reset-password\?token=/);
      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash/);

      const token = new URL(res.body.inviteLink).searchParams.get('token')!;
      const anon = await t.client();
      expect(
        (await anon.post('/auth/password/reset', { token, newPassword: 'My-First-Passphrase-1' }))
          .status,
      ).toBe(200);
      const { res: login } = await t.loginAs('new.attendant@test.example', 'My-First-Passphrase-1');
      expect(login.status).toBe(200);
      expect((await t.prisma.user.findUniqueOrThrow({ where: { id: res.body.id } })).status).toBe(
        'ACTIVE',
      );
    });

    it('requires a location of the right type for scoped roles', async () => {
      const a = await admin();
      const noLoc = await a.post('/users', {
        name: 'No Loc',
        email: 'noloc@test.example',
        role: 'STORE_ATTENDANT',
        locationIds: [],
      });
      expect(noLoc.status).toBe(400);
      const wrong = await a.post('/users', {
        name: 'Wrong Loc',
        email: 'wrongloc@test.example',
        role: 'STORE_ATTENDANT',
        locationIds: [await locId('LOC-AKR')],
      });
      expect(wrong.status).toBe(400);
      const farm = await a.post('/users', {
        name: 'Farm Mgr',
        email: 'farm@test.example',
        role: 'FARM_MANAGER',
        locationIds: [await locId('LOC-AKR')],
      });
      expect(farm.status).toBe(201);
      expect(farm.body.isAdvisor).toBe(false);
    });

    it('rejects duplicate email and phone, and invalid input', async () => {
      const a = await admin();
      const body = { name: 'Dup One', email: 'dup@test.example', role: 'OPS_MANAGER' };
      expect((await a.post('/users', body)).status).toBe(201);
      expect((await a.post('/users', body)).status).toBe(409);
      expect((await a.post('/users', { name: 'Nobody', role: 'OPS_MANAGER' })).status).toBe(400);
      expect(
        (await a.post('/users', { ...body, email: 'other@test.example', unknownField: 1 })).status,
      ).toBe(400);
    });

    it('updates with optimistic concurrency and audits before/after', async () => {
      const a = await admin();
      const u = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
      const got = await a.get(`/users/${u.id}`);
      const ok = await a.patch(`/users/${u.id}`, {
        version: got.body.version,
        name: 'Renamed Person',
        discountLimitPct: '0.0300',
      });
      expect(ok.status).toBe(200);
      expect(ok.body.version).toBe(got.body.version + 1);
      const stale = await a.patch(`/users/${u.id}`, {
        version: got.body.version,
        name: 'Stale Write',
      });
      expect(stale.status).toBe(409);
      expect(stale.body.error.code).toBe('VERSION_CONFLICT');
      const log = await t.prisma.auditLog.findFirstOrThrow({
        where: { entityId: u.id, action: 'USER_UPDATED' },
      });
      expect(JSON.stringify(log.before)).toContain(u.name);
      expect(JSON.stringify(log.after)).toContain('Renamed Person');
      expect(JSON.stringify(log.after)).not.toMatch(/passwordHash|pinHash/);
    });

    it('refuses to demote or deactivate the last active ADMIN, allows it once another exists', async () => {
      // Make the seeded admin the only active one by deactivating any helper admins created by other tests.
      await t.prisma.user.updateMany({
        where: { role: 'ADMIN', email: { not: 'admin@example.com' } },
        data: { status: 'DEACTIVATED' },
      });
      const seeded = await t.prisma.user.findFirstOrThrow({
        where: { email: 'admin@example.com' },
      });
      const helper = await t.createUser({ role: Role.ADMIN });
      const viaHelper = await t.as(helper);

      // helper deactivates seeded admin -> allowed (helper remains)
      // but first: demote helper -> would leave only seeded; then seeded is last.
      const res1 = await viaHelper.patch(`/users/${helper.id}`, {
        version: helper.version,
        role: 'OPS_MANAGER',
        reason: 'test',
      });
      expect(res1.status).toBe(200); // seeded + helper were both active, so demoting helper is fine

      const viaSeeded = await t.as(seeded);
      const demoteLast = await viaSeeded.patch(`/users/${seeded.id}`, {
        version: seeded.version,
        role: 'OPS_MANAGER',
      });
      expect(demoteLast.status).toBe(409);
      expect(demoteLast.body.error.message).toMatch(/last active Admin/i);

      const other = await t.createUser({ role: Role.ADMIN });
      const deactivateLast = await (
        await t.as(other)
      ).post(`/users/${seeded.id}/deactivate`, { reason: 'leaving' });
      expect(deactivateLast.status).toBe(200); // `other` is a second active admin now
      const lastOne = await (
        await t.as(other)
      ).post(`/users/${other.id}/deactivate`, { reason: 'leaving' });
      expect(lastOne.status).toBe(409); // cannot deactivate yourself / the last admin
    });

    it('deactivation revokes sessions immediately; reactivation restores access', async () => {
      const a = await admin();
      const u = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
      const { client } = await t.loginAs(u.email);
      expect((await client.get('/auth/me')).status).toBe(200);
      expect(
        (await a.post(`/users/${u.id}/deactivate`, { reason: 'left the company' })).status,
      ).toBe(200);
      expect((await client.get('/auth/me')).status).toBe(401);
      expect((await t.loginAs(u.email)).res.status).toBe(401);
      expect((await a.post(`/users/${u.id}/reactivate`, { reason: 'came back' })).status).toBe(200);
      expect((await t.loginAs(u.email)).res.status).toBe(200);
      expect(
        await t.prisma.auditLog.count({
          where: { entityId: u.id, action: { in: ['USER_DEACTIVATED', 'USER_REACTIVATED'] } },
        }),
      ).toBe(2);
    });

    it('changing a role or locations signs the user out', async () => {
      const a = await admin();
      const u = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
      const { client } = await t.loginAs(u.email);
      const put = await a.put(`/users/${u.id}/locations`, {
        locationIds: [await locId('LOC-ODA')],
      });
      expect(put.status).toBe(200);
      expect(put.body.locationIds).toEqual([await locId('LOC-ODA')]);
      expect((await client.get('/auth/me')).status).toBe(401);
    });

    it('force password reset, 2FA reset and last-admin protections are audited', async () => {
      const a = await admin();
      const u = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
      const reset = await a.post(`/users/${u.id}/force-password-reset`, {
        reason: 'suspected leak',
      });
      expect(reset.status).toBe(200);
      expect(reset.body.resetLink).toMatch(/token=/);
      expect((await a.post(`/users/${u.id}/reset-2fa`, { reason: 'lost phone' })).status).toBe(200);
      expect(
        await t.prisma.auditLog.count({
          where: {
            entityId: u.id,
            action: { in: ['USER_FORCE_PASSWORD_RESET', 'TWO_FACTOR_RESET'] },
          },
        }),
      ).toBe(2);
      expect((await a.post(`/users/${u.id}/deactivate`, {})).status).toBe(400); // reason required
    });
  });

  describe('delegations', () => {
    it('lends ADMIN approval rights to a named user for a period, then revokes', async () => {
      const a = await t.createUser({ role: Role.ADMIN });
      const ac = await t.as(a);
      const delegate = await t.createUser({
        role: Role.STORE_ATTENDANT,
        locationCodes: ['LOC-CAT'],
      });
      const dc = await t.as(delegate);

      const before = await dc.get('/auth/me');
      expect(
        before.body.abilityRules.some(
          (r: { action: string; subject: string }) =>
            r.action === 'approve' && r.subject === 'Approval',
        ),
      ).toBe(false);

      const start = new Date(Date.now() - 60_000).toISOString();
      const end = new Date(Date.now() + 3 * 86_400_000).toISOString();
      const created = await ac.post('/delegations', {
        toUserId: delegate.id,
        startsAt: start,
        endsAt: end,
        reason: 'On leave',
        poLimit: '500000.00',
      });
      expect(created.status).toBe(201);

      const during = await dc.get('/auth/me');
      expect(
        during.body.abilityRules.some(
          (r: { action: string; subject: string }) =>
            r.action === 'approve' && r.subject === 'Approval',
        ),
      ).toBe(true);

      expect((await ac.post(`/delegations/${created.body.id}/revoke`)).status).toBe(200);
      const after = await dc.get('/auth/me');
      expect(
        after.body.abilityRules.some(
          (r: { action: string; subject: string }) =>
            r.action === 'approve' && r.subject === 'Approval',
        ),
      ).toBe(false);
    });

    it('rejects self-delegation, past end dates and inverted ranges', async () => {
      const a = await t.createUser({ role: Role.ADMIN });
      const ac = await t.as(a);
      const other = await t.createUser({ role: Role.OPS_MANAGER });
      const now = Date.now();
      expect(
        (
          await ac.post('/delegations', {
            toUserId: a.id,
            startsAt: new Date(now).toISOString(),
            endsAt: new Date(now + 1e6).toISOString(),
            reason: 'self',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await ac.post('/delegations', {
            toUserId: other.id,
            startsAt: new Date(now - 2e6).toISOString(),
            endsAt: new Date(now - 1e6).toISOString(),
            reason: 'past',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await ac.post('/delegations', {
            toUserId: other.id,
            startsAt: new Date(now + 2e6).toISOString(),
            endsAt: new Date(now + 1e6).toISOString(),
            reason: 'inverted',
          })
        ).status,
      ).toBe(400);
    });
  });

  describe('audit log', () => {
    it('lists with filters and exports to Excel (and audits the export)', async () => {
      const a = await t.createUser({ role: Role.ADMIN });
      const ac = await t.as(a);
      await ac.post('/users', {
        name: 'Audit Target',
        email: 'audit.target@test.example',
        role: 'OPS_MANAGER',
      });

      const list = await ac.get('/audit-logs?action=USER_CREATED&pageSize=5');
      expect(list.status).toBe(200);
      expect(list.body.total).toBeGreaterThan(0);
      expect(list.body.items[0]).toMatchObject({
        action: 'USER_CREATED',
        entityType: 'User',
        actorId: a.id,
        actorName: a.name,
      });
      expect(list.body.items[0].requestId).toBeTruthy();

      const none = await ac.get('/audit-logs?entityType=DoesNotExist');
      expect(none.body.total).toBe(0);

      const xlsx = await ac
        .get('/audit-logs/export?action=USER_CREATED')
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(xlsx.status).toBe(200);
      expect(xlsx.headers['content-type']).toContain('spreadsheetml');
      expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK'); // zip magic
      expect(
        await t.prisma.auditLog.count({ where: { action: 'AUDIT_LOG_EXPORTED', actorId: a.id } }),
      ).toBe(1);
    });

    it('audit rows cannot be changed or deleted, even by the application connection', async () => {
      const row = await t.prisma.auditLog.findFirstOrThrow();
      await expect(
        t.prisma.auditLog.update({ where: { id: row.id }, data: { action: 'TAMPERED' } }),
      ).rejects.toThrow(/append-only/);
      await expect(t.prisma.auditLog.delete({ where: { id: row.id } })).rejects.toThrow(
        /append-only/,
      );
      await expect(t.prisma.$executeRawUnsafe('TRUNCATE "audit_logs"')).rejects.toThrow(
        /append-only/,
      );
    });
  });

  describe('settings and sequences', () => {
    it('reads defaults, adds a future-dated value, keeps history, and audits', async () => {
      const a = await t.createUser({ role: Role.ADMIN });
      const ac = await t.as(a);
      const one = await ac.get('/settings/sales.refundApprovalThreshold');
      expect(one.body.current.value).toBe('20000.00');

      const future = new Date(Date.now() + 7 * 86_400_000).toISOString();
      const set = await ac.post('/settings/sales.refundApprovalThreshold', {
        value: '30000.00',
        effectiveFrom: future,
        note: 'new policy',
      });
      expect(set.status).toBe(200);
      const after = await ac.get('/settings/sales.refundApprovalThreshold');
      expect(after.body.current.value).toBe('20000.00'); // not effective yet
      expect(after.body.history).toHaveLength(2);

      const log = await t.prisma.auditLog.findFirstOrThrow({
        where: { entityId: 'sales.refundApprovalThreshold', action: 'SETTING_CHANGED' },
      });
      expect(log.reason).toBe('new policy');
    });

    it('refuses wrong types, unknown keys, fixed keys and past dates', async () => {
      const ac = await admin();
      expect((await ac.post('/settings/sales.creditTermsDays', { value: 'thirty' })).status).toBe(
        400,
      );
      expect((await ac.post('/settings/does.not.exist', { value: 1 })).status).toBe(404);
      expect((await ac.post('/settings/system.timezone', { value: 'UTC' })).status).toBe(403);
      expect(
        (
          await ac.post('/settings/sales.creditTermsDays', {
            value: 45,
            effectiveFrom: '2020-01-01T00:00:00Z',
          })
        ).status,
      ).toBe(400);
      const ok = await ac.post('/settings/sales.creditTermsDays', { value: 45 });
      expect(ok.status).toBe(200);
    });

    it('sequences only move forward and need a reason', async () => {
      const ac = await admin();
      const before = (await ac.get('/sequences')).body.items.find(
        (s: { key: string }) => s.key === 'transfer',
      );
      expect(before.nextValue).toBe(1);
      expect(
        (await ac.patch('/sequences/transfer', { nextValue: 100, reason: 'migrating from paper' }))
          .status,
      ).toBe(200);
      expect(
        (await ac.patch('/sequences/transfer', { nextValue: 50, reason: 'go back' })).status,
      ).toBe(400);
      expect((await ac.patch('/sequences/transfer', { nextValue: 200 })).status).toBe(400); // reason required
    });

    it('document numbers are unique and gap-free under concurrency, and reset each year', async () => {
      const { SequencesService } = await import('../../src/settings/sequences.service');
      const seq = t.app.get(SequencesService);
      const nums = await Promise.all(
        Array.from({ length: 20 }, () =>
          t.prisma.$transaction((tx) => seq.next(tx, 'requisition')),
        ),
      );
      expect(new Set(nums).size).toBe(20);
      const values = nums.map((n) => Number(n.split('-')[2])).sort((x, y) => x - y);
      expect(values[19]! - values[0]!).toBe(19); // consecutive

      const y2026 = await t.prisma.$transaction((tx) =>
        seq.next(tx, 'adjustment', new Date('2026-12-31T12:00:00+01:00')),
      );
      const y2027 = await t.prisma.$transaction((tx) =>
        seq.next(tx, 'adjustment', new Date('2027-01-01T12:00:00+01:00')),
      );
      expect(y2026).toMatch(/^ADJ-2026-/);
      expect(y2027).toBe('ADJ-2027-000001');

      // a rolled-back transaction must not burn a number
      const before = await t.prisma.numberSequence.findUniqueOrThrow({ where: { key: 'expense' } });
      await t.prisma
        .$transaction(async (tx) => {
          await seq.next(tx, 'expense');
          throw new Error('rollback');
        })
        .catch(() => undefined);
      expect(
        (await t.prisma.numberSequence.findUniqueOrThrow({ where: { key: 'expense' } })).nextValue,
      ).toBe(before.nextValue);
    });
  });

  describe('units and locations', () => {
    it('hides the internal piggery receiving location from everyone but an Admin who asks', async () => {
      const ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
      const codes = (await ops.get('/locations')).body.items.map((l: { code: string }) => l.code);
      expect(codes).toContain('LOC-CAT');
      expect(codes).not.toContain('LOC-PIG-RECV');
      const a = await admin();
      expect(
        (await a.get('/locations?includeHidden=true')).body.items.map(
          (l: { code: string }) => l.code,
        ),
      ).toContain('LOC-PIG-RECV');
      expect(
        (await ops.get('/locations?includeHidden=true')).body.items.map(
          (l: { code: string }) => l.code,
        ),
      ).not.toContain('LOC-PIG-RECV');
    });

    it('scoped roles see only their own locations', async () => {
      const att = await t.as(
        await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
      );
      expect((await att.get('/locations')).body.items.map((l: { code: string }) => l.code)).toEqual(
        ['LOC-ODA'],
      );
    });

    it('creates locations with type rules and unique codes; Admin only', async () => {
      const a = await admin();
      const store = await t.prisma.unit.findUniqueOrThrow({ where: { code: 'CATHEDRAL' } });
      const farm = await t.prisma.unit.findUniqueOrThrow({ where: { code: 'AKURE_FARM' } });
      const ok = await a.post('/locations', {
        code: 'LOC-CAT-2',
        name: 'Cathedral annex',
        type: 'STORE',
        unitId: store.id,
      });
      expect(ok.status).toBe(201);
      expect(
        (
          await a.post('/locations', {
            code: 'LOC-CAT-2',
            name: 'Dup',
            type: 'STORE',
            unitId: store.id,
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await a.post('/locations', {
            code: 'LOC-BAD',
            name: 'Wrong type',
            type: 'FARM',
            unitId: store.id,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await a.post('/locations', {
            code: 'LOC-AKR-2',
            name: 'Farm shed',
            type: 'FARM',
            unitId: farm.id,
          })
        ).status,
      ).toBe(201);
      const ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
      expect(
        (
          await ops.post('/locations', {
            code: 'LOC-X',
            name: 'Nope',
            type: 'STORE',
            unitId: store.id,
          })
        ).status,
      ).toBe(403);
    });

    it('a location holding stock cannot be deactivated', async () => {
      const a = await admin();
      const loc = await t.prisma.location.findUniqueOrThrow({ where: { code: 'LOC-IBD' } });
      const cat = await t.prisma.category.findFirstOrThrow();
      const p = await t.prisma.product.create({
        data: { sku: 'HOLD-1', name: 'Holder', categoryId: cat.id, type: 'INPUT', baseUom: 'EACH' },
      });
      await t.prisma.stockBalance.create({
        data: { productId: p.id, locationId: loc.id, qtyOnHand: '5', avgCost: '10' },
      });
      const res = await a.patch(`/locations/${loc.id}`, { isActive: false });
      expect(res.status).toBe(409);
    });
  });

  it('TEST_PASSWORD meets the policy used by the app', () => {
    expect(TEST_PASSWORD.length).toBeGreaterThanOrEqual(10);
  });
});
