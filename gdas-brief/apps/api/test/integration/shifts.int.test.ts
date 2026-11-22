import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { businessDate, Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
const key = () => `idem-${randomBytes(8).toString('hex')}`;

/**
 * Shifts, cash reconciliation and day close (docs/05 §10). One "keeper" shift stays open at the Cathedral store for the
 * whole file, so closing other shifts there never closes (and locks) the day for the tests that follow. Day close itself
 * is tested at the Oda store.
 */
describe('shifts and day close', () => {
  let t: TestApp;
  let inv: InventoryService;
  let admin: Client;
  let ops: Client;
  let cat: string;
  let oda: string;
  let adminId: string;
  let phoneSeq = 0;

  const attendant = async (code = 'LOC-CAT') =>
    t.as(await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: [code] }));
  const open = (c: Client, locId: string, float = '10000') =>
    c.post('/shifts/open', { locationId: locId, openingFloat: float });
  const openOk = async (c: Client, locId: string, float = '10000') => {
    const r = await open(c, locId, float);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as { id: string };
  };
  const sellCash = async (c: Client, locId: string, amount: string, tendered = amount) => {
    const p = await mkProduct(t, { name: `Item ${randomBytes(3).toString('hex')}` });
    await t.prisma.productPrice.create({
      data: {
        productId: p.id,
        sellingPrice: amount,
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        setById: adminId,
      },
    });
    await t.prisma.$transaction((tx) =>
      inv.post(tx, {
        type: 'OPENING',
        productId: p.id,
        locationId: locId,
        qty: '5',
        unitCost: '1',
        refType: 'T',
        refId: 'seed',
        createdById: adminId,
      }),
    );
    const s = await c.post('/sales', { locationId: locId });
    await c.put(`/sales/${s.body.id}/lines`, { lines: [{ productId: p.id, qty: '1' }] });
    const done = await c
      .post(`/sales/${s.body.id}/complete`, { payments: [{ method: 'CASH', amount: tendered }] })
      .set('Idempotency-Key', key());
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    return done.body as { id: string };
  };
  const customer = async (c: Client) => {
    const r = await c.post('/customers', {
      name: `Payer ${++phoneSeq}`,
      phone: `0806${String(10_000_000 + phoneSeq).slice(1)}`,
    });
    return r.body.id as string;
  };

  beforeAll(async () => {
    t = await startTestApp();
    inv = t.app.get(InventoryService);
    cat = await locationId(t, 'LOC-CAT');
    oda = await locationId(t, 'LOC-ODA');
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    await openOk(await attendant(), cat, '0'); // the keeper
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('opening', () => {
    it('opens at a store with a float; only one open shift per person per store; not at another store', async () => {
      const c = await attendant();
      const first = await open(c, cat, '12500.50');
      expect(first.status).toBe(201);
      expect(first.body).toMatchObject({
        status: 'OPEN',
        openingFloat: '12500.5',
        locationId: cat,
      });
      expect(first.body.businessDate.slice(0, 10)).toBe(businessDate());
      expect((await open(c, cat)).status).toBe(409);
      expect((await open(c, oda)).status).toBe(403); // not their store
      const farm = await t.prisma.location.findFirstOrThrow({ where: { type: 'FARM' } });
      expect((await open(admin, farm.id)).status).toBe(400); // shifts are for stores
    });

    it('two taps at once open one shift', async () => {
      const c = await attendant();
      const res = await Promise.all([open(c, cat), open(c, cat)]);
      expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
    });

    it('shows my current shift with live totals', async () => {
      const c = await attendant();
      await openOk(c, cat, '2000');
      const cur = (await c.get('/shifts/current')).body.items;
      expect(cur).toHaveLength(1);
      expect(cur[0].totals).toMatchObject({ salesCount: 0, cashSales: '0.00' });
      expect(cur[0].expectedCashNow).toBe('2000.00');
    });

    it('a stale shift from an earlier day blocks a new one until a manager force-closes it', async () => {
      const user = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
      const c = await t.as(user);
      const stale = await t.prisma.shift.create({
        data: {
          locationId: cat,
          userId: user.id,
          businessDate: new Date('2026-01-05T00:00:00Z'),
          openingFloat: 0,
        },
      });
      const blocked = await open(c, cat);
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.message).toMatch(/Close your shift from 2026-01-05/);
      expect((await c.post(`/shifts/${stale.id}/force-close`, { note: 'x' })).status).toBe(403); // attendants cannot
      expect(
        (await ops.post(`/shifts/${stale.id}/force-close`, { note: 'Forgot to close' })).status,
      ).toBe(201);
      expect((await open(c, cat)).status).toBe(201);
    });
  });

  describe('closing and cash (D1)', () => {
    it('D1: expected cash is float + cash sales + cash customer payments; within ₦500 closes on the spot', async () => {
      const c = await attendant();
      const shift = await openOk(c, cat, '10000');
      await sellCash(c, cat, '4300', '5000'); // ₦700 change is not part of the till
      const payer = await customer(c);
      const pay = await c.post('/customer-payments', {
        customerId: payer,
        amount: '20000',
        method: 'CASH',
        locationId: cat,
      });
      expect(pay.status, JSON.stringify(pay.body)).toBe(201);

      const live = (await c.get(`/shifts/${shift.id}`)).body;
      expect(live.totals).toMatchObject({
        salesCount: 1,
        cashSales: '4300.00',
        cashCustomerPayments: '20000.00',
      });
      expect(live.expectedCashNow).toBe('34300.00');

      const closed = await c.post(`/shifts/${shift.id}/close`, { countedCash: '33800' });
      expect(closed.status, JSON.stringify(closed.body)).toBe(201);
      expect(closed.body).toMatchObject({
        status: 'CLOSED',
        expectedCash: '34300',
        countedCash: '33800',
        variance: '-500',
        approvalRequestId: null,
      });
      expect(closed.body.lockedAt).toBeTruthy();

      // a closed shift takes no more sales and cannot be closed twice
      expect((await c.post('/sales', { locationId: cat })).status).toBe(409);
      expect((await c.post(`/shifts/${shift.id}/close`, { countedCash: '33800' })).status).toBe(
        409,
      );
    });

    it("over the tolerance needs a note, then a manager's approval; meanwhile the shift is not closed", async () => {
      const c = await attendant();
      const shift = await openOk(c, cat, '1000');
      const noNote = await c.post(`/shifts/${shift.id}/close`, { countedCash: '400' }); // 600 short
      expect(noNote.status).toBe(400);
      const sub = await c.post(`/shifts/${shift.id}/close`, {
        countedCash: '400',
        note: 'A customer was given too much change',
      });
      expect(sub.status, JSON.stringify(sub.body)).toBe(201);
      expect(sub.body).toMatchObject({ status: 'PENDING_VARIANCE', variance: '-600' });
      expect(sub.body.approvalRequestId).toBeTruthy();

      // waiting for approval: no new shift, no sales
      expect((await open(c, cat)).status).toBe(409);
      expect((await c.post('/sales', { locationId: cat })).status).toBe(409);
      // the cashier cannot approve their own difference
      expect((await c.post(`/shifts/${shift.id}/approve-variance`, { note: 'ok' })).status).toBe(
        403,
      );

      const approved = await ops.post(`/shifts/${shift.id}/approve-variance`, {
        note: 'Checked the till roll',
      });
      expect(approved.status, JSON.stringify(approved.body)).toBe(201);
      expect(approved.body).toMatchObject({ status: 'APPROVED' });
      expect(approved.body.approvedById).toBeTruthy();
      expect((await open(c, cat)).status).toBe(201); // free to open another
    });

    it('a rejected difference puts the shift back to open for a recount', async () => {
      const c = await attendant();
      const shift = await openOk(c, cat, '1000');
      const sub = await c.post(`/shifts/${shift.id}/close`, { countedCash: '100', note: 'short' });
      const rej = await ops.post(`/approvals/${sub.body.approvalRequestId}/reject`, {
        note: 'Please count again',
      });
      expect(rej.status).toBeLessThan(300);
      const back = (await c.get(`/shifts/${shift.id}`)).body;
      expect(back).toMatchObject({ status: 'OPEN', countedCash: null, variance: null });
      const again = await c.post(`/shifts/${shift.id}/close`, { countedCash: '1000' });
      expect(again.body.status).toBe('CLOSED');
    });

    it('cannot close with held carts; only the person who opened it closes it', async () => {
      const c = await attendant();
      const other = await attendant();
      const shift = await openOk(c, cat);
      const cart = await c.post('/sales', { locationId: cat });
      const blocked = await c.post(`/shifts/${shift.id}/close`, { countedCash: '10000' });
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.message).toMatch(/held sale/);
      await c.post(`/sales/${cart.body.id}/void`, { reason: 'none' });
      expect((await other.post(`/shifts/${shift.id}/close`, { countedCash: '10000' })).status).toBe(
        403,
      );
      expect((await c.post(`/shifts/${shift.id}/close`, { countedCash: '10000' })).status).toBe(
        201,
      );
    });

    it('a manager can force-close a shift: held carts are voided and no cash count is invented', async () => {
      const c = await attendant();
      const shift = await openOk(c, cat);
      const cart = await c.post('/sales', { locationId: cat });
      const res = await admin.post(`/shifts/${shift.id}/force-close`, {
        note: 'Attendant went home sick',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({
        status: 'CLOSED',
        countedCash: null,
        varianceNote: 'Attendant went home sick',
      });
      expect(res.body.forceClosedById).toBeTruthy();
      expect((await t.prisma.sale.findUniqueOrThrow({ where: { id: cart.body.id } })).status).toBe(
        'VOIDED',
      );
      const audit = await t.prisma.auditLog.findFirst({
        where: { entityType: 'Shift', entityId: shift.id, action: 'SHIFT_FORCE_CLOSED' },
      });
      expect(audit?.reason).toBe('Attendant went home sick');
    });
  });

  describe('day close', () => {
    it('the day closes when the last shift of the store closes; then it is locked', async () => {
      const a1 = await attendant('LOC-ODA');
      const s1 = await openOk(a1, oda, '5000');
      const s2 = await openOk(ops, oda, '1000');

      await a1.post(`/shifts/${s1.id}/close`, { countedCash: '5000' });
      expect(await t.prisma.storeDay.count({ where: { locationId: oda } })).toBe(0); // another shift is still open

      const last = await ops.post(`/shifts/${s2.id}/close`, { countedCash: '1000' });
      expect(last.status, JSON.stringify(last.body)).toBe(201);
      const day = await t.prisma.storeDay.findFirstOrThrow({ where: { locationId: oda } });
      expect(day.businessDate.toISOString().slice(0, 10)).toBe(businessDate());
      expect(day.summary).toMatchObject({ shifts: 2, salesCount: 0, cashVariance: '0.00' });
      expect(
        await t.prisma.auditLog.count({ where: { action: 'STORE_DAY_CLOSED', entityId: day.id } }),
      ).toBe(1);

      // locked: nobody can open a new shift on a closed day
      const late = await attendant('LOC-ODA');
      const refused = await open(late, oda);
      expect(refused.status).toBe(409);
      expect(refused.body.error.message).toMatch(/already been closed/);
      expect((await open(admin, oda)).status).toBe(409);

      const days = await admin.get(`/shifts/store-days?locationId=${oda}`);
      expect(days.body.items).toHaveLength(1);
    });

    it('a difference waiting for approval keeps the day open until it is approved', async () => {
      // Checked on Cathedral's day, which the keeper shift holds open: a PENDING_VARIANCE shift also counts as open.
      const today = new Date(`${businessDate()}T00:00:00Z`);
      const todaysDays = () =>
        t.prisma.storeDay.count({ where: { locationId: cat, businessDate: today } });
      const c = await attendant();
      const shift = await openOk(c, cat, '1000');
      await c.post(`/shifts/${shift.id}/close`, { countedCash: '0', note: 'short' });
      expect(await todaysDays()).toBe(0);
      await ops.post(`/shifts/${shift.id}/approve-variance`, { note: 'ok' });
      expect(await todaysDays()).toBe(0); // the keeper shift is still open
    });

    it('force-closing an old forgotten shift closes that old day, not today', async () => {
      const user = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
      const old = await t.prisma.shift.create({
        data: {
          locationId: cat,
          userId: user.id,
          businessDate: new Date('2026-02-02T00:00:00Z'),
          openingFloat: 0,
        },
      });
      await ops.post(`/shifts/${old.id}/force-close`, { note: 'Forgotten' });
      const days = await t.prisma.storeDay.findMany({
        where: { locationId: cat, businessDate: new Date('2026-02-02T00:00:00Z') },
      });
      expect(days).toHaveLength(1);
      expect(
        await t.prisma.storeDay.count({
          where: { locationId: cat, businessDate: new Date(`${businessDate()}T00:00:00Z`) },
        }),
      ).toBe(0);
    });
  });
});
