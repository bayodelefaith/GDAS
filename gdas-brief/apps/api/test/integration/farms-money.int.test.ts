import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { ledgerSum, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
type Body = Record<string, unknown>;
const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const MONEY = /cost|price|amount|profit|margin|revenue|income|fee|net|value|total(?!s)/i;
/** Any money-looking key, ignoring the page envelope's count and quantity names that merely contain "net" or "total". */
const moneyKeys = (v: unknown, path = ''): string[] =>
  Array.isArray(v)
    ? v.flatMap((x, i) => moneyKeys(x, `${path}[${i}]`))
    : v && typeof v === 'object'
      ? Object.entries(v).flatMap(([k, x]) =>
          k === 'total' && typeof x === 'number'
            ? []
            : MONEY.test(k) &&
                !/^(totalMarketable|totalWaste|totalPopulation|pricedById|pricedAt)$/.test(k)
              ? [`${path}.${k}`]
              : moneyKeys(x, `${path}.${k}`),
        )
      : [];

/**
 * Phase 5, slice 4: expense reports and their approval, harvests and how they are shared out (store transfer at production cost,
 * supply, direct sale, waste), farm sales and their pricing, and a crop cycle's cost and profit. Made-up content.
 */
describe('expenses, harvests and farm sales', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let akure: Client;
  let ibadan: Client;
  let attendant: Client; // Cathedral store
  let supply: Client;
  let akureFarm: string;
  let akureStore: string;
  let cathedral: string;
  let adminId: string;
  let akureUserId: string;
  let transport: string; // a category every kind of unit uses
  let farmOnly: string; // a category only farms use
  let headOffice: string;
  const tag = randomBytes(2).toString('hex');
  const today = businessDate();
  let seq = 0;
  const code = () => `M${tag}-${(seq += 1)}`.toUpperCase();
  let maize: string;
  let sprayProduct: { id: string };
  let produce: { id: string }; // sold by the stores

  let keys = 0;
  /** Receiving a transfer is a stock action: it needs an idempotency key. */
  const receive = (c: Client, transferId: string, body: Body) =>
    t
      .http()
      .post(`/api/v1/transfers/${transferId}/receive`)
      .set('Cookie', c.cookie)
      .set('X-CSRF-Token', c.csrf)
      .set('Idempotency-Key', `farm-money-${tag}-${(keys += 1)}`)
      .send(body);
  const id = (r: { body: unknown }) => (r.body as { id: string }).id;
  const stock = (productId: string, qty: string, locationId = akureStore, unitCost = '10') =>
    t.prisma.$transaction((tx) =>
      t.app.get(InventoryService).post(tx, {
        type: 'OPENING',
        productId,
        locationId,
        qty,
        unitCost,
        refType: 'OpeningStock',
        refId: 'test',
        createdById: adminId,
      }),
    );
  /** A new plot and a crop cycle on it, moved to growing. */
  const growing = async () => {
    const p = await ops.post(`/farms/${akureFarm}/plots`, { code: code(), areaM2: '10000' });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    const c = await akure.post('/crop-cycles', {
      plotId: id(p),
      cropId: maize,
      startDate: addDays(today, -30),
    });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const g = await akure.post(`/crop-cycles/${id(c)}/status`, { version: 1, status: 'GROWING' });
    expect(g.status, JSON.stringify(g.body)).toBe(200);
    return { cycle: id(c), plot: id(p) };
  };
  const report = (over: Body = {}) => ({
    date: today,
    categoryId: transport,
    description: `Transport ${tag}`,
    ...over,
  });
  const approvedExpense = async (cycle: string, amount: string) => {
    const r = await admin.post(
      '/expenses',
      report({ cropCycleId: cycle, amount, allowDuplicate: true }),
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ status: 'APPROVED' });
    expect(Number((r.body as { amount: string }).amount)).toBe(Number(amount));
    return id(r);
  };

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    const au = await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] });
    akureUserId = au.id;
    akure = await t.as(au);
    ibadan = await t.as(
      await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-IBD'] }),
    );
    attendant = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    supply = await t.as(
      await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
    );
    const farms = (await admin.get('/farms')).body as {
      items: { id: string; name: string; locationId: string }[];
    };
    const f = farms.items.find((x) => x.name === 'Akure farm')!;
    akureFarm = f.id;
    akureStore = f.locationId;
    cathedral = (await t.prisma.location.findUniqueOrThrow({ where: { code: 'LOC-CAT' } })).id;
    maize = id(await admin.post('/advisory/crops', { name: `Maize ${tag}` }));
    headOffice = (await t.prisma.unit.findFirstOrThrow({ where: { type: 'HEAD_OFFICE' } })).id;
    transport = id(
      await admin.post('/expenses/categories', {
        name: `Transport ${tag}`,
        unitTypes: ['STORE', 'SUPPLY', 'FARM', 'PIGGERY', 'HEAD_OFFICE'],
      }),
    );
    farmOnly = id(
      await admin.post('/expenses/categories', { name: `Fertilizer ${tag}`, unitTypes: ['FARM'] }),
    );
    sprayProduct = await mkProduct(t, {
      name: `Spray ${tag}`,
      kind: 'AGROCHEMICAL',
      baseUom: 'L',
      allowDecimalQty: true,
    });
    produce = await mkProduct(t, {
      name: `Tomatoes ${tag}`,
      type: 'PRODUCE',
      baseUom: 'KG',
      allowDecimalQty: true,
    });
    await stock(sprayProduct.id, '1000');
  });
  afterAll(async () => {
    await t?.close();
  });

  // ================================================================================================ expenses

  describe('reporting an expense', () => {
    it('a farm manager reports with no amount; it is numbered, placed at their farm and audited', async () => {
      const { cycle } = await growing();
      const r = await akure.post('/expenses', report({ cropCycleId: cycle }));
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        status: 'SUBMITTED',
        cropCycleId: cycle,
        locationId: akureStore,
        categoryName: `Transport ${tag}`,
        unitType: 'FARM',
        source: 'MANUAL',
      });
      expect((r.body as { farmId: string }).farmId).toBe(akureFarm);
      expect((r.body as { number: string }).number).toMatch(
        new RegExp(`^EXP-${today.slice(0, 4)}-\\d{6}$`),
      );
      expect(moneyKeys(r.body)).toEqual([]);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'EXPENSE_SUBMITTED', entityId: id(r) } }),
      ).toBe(1);
      // the Admin and Operations Manager are told it is waiting
      const told = await t.prisma.inAppNotification.count({
        where: { type: 'expense.submitted', entityId: id(r) },
      });
      expect(told).toBeGreaterThanOrEqual(1);
    });

    it('an attendant and a supply officer report for their own place; the category must suit the unit', async () => {
      const a = await attendant.post('/expenses', report());
      expect(a.status, JSON.stringify(a.body)).toBe(201);
      expect(a.body).toMatchObject({ unitType: 'STORE', locationId: cathedral });
      const s = await supply.post('/expenses', report());
      expect(s.status, JSON.stringify(s.body)).toBe(201);
      expect(s.body).toMatchObject({ unitType: 'SUPPLY' });
      expect((await attendant.post('/expenses', report({ categoryId: farmOnly }))).status).toBe(
        400,
      );
      expect((await akure.post('/expenses', report({ categoryId: farmOnly }))).status).toBe(201);
    });

    it('a reporter cannot enter an amount, a vendor or a unit, or report for another place', async () => {
      for (const extra of [{ amount: '5000.00' }, { vendorId: 'x' }, { unitId: 'x' }])
        expect((await akure.post('/expenses', report(extra))).status).toBe(403);
      expect((await akure.post('/expenses', report({ locationId: cathedral }))).status).toBe(403);
      const { cycle } = await growing();
      expect((await ibadan.post('/expenses', report({ cropCycleId: cycle }))).status).toBe(404);
      expect((await attendant.post('/expenses', report({ cropCycleId: cycle }))).status).toBe(404);
      expect((await akure.post('/expenses', report({ date: addDays(today, 1) }))).status).toBe(400);
      expect((await akure.post('/expenses', report({ receiptFileIds: ['nope'] }))).status).toBe(
        400,
      );
      expect((await akure.post('/expenses', report({ cost: 5 }))).status).toBe(400);
      expect((await t.http().get('/api/v1/expenses')).status).toBe(401);
    });

    it('a reporter sees only their own reports; the Admin and Operations Manager see all', async () => {
      const mine = await akure.post('/expenses', report({ description: `Mine ${tag}` }));
      const theirs = await attendant.post('/expenses', report({ description: `Theirs ${tag}` }));
      const list = (await akure.get('/expenses')).body as { items: { id: string }[] };
      expect(list.items.map((e) => e.id)).toContain(id(mine));
      expect(list.items.map((e) => e.id)).not.toContain(id(theirs));
      expect((await akure.get(`/expenses/${id(theirs)}`)).status).toBe(404);
      for (const who of [admin, ops]) {
        const all = (await who.get('/expenses?pageSize=200')).body as { items: { id: string }[] };
        expect(all.items.map((e) => e.id)).toEqual(expect.arrayContaining([id(mine), id(theirs)]));
      }
      expect(moneyKeys(list)).toEqual([]);
    });
  });

  describe('confirming, querying and approving', () => {
    it('the Operations Manager confirms within the limit and approves; the reporter never sees the amount', async () => {
      const r = await akure.post('/expenses', report());
      const ver = (r.body as { version: number }).version;
      for (const who of [akure, attendant, supply])
        expect(
          (await who.post(`/expenses/${id(r)}/confirm`, { version: ver, amount: '5000.00' }))
            .status,
        ).toBe(403);
      const c = await ops.post(`/expenses/${id(r)}/confirm`, { version: ver, amount: '50000.00' });
      expect(c.status, JSON.stringify(c.body)).toBe(200);
      expect(c.body).toMatchObject({ status: 'PENDING_APPROVAL', amount: '50000' });
      const req = await t.prisma.approvalRequest.findFirstOrThrow({
        where: { type: 'EXPENSE', entityId: id(r), status: 'PENDING' },
      });
      expect(req.requestedById).toBe(akureUserId);
      expect(req.amount?.toString()).toBe('50000');
      // the reporter cannot decide it, and cannot see the amount
      expect((await akure.post(`/expenses/${id(r)}/approve`, {})).status).toBe(403);
      const seen = await akure.get(`/expenses/${id(r)}`);
      expect(seen.status).toBe(200);
      expect(moneyKeys(seen.body)).toEqual([]);
      const ok = await ops.post(`/expenses/${id(r)}/approve`, {});
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(ok.body).toMatchObject({ status: 'APPROVED' });
      const row = await t.prisma.expense.findUniqueOrThrow({ where: { id: id(r) } });
      expect(row.amount?.toString()).toBe('50000');
      expect(row.approvedAt).not.toBeNull();
      for (const action of ['EXPENSE_CONFIRMED', 'EXPENSE_APPROVED'])
        expect(await t.prisma.auditLog.count({ where: { action, entityId: id(r) } })).toBe(1);
      expect((await ops.post(`/expenses/${id(r)}/approve`, {})).status).toBe(409);
    });

    it('above the limit only the Admin can approve; the Admin confirming approves it in one step', async () => {
      const big = await akure.post('/expenses', report());
      await ops.post(`/expenses/${id(big)}/confirm`, {
        version: (big.body as { version: number }).version,
        amount: '150000.00',
      });
      const denied = await ops.post(`/expenses/${id(big)}/approve`, {});
      expect(denied.status).toBe(403);
      expect((await admin.post(`/expenses/${id(big)}/approve`, {})).status).toBe(200);

      const quick = await akure.post('/expenses', report());
      const c = await admin.post(`/expenses/${id(quick)}/confirm`, {
        version: (quick.body as { version: number }).version,
        amount: '2500.00',
      });
      expect(c.body).toMatchObject({ status: 'APPROVED' });
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'EXPENSE_APPROVED', entityId: id(quick) },
        }),
      ).toBe(1);
    });

    it('what the Admin or Operations Manager enters with an amount skips the waiting step', async () => {
      const own = await admin.post(
        '/expenses',
        report({ unitId: headOffice, amount: '1200.00', description: `Admin ${tag}` }),
      );
      expect(own.status, JSON.stringify(own.body)).toBe(201);
      expect(own.body).toMatchObject({ status: 'APPROVED', amount: '1200' });
      const opsOwn = await ops.post('/expenses', report({ unitId: headOffice, amount: '1300.00' }));
      expect(opsOwn.status, JSON.stringify(opsOwn.body)).toBe(201);
      expect(opsOwn.body).toMatchObject({ status: 'PENDING_APPROVAL' });
      // they may not approve their own; the Admin does
      expect((await ops.post(`/expenses/${id(opsOwn)}/approve`, {})).status).toBe(403);
      expect((await admin.post(`/expenses/${id(opsOwn)}/approve`, {})).status).toBe(200);
      expect(
        (await ops.post('/expenses', report({ unitId: headOffice, amount: '0' }))).status,
      ).toBe(400);
    });

    it('a query goes back to the reporter, who answers by editing; a stale edit is refused', async () => {
      const r = await akure.post('/expenses', report({ description: 'Fuel' }));
      const v1 = (r.body as { version: number }).version;
      const q = await ops.post(`/expenses/${id(r)}/query`, { version: v1, note: 'Which vehicle?' });
      expect(q.status, JSON.stringify(q.body)).toBe(200);
      expect(q.body).toMatchObject({ status: 'QUERIED', queryNote: 'Which vehicle?' });
      expect(
        await t.prisma.inAppNotification.count({
          where: { userId: akureUserId, type: 'expense.queried', entityId: id(r) },
        }),
      ).toBe(1);
      const v2 = (q.body as { version: number }).version;
      // a queried report cannot be confirmed until it is answered
      expect(
        (await ops.post(`/expenses/${id(r)}/confirm`, { version: v2, amount: '900.00' })).status,
      ).toBe(409);
      expect(
        (await akure.patch(`/expenses/${id(r)}`, { version: v1, description: 'x' })).status,
      ).toBe(409);
      const ans = await akure.patch(`/expenses/${id(r)}`, {
        version: v2,
        description: 'Fuel, the Hilux',
      });
      expect(ans.status, JSON.stringify(ans.body)).toBe(200);
      expect(ans.body).toMatchObject({
        status: 'SUBMITTED',
        description: 'Fuel, the Hilux',
        queryNote: null,
      });
      expect(
        (
          await ops.post(`/expenses/${id(r)}/confirm`, {
            version: (ans.body as { version: number }).version,
            amount: '900.00',
          })
        ).status,
      ).toBe(200);
      // another reporter cannot edit it, and an approved one is frozen
      expect(
        (await attendant.patch(`/expenses/${id(r)}`, { version: 99, description: 'y' })).status,
      ).toBe(404);
      expect(
        (await akure.patch(`/expenses/${id(r)}`, { version: 9, description: 'z' })).status,
      ).toBe(409);
    });

    it('a report can be turned down while it waits, and an expense waiting for approval is rejected through its approval', async () => {
      const a = await akure.post('/expenses', report());
      expect((await ops.post(`/expenses/${id(a)}/reject`, {})).status).toBe(400);
      expect((await akure.post(`/expenses/${id(a)}/reject`, { note: 'x' })).status).toBe(403);
      const rej = await ops.post(`/expenses/${id(a)}/reject`, { note: 'Not a farm cost' });
      expect(rej.body).toMatchObject({ status: 'REJECTED' });
      const b = await akure.post('/expenses', report());
      await ops.post(`/expenses/${id(b)}/confirm`, {
        version: (b.body as { version: number }).version,
        amount: '800.00',
      });
      const rb = await ops.post(`/expenses/${id(b)}/reject`, { note: 'Wrong amount' });
      expect(rb.status, JSON.stringify(rb.body)).toBe(200);
      expect(rb.body).toMatchObject({ status: 'REJECTED' });
      expect((await ops.post(`/expenses/${id(b)}/reject`, { note: 'again' })).status).toBe(409);
    });

    it('the same amount for the same vendor and unit within a week is flagged first', async () => {
      const first = await admin.post(
        '/expenses',
        report({ unitId: headOffice, amount: '7777.00', date: addDays(today, -2) }),
      );
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      const again = await admin.post(
        '/expenses',
        report({ unitId: headOffice, amount: '7777.00', date: today }),
      );
      expect(again.status).toBe(409);
      expect(JSON.stringify(again.body)).toContain((first.body as { number: string }).number);
      expect(
        (
          await admin.post(
            '/expenses',
            report({ unitId: headOffice, amount: '7777.00', allowDuplicate: true }),
          )
        ).status,
      ).toBe(201);
      expect(
        (
          await admin.post(
            '/expenses',
            report({ unitId: headOffice, amount: '7777.00', date: addDays(today, -20) }),
          )
        ).status,
      ).toBe(201);
    });
  });

  describe('expense categories', () => {
    it('are listed for everyone by kind of unit, and changed by the Admin only', async () => {
      const forStore = (await attendant.get('/expenses/categories?unitType=STORE')).body as {
        items: { id: string }[];
      };
      expect(forStore.items.map((c) => c.id)).toContain(transport);
      expect(forStore.items.map((c) => c.id)).not.toContain(farmOnly);
      expect(
        (await ops.post('/expenses/categories', { name: 'Nope', unitTypes: ['FARM'] })).status,
      ).toBe(403);
      expect(
        (await akure.post('/expenses/categories', { name: 'Nope', unitTypes: ['FARM'] })).status,
      ).toBe(403);
      expect(
        (
          await admin.post('/expenses/categories', {
            name: `Transport ${tag}`,
            unitTypes: ['FARM'],
          })
        ).status,
      ).toBe(409);
      const off = await admin.patch(`/expenses/categories/${farmOnly}`, { isActive: false });
      expect(off.status).toBe(200);
      expect((await akure.post('/expenses', report({ categoryId: farmOnly }))).status).toBe(404);
      await admin.patch(`/expenses/categories/${farmOnly}`, { isActive: true });
    });
  });

  // ================================================================================================ harvests

  describe('harvests', () => {
    it('are recorded on a growing crop; the first one starts the harvesting stage', async () => {
      const { cycle } = await growing();
      const r = await akure.post(`/crop-cycles/${cycle}/harvests`, {
        date: today,
        marketableQty: '100',
        wasteQty: '5',
        plantMortality: 12,
        notes: 'First pick',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        marketableQty: '100',
        wasteQty: '5',
        allocated: '0.000',
        remaining: '100.000',
        cropName: `Maize ${tag}`,
        farmName: 'Akure farm',
      });
      expect((r.body as { number: string }).number).toMatch(
        new RegExp(`^HRV-${today.slice(0, 4)}-\\d{6}$`),
      );
      expect(((await akure.get(`/crop-cycles/${cycle}`)).body as { status: string }).status).toBe(
        'HARVESTING',
      );
      expect(moneyKeys(r.body)).toEqual([]);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'HARVEST_RECORDED', entityId: id(r) } }),
      ).toBe(1);
    });

    it('are refused when the crop is not growing, in the future, before the start, empty, or at another farm', async () => {
      const { cycle } = await growing();
      const p = await ops.post(`/farms/${akureFarm}/plots`, { code: code(), areaM2: '100' });
      const planned = id(
        await akure.post('/crop-cycles', { plotId: id(p), cropId: maize, startDate: today }),
      );
      expect(
        (await akure.post(`/crop-cycles/${planned}/harvests`, { date: today, marketableQty: '10' }))
          .status,
      ).toBe(409);
      expect(
        (
          await akure.post(`/crop-cycles/${cycle}/harvests`, {
            date: addDays(today, 1),
            marketableQty: '10',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await akure.post(`/crop-cycles/${cycle}/harvests`, {
            date: addDays(today, -60),
            marketableQty: '10',
          })
        ).status,
      ).toBe(400);
      expect(
        (await akure.post(`/crop-cycles/${cycle}/harvests`, { date: today, marketableQty: '0' }))
          .status,
      ).toBe(400);
      expect(
        (
          await akure.post(`/crop-cycles/${cycle}/harvests`, {
            date: today,
            marketableQty: '10',
            cost: '1',
          })
        ).status,
      ).toBe(400);
      expect(
        (await ibadan.post(`/crop-cycles/${cycle}/harvests`, { date: today, marketableQty: '10' }))
          .status,
      ).toBe(404);
      for (const who of [attendant, supply])
        expect(
          (await who.post(`/crop-cycles/${cycle}/harvests`, { date: today, marketableQty: '10' }))
            .status,
        ).toBe(403);
      // all waste is a harvest too
      expect(
        (
          await akure.post(`/crop-cycles/${cycle}/harvests`, {
            date: today,
            marketableQty: '0',
            wasteQty: '4',
          })
        ).status,
      ).toBe(201);
    });
  });

  describe('sharing out a harvest', () => {
    let cycle: string;
    let harvest: string;
    let storeAlloc: string;
    let storeTransfer: string;
    let supplyAlloc: string;
    let saleAlloc: Body;

    beforeAll(async () => {
      cycle = (await growing()).cycle;
      // what the cycle has cost: an approved expense of 1,980.00 and 2 litres of spray at 10.00 a litre
      await approvedExpense(cycle, '1980.00');
      const tr = await akure.post(`/crop-cycles/${cycle}/treatments`, {
        kind: 'INSECTICIDE',
        productId: sprayProduct.id,
        qtyUsedBase: '2',
        appliedDate: today,
      });
      expect(tr.status, JSON.stringify(tr.body)).toBe(201);
      // a report still waiting, and one rejected, count for nothing
      await akure.post('/expenses', report({ cropCycleId: cycle }));
      const h = await akure.post(`/crop-cycles/${cycle}/harvests`, {
        date: today,
        marketableQty: '100',
      });
      harvest = id(h);
    });

    it('produce to a store becomes a transfer at the running production cost; a farm manager never sees the cost', async () => {
      const r = await akure.post(`/harvests/${harvest}/allocations`, {
        destination: 'STORE',
        qty: '40',
        locationId: cathedral,
        productId: produce.id,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const view = r.body as {
        remaining: string;
        allocated: string;
        allocations: {
          id: string;
          transferId: string;
          transferStatus: string;
          destination: string;
        }[];
      };
      expect(view).toMatchObject({ allocated: '40.000', remaining: '60.000' });
      expect(view.allocations[0]).toMatchObject({
        destination: 'STORE',
        transferStatus: 'DISPATCHED',
      });
      storeAlloc = view.allocations[0]!.id;
      storeTransfer = view.allocations[0]!.transferId;
      expect(moneyKeys(r.body)).toEqual([]);
      // The cycle says where its harvest went, in kilograms only.
      const cyc = (await akure.get(`/crop-cycles/${cycle}`)).body as Record<string, unknown>;
      expect(cyc.sharedOut).toEqual({
        STORE: '40.000',
        SUPPLY: '0.000',
        DIRECT_SALE: '0.000',
        WASTE: '0.000',
      });
      expect(moneyKeys(cyc)).toEqual([]);
      // 1,980.00 + 20.00 over 100 kg is 20.0000 a kilogram, so 40 kg is worth 800.00
      const seen = (await admin.get(`/harvests/${harvest}`)).body as {
        allocations: { unitCost: string; costPending: boolean; value: string }[];
      };
      expect(seen.allocations[0]).toMatchObject({
        unitCost: '20',
        costPending: false,
        value: '800.00',
      });
      const tx = await t.prisma.transfer.findUniqueOrThrow({
        where: { id: storeTransfer },
        include: { lines: true },
      });
      expect(tx).toMatchObject({
        kind: 'HARVEST_TO_STORE',
        status: 'DISPATCHED',
        harvestId: harvest,
        fromLocationId: akureStore,
        toLocationId: cathedral,
      });
      expect(tx.lines[0]!.qtySent?.toString()).toBe('40');
      expect(tx.lines[0]!.unitCost?.toString()).toBe('20');
      // no farm stock moved: the produce enters at the store when it is received
      expect(
        await t.prisma.stockMovement.count({
          where: { refType: 'Transfer', refId: storeTransfer },
        }),
      ).toBe(0);
    });

    it('the store receives it as a harvest-in at that cost; a short delivery needs no loss approval', async () => {
      const before = await ledgerSum(t, produce.id, cathedral);
      const r = await receive(attendant, storeTransfer, { receiveAll: true });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const move = await t.prisma.stockMovement.findFirstOrThrow({
        where: { refType: 'Transfer', refId: storeTransfer },
      });
      expect(move).toMatchObject({ type: 'HARVEST_IN', locationId: cathedral });
      expect(move.qty.toString()).toBe('40');
      expect(move.unitCost.toString()).toBe('20');
      expect(Number(await ledgerSum(t, produce.id, cathedral)) - Number(before)).toBe(40);
      // after receipt its cost can no longer change
      const late = await ops.patch(`/harvest-allocations/${storeAlloc}/cost`, {
        unitCost: '25',
        reason: 'Late',
      });
      expect(late.status).toBe(409);

      // a second load that arrives short
      const more = await akure.post(`/harvests/${harvest}/allocations`, {
        destination: 'STORE',
        qty: '10',
        locationId: cathedral,
        productId: produce.id,
      });
      const alloc2 = (more.body as { allocations: { transferId: string }[] }).allocations[1]!;
      const detail = await t.prisma.transfer.findUniqueOrThrow({
        where: { id: alloc2.transferId },
        include: { lines: true },
      });
      const short = await receive(attendant, alloc2.transferId, {
        lines: [
          { lineId: detail.lines[0]!.id, qtyReceived: '8', discrepancyNote: 'Spoiled on the way' },
        ],
      });
      expect(short.status, JSON.stringify(short.body)).toBe(200);
      expect(
        await t.prisma.approvalRequest.count({
          where: { entityType: 'Transfer', entityId: alloc2.transferId },
        }),
      ).toBe(0);
      const moves = await t.prisma.stockMovement.findMany({
        where: { refType: 'Transfer', refId: alloc2.transferId },
      });
      expect(moves.map((m) => m.type)).toEqual(['HARVEST_IN']);
      expect(moves[0]!.qty.toString()).toBe('8');
    });

    it('produce to supply, a direct sale and waste are recorded; never more than was harvested', async () => {
      // 100 harvested, 50 shared so far
      const s = await akure.post(`/harvests/${harvest}/allocations`, {
        destination: 'SUPPLY',
        qty: '20',
      });
      expect(s.status, JSON.stringify(s.body)).toBe(201);
      supplyAlloc = (
        s.body as { allocations: { id: string; destination: string }[] }
      ).allocations.find((a) => a.destination === 'SUPPLY')!.id;
      const d = await akure.post(`/harvests/${harvest}/allocations`, {
        destination: 'DIRECT_SALE',
        qty: '15',
        buyerName: 'Mama Tolu',
        marketDestination: 'Akure market',
        agentName: 'Ade',
      });
      expect(d.status, JSON.stringify(d.body)).toBe(201);
      saleAlloc = (d.body as { allocations: Body[] }).allocations.find(
        (a) => a.destination === 'DIRECT_SALE',
      )!;
      expect(saleAlloc.farmSaleId).toBeTruthy();
      const sale = await t.prisma.farmSale.findUniqueOrThrow({
        where: { id: saleAlloc.farmSaleId as string },
      });
      expect(sale).toMatchObject({
        status: 'RECORDED',
        buyerName: 'Mama Tolu',
        farmId: akureFarm,
        harvestId: harvest,
      });
      expect(sale.qtySold.toString()).toBe('15');
      expect(sale.unitPrice).toBeNull();
      // produce for supply can be costed by hand until a supply order takes it
      const sc = await ops.patch(`/harvest-allocations/${supplyAlloc}/cost`, {
        unitCost: '21',
        reason: 'Includes packing',
      });
      expect(sc.status, JSON.stringify(sc.body)).toBe(200);
      expect(
        (sc.body as { allocations: { id: string; unitCost: string }[] }).allocations.find(
          (a) => a.id === supplyAlloc,
        )!.unitCost,
      ).toBe('21');
      expect(
        (
          await ops.patch(`/harvest-allocations/${saleAlloc.id as string}/cost`, {
            unitCost: '1',
            reason: 'x',
          })
        ).status,
      ).toBe(409); // a sale or waste has no cost to set
      const over = await akure.post(`/harvests/${harvest}/allocations`, {
        destination: 'WASTE',
        qty: '16',
      });
      expect(over.status).toBe(400);
      expect(JSON.stringify(over.body)).toContain('15');
      const w = await akure.post(`/harvests/${harvest}/allocations`, {
        destination: 'WASTE',
        qty: '15',
      });
      expect(w.status, JSON.stringify(w.body)).toBe(201);
      expect(w.body).toMatchObject({ allocated: '100.000', remaining: '0.000' });
      expect(
        (await akure.post(`/harvests/${harvest}/allocations`, { destination: 'WASTE', qty: '1' }))
          .status,
      ).toBe(400);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'HARVEST_ALLOCATED', entityId: harvest },
        }),
      ).toBe(5);
    });

    it('is refused when the details do not fit the destination, or by someone else', async () => {
      const { cycle: c2 } = await growing();
      const h = id(
        await akure.post(`/crop-cycles/${c2}/harvests`, { date: today, marketableQty: '50' }),
      );
      const bad: [string, Body][] = [
        ['a store with no item', { destination: 'STORE', qty: '5', locationId: cathedral }],
        ['a store with no store', { destination: 'STORE', qty: '5', productId: produce.id }],
        [
          'a farm as the store',
          { destination: 'STORE', qty: '5', locationId: akureStore, productId: produce.id },
        ],
        [
          'an item that is not produce',
          { destination: 'STORE', qty: '5', locationId: cathedral, productId: sprayProduct.id },
        ],
        ['a sale with no buyer', { destination: 'DIRECT_SALE', qty: '5' }],
        ['a buyer on waste', { destination: 'WASTE', qty: '5', buyerName: 'x' }],
        ['a store on supply', { destination: 'SUPPLY', qty: '5', locationId: cathedral }],
        ['zero', { destination: 'WASTE', qty: '0' }],
        ['a cost', { destination: 'WASTE', qty: '1', unitCost: '5' }],
      ];
      for (const [why, body] of bad)
        expect((await akure.post(`/harvests/${h}/allocations`, body)).status, why).toBe(400);
      expect(
        (await ibadan.post(`/harvests/${h}/allocations`, { destination: 'WASTE', qty: '5' }))
          .status,
      ).toBe(404);
      for (const who of [attendant, supply])
        expect(
          (await who.post(`/harvests/${h}/allocations`, { destination: 'WASTE', qty: '5' })).status,
        ).toBe(403);
      expect(
        ((await akure.get(`/harvests/${h}`)).body as { allocations: unknown[] }).allocations,
      ).toHaveLength(0);
    });

    it('nothing is revalued: a later harvest is costed at the new running figure, the earlier ones keep theirs', async () => {
      await approvedExpense(cycle, '2000.00'); // the cycle now costs 3,980.00 + 20.00 = 4,000.00
      const h2 = await akure.post(`/crop-cycles/${cycle}/harvests`, {
        date: today,
        marketableQty: '100',
      });
      const r = await akure.post(`/harvests/${id(h2)}/allocations`, {
        destination: 'SUPPLY',
        qty: '10',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      // 4,000.00 over the 200 kg harvested so far is 20.0000 again; add cost to see it move
      const a = (
        (await admin.get(`/harvests/${id(h2)}`)).body as { allocations: { unitCost: string }[] }
      ).allocations[0]!;
      expect(a.unitCost).toBe('20');
      await approvedExpense(cycle, '1000.00'); // 5,000.00 over 200 kg is 25
      const h3 = await akure.post(`/crop-cycles/${cycle}/harvests`, {
        date: today,
        marketableQty: '0',
        wasteQty: '1',
      });
      expect(h3.status).toBe(201);
      const r3 = await akure.post(`/harvests/${id(h2)}/allocations`, {
        destination: 'SUPPLY',
        qty: '10',
      });
      const second = (r3.body as { allocations: { id: string }[] }).allocations[1]!;
      const seen = (
        (await admin.get(`/harvests/${id(h2)}`)).body as {
          allocations: { id: string; unitCost: string }[];
        }
      ).allocations;
      expect(seen[0]!.unitCost).toBe('20');
      expect(seen.find((x) => x.id === second.id)!.unitCost).toBe('25');
      // the first harvest's allocations were not touched
      const first = (
        (await admin.get(`/harvests/${harvest}`)).body as {
          allocations: { id: string; unitCost: string | null }[];
        }
      ).allocations;
      expect(first.find((x) => x.id === storeAlloc)!.unitCost).toBe('20');
    });

    it('with no cost recorded yet it is flagged, and the Admin or Operations Manager can set it before it is received', async () => {
      const { cycle: c3 } = await growing();
      const h = id(
        await akure.post(`/crop-cycles/${c3}/harvests`, { date: today, marketableQty: '30' }),
      );
      const r = await akure.post(`/harvests/${h}/allocations`, {
        destination: 'STORE',
        qty: '30',
        locationId: cathedral,
        productId: produce.id,
      });
      const alloc = (r.body as { allocations: { id: string; transferId: string }[] })
        .allocations[0]!;
      const seen = ((await ops.get(`/harvests/${h}`)).body as { allocations: Body[] })
        .allocations[0]!;
      expect(seen).toMatchObject({ unitCost: '0', costPending: true });
      expect(JSON.stringify((await akure.get(`/harvests/${h}`)).body)).not.toContain('costPending');
      const body = { unitCost: '18.5', reason: 'Costed by hand' };
      expect((await akure.patch(`/harvest-allocations/${alloc.id}/cost`, body)).status).toBe(403);
      expect((await attendant.patch(`/harvest-allocations/${alloc.id}/cost`, body)).status).toBe(
        403,
      );
      expect(
        (await ops.patch(`/harvest-allocations/${alloc.id}/cost`, { unitCost: '18.5' })).status,
      ).toBe(400);
      const ok = await ops.patch(`/harvest-allocations/${alloc.id}/cost`, body);
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      const after = (ok.body as { allocations: Body[] }).allocations[0]!;
      expect(after).toMatchObject({ unitCost: '18.5', costPending: false, value: '555.00' });
      const line = await t.prisma.transferLine.findFirstOrThrow({
        where: { transferId: alloc.transferId },
      });
      expect(line.unitCost?.toString()).toBe('18.5');
      await receive(attendant, alloc.transferId, { receiveAll: true });
      const mv = await t.prisma.stockMovement.findFirstOrThrow({
        where: { refType: 'Transfer', refId: alloc.transferId },
      });
      expect(mv.unitCost.toString()).toBe('18.5');
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'HARVEST_ALLOCATION_COST_SET', entityId: alloc.id },
        }),
      ).toBe(1);
    });

    it('a crop cycle’s cost, income and profit are for the Admin and Operations Manager only', async () => {
      // price the direct sale: 15 kg at 500.00, agent 750.00, transport 250.00
      const priced = await ops.post(`/farm-sales/${saleAlloc.farmSaleId as string}/price`, {
        unitPrice: '500.00',
        agentFee: '750.00',
        logisticsCost: '250.00',
      });
      expect(priced.status, JSON.stringify(priced.body)).toBe(200);
      for (const who of [akure, attendant, supply])
        expect((await who.get(`/crop-cycles/${cycle}/money`)).status).toBe(403);
      expect((await ibadan.get(`/crop-cycles/${cycle}/money`)).status).toBe(403);
      const m = await ops.get(`/crop-cycles/${cycle}/money`);
      expect(m.status, JSON.stringify(m.body)).toBe(200);
      const money = m.body as {
        cost: { expenses: string; stockUse: string; total: string };
        income: { salesNet: string; transferredAtCost: string; total: string };
        result: { cost: string; income: string; profit: string };
      };
      // approved expenses 1,980 + 2,000 + 1,000, and 2 litres of spray at 10.00
      expect(money.cost).toEqual({ expenses: '4980.00', stockUse: '20.00', total: '5000.00' });
      // sold 15 kg for 7,500.00 less 1,000.00; moved at cost: 40 kg and 10 kg to stores and 20 + 10 + 10 kg to supply
      expect(money.income.salesNet).toBe('6500.00');
      expect(Number(money.income.transferredAtCost)).toBeGreaterThan(0);
      expect(Number(money.result.profit)).toBeCloseTo(
        Number(money.result.income) - Number(money.result.cost),
        2,
      );
      expect(money.result.cost).toBe('5000.00');
    });

    it('dates sharing out by its own day, never before the harvest or in the future (docs/13 #14)', async () => {
      const { cycle: c } = await growing();
      const h = await akure.post(`/crop-cycles/${c}/harvests`, {
        date: addDays(today, -3),
        marketableQty: '30',
      });
      expect(h.status, JSON.stringify(h.body)).toBe(201);
      const share = (body: Body) =>
        akure.post(`/harvests/${id(h)}/allocations`, { destination: 'WASTE', qty: '1', ...body });

      const early = await share({ date: addDays(today, -4) });
      expect(early.status).toBe(400);
      expect(JSON.stringify(early.body)).toMatch(/before the harvest/);
      expect((await share({ date: addDays(today, 1) })).status).toBe(400);

      const later = await share({ destination: 'SUPPLY', date: addDays(today, -1) });
      expect(later.status, JSON.stringify(later.body)).toBe(201);
      const plain = await share({});
      expect(plain.status, JSON.stringify(plain.body)).toBe(201);
      const dates = (plain.body as { allocations: { destination: string; date: string }[] })
        .allocations;
      expect(dates.map((a) => [a.destination, a.date])).toEqual([
        ['SUPPLY', addDays(today, -1)],
        ['WASTE', today],
      ]);
    });
  });

  // ================================================================================================ inputs used

  describe('inputs used on the farm (docs/13 #1)', () => {
    const month = today.slice(0, 7);
    const akurePnl = async () => {
      const res = await ops.get(`/finance/pnl/units?month=${month}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const units = (
        res.body as {
          units: {
            name: string;
            inputsUsed: string;
            inputsNotLinkedToCycle: string;
            operatingResult: string;
          }[];
        }
      ).units;
      return units.find((u) => u.name.toLowerCase().includes('akure'))!;
    };

    it('charges a treatment, and stock used with no crop cycle, to the farm P&L; the farm manager sees none of it', async () => {
      const before = await akurePnl();
      const { cycle } = await growing();
      // 3 litres sprayed on a crop cycle at ₦10 a litre: ₦30, linked to the cycle.
      const tr = await akure.post(`/crop-cycles/${cycle}/treatments`, {
        kind: 'INSECTICIDE',
        productId: sprayProduct.id,
        qtyUsedBase: '3',
        appliedDate: today,
      });
      expect(tr.status, JSON.stringify(tr.body)).toBe(201);
      // 2 litres used with no record of where: ₦20, charged to the farm all the same.
      await t.prisma.$transaction((tx) =>
        t.app.get(InventoryService).issue(tx, {
          type: 'FARM_USE',
          productId: sprayProduct.id,
          locationId: akureStore,
          qty: '2',
          refType: 'Test',
          refId: `loose-${tag}`,
          createdById: adminId,
        }),
      );
      const after = await akurePnl();
      expect(Number(after.inputsUsed) - Number(before.inputsUsed)).toBe(50);
      expect(Number(after.inputsNotLinkedToCycle) - Number(before.inputsNotLinkedToCycle)).toBe(20);
      expect(Number(before.operatingResult) - Number(after.operatingResult)).toBe(50);

      const cons = await admin.get(`/finance/pnl/consolidated?month=${month}`);
      expect(cons.body.consolidated.reconciliation.ok).toBe(true);
      expect(Number(cons.body.consolidated.inputsUsed)).toBeGreaterThanOrEqual(50);

      expect((await akure.get(`/finance/pnl/units?month=${month}`)).status).toBe(403);
    });
  });

  // ================================================================================================ true-up (D32)

  describe('true-up at cycle close (D32, docs/13 #9)', () => {
    it('re-values what went to supply at the final cost, between the farm and supply, and the company total holds', async () => {
      const month = today.slice(0, 7);
      const { cycle } = await growing();
      await approvedExpense(cycle, '10000.00');
      const h = await akure.post(`/crop-cycles/${cycle}/harvests`, {
        date: today,
        marketableQty: '100',
      });
      // ₦10,000 over 100 kg: ₦100/kg. 60 kg to supply at ₦100.
      const s = await akure.post(`/harvests/${id(h)}/allocations`, {
        destination: 'SUPPLY',
        qty: '60',
      });
      expect(s.status, JSON.stringify(s.body)).toBe(201);
      // A late ₦5,000 bill: the final cost is ₦15,000 / 100 kg = ₦150/kg. 60 kg × ₦50 = ₦3,000 to true up.
      await approvedExpense(cycle, '5000.00');
      const pnl = async () =>
        (await admin.get(`/finance/pnl/units?month=${month}`)).body.units as {
          code: string;
          trueUpRecovered: string;
          trueUpCost: string;
        }[];
      const before = await pnl();
      const cons = async () =>
        (await admin.get(`/finance/pnl/consolidated?month=${month}`)).body.consolidated;
      const consBefore = await cons();

      const c = (await akure.get(`/crop-cycles/${cycle}`)).body as { version: number };
      const closed = await akure.post(`/crop-cycles/${cycle}/status`, {
        version: c.version,
        status: 'CLOSED',
      });
      expect(closed.status, JSON.stringify(closed.body)).toBe(200);
      const rows = await t.prisma.cycleTrueUp.findMany({ where: { cropCycleId: cycle } });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.amount.toFixed(2)).toBe('3000.00');
      expect(rows[0]!.finalUnitCost.toFixed(4)).toBe('150.0000');

      const after = await pnl();
      const byCode = (list: typeof after, code: string) => list.find((u) => u.code === code)!;
      expect(
        Number(byCode(after, 'AKURE_FARM').trueUpRecovered) -
          Number(byCode(before, 'AKURE_FARM').trueUpRecovered),
      ).toBe(3000);
      expect(
        Number(byCode(after, 'SUPPLY').trueUpCost) - Number(byCode(before, 'SUPPLY').trueUpCost),
      ).toBe(3000);
      const consAfter = await cons();
      expect(consAfter.operatingResult).toBe(consBefore.operatingResult);
      expect(consAfter.reconciliation.ok).toBe(true);

      // Money flow (docs/13 C6), the Admin only (D30): produce from the farm to supply, with the share-out and the
      // true-up behind it.
      expect((await ops.get(`/finance/money-flow?month=${month}`)).status).toBe(403);
      const flow = await admin.get(`/finance/money-flow?month=${month}`);
      expect(flow.status, JSON.stringify(flow.body)).toBe(200);
      const produce = (
        flow.body.flows as {
          kind: string;
          fromUnitName: string;
          toUnitName: string;
          documents: { type: string; number: string; amount: string }[];
        }[]
      ).find(
        (f) => f.kind === 'PRODUCE_FROM_FARM' && f.toUnitName.toLowerCase().includes('supply'),
      )!;
      expect(produce.fromUnitName.toLowerCase()).toContain('akure');
      expect(produce.documents).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'Harvest',
            number: (h.body as { number: string }).number,
          }),
          expect.objectContaining({ type: 'CropCycleTrueUp', amount: '3000.00' }),
        ]),
      );
      expect(flow.body.units.length).toBeGreaterThan(0);
    });
  });

  // ================================================================================================ farm sales

  describe('farm sales', () => {
    /** A fresh harvest at Akure with this many kilograms to sell from. */
    const harvestOf = async (kg: string) => {
      const { cycle } = await growing();
      const h = await akure.post(`/crop-cycles/${cycle}/harvests`, {
        date: today,
        marketableQty: kg,
      });
      expect(h.status, JSON.stringify(h.body)).toBe(201);
      return id(h);
    };

    it('are recorded by the farm manager from a harvest without a price, and priced by the Admin or Operations Manager', async () => {
      const harvestId = await harvestOf('20');
      const r = await akure.post('/farm-sales', {
        farmId: akureFarm,
        harvestId,
        date: today,
        qtySold: '12.5',
        buyerName: 'Chief Bola',
        marketDestination: 'Ondo market',
        agentName: 'Sade',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        status: 'RECORDED',
        qtySold: '12.5',
        farmName: 'Akure farm',
        fromHarvest: true,
      });
      expect((r.body as { number: string }).number).toMatch(
        new RegExp(`^FS-${today.slice(0, 4)}-\\d{6}$`),
      );
      expect(moneyKeys(r.body)).toEqual([]);
      const body = { unitPrice: '400.00', agentFee: '500.00', logisticsCost: '300.00' };
      for (const who of [akure, attendant, supply])
        expect((await who.post(`/farm-sales/${id(r)}/price`, body)).status).toBe(403);
      const p = await ops.post(`/farm-sales/${id(r)}/price`, body);
      expect(p.status, JSON.stringify(p.body)).toBe(200);
      // 12.5 x 400.00 = 5,000.00, less 500.00 and 300.00
      expect(p.body).toMatchObject({
        status: 'PRICED',
        unitPrice: '400',
        total: '5000',
        net: '4200',
      });
      expect(moneyKeys((await akure.get(`/farm-sales/${id(r)}`)).body)).toEqual([]);
      expect(
        ((await akure.get(`/farm-sales?farmId=${akureFarm}`)).body as { items: unknown[] }).items
          .length,
      ).toBeGreaterThan(0);
      // pricing again corrects it, and is audited with what it was
      const again = await admin.post(`/farm-sales/${id(r)}/price`, { unitPrice: '420.00' });
      expect(again.body).toMatchObject({ total: '5250', net: '5250' });
      expect(
        await t.prisma.auditLog.count({ where: { action: 'FARM_SALE_PRICED', entityId: id(r) } }),
      ).toBe(2);
    });

    it('can be cancelled by the manager before it is priced, afterwards by the Admin or Operations Manager', async () => {
      const mk = () =>
        ops.post('/farm-sales', {
          farmId: akureFarm,
          date: today,
          qtySold: '3',
          buyerName: 'Walk-in',
          reason: 'Sold at the gate before the harvest was recorded',
        });
      const a = await mk();
      expect((await akure.post(`/farm-sales/${id(a)}/cancel`, {})).status).toBe(400);
      const c = await akure.post(`/farm-sales/${id(a)}/cancel`, { reason: 'Entered twice' });
      expect(c.body).toMatchObject({ status: 'CANCELLED' });
      expect((await ops.post(`/farm-sales/${id(a)}/price`, { unitPrice: '1.00' })).status).toBe(
        409,
      );
      const b = await mk();
      await ops.post(`/farm-sales/${id(b)}/price`, { unitPrice: '10.00' });
      expect((await akure.post(`/farm-sales/${id(b)}/cancel`, { reason: 'x' })).status).toBe(403);
      expect(
        (await ops.post(`/farm-sales/${id(b)}/cancel`, { reason: 'Buyer backed out' })).status,
      ).toBe(200);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'FARM_SALE_CANCELLED', entityId: id(b) },
        }),
      ).toBe(1);
    });

    it('a sale from a harvest is checked against what is left; one with no harvest needs the Admin or Ops and a reason (docs/13 #7)', async () => {
      const harvestId = await harvestOf('10');
      const sale = (who: typeof akure, body: Record<string, unknown>) =>
        who.post('/farm-sales', { farmId: akureFarm, date: today, buyerName: 'Iya Sade', ...body });
      expect((await sale(akure, { harvestId, qtySold: '8' })).status).toBe(201);
      const over = await sale(akure, { harvestId, qtySold: '3' });
      expect(over.status).toBe(400);
      expect(JSON.stringify(over.body)).toMatch(/left to share out/);
      // no harvest: the farm manager is sent to choose one; Ops must say why
      const loose = await sale(akure, { qtySold: '2' });
      expect(loose.status).toBe(400);
      expect(JSON.stringify(loose.body)).toMatch(/Choose the harvest/);
      expect((await sale(ops, { qtySold: '2' })).status).toBe(400);
      const withWhy = await sale(ops, { qtySold: '2', reason: 'Old stock sold before go-live' });
      expect(withWhy.status, JSON.stringify(withWhy.body)).toBe(201);
      expect(withWhy.body).toMatchObject({ fromHarvest: false });
      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'FARM_SALE_RECORDED', entityId: id(withWhy) },
      });
      expect(audit.reason).toBe('Old stock sold before go-live');
    });

    it('pricing records what was paid; the rest is invoiced only to an approved customer within their limit (docs/13 #6)', async () => {
      const harvestId = await harvestOf('50');
      const cust = await t.prisma.customer.create({
        data: {
          name: `Bulk buyer ${tag}`,
          phone: `+2348099${tag.replace(/\D/g, '3').padEnd(6, '3').slice(0, 6)}3`,
        },
      });
      const sell = (body: Record<string, unknown>) =>
        akure.post('/farm-sales', {
          farmId: akureFarm,
          harvestId,
          date: today,
          qtySold: '10',
          ...body,
        });
      // 10 kg at ₦500 = ₦5,000: ₦2,000 paid now, ₦3,000 on credit
      const price = { unitPrice: '500.00', amountPaid: '2000.00', paymentMethod: 'TRANSFER' };
      const walkIn = await sell({ buyerName: 'Walk-in' });
      const refused = await ops.post(`/farm-sales/${id(walkIn)}/price`, price);
      expect(refused.status).toBe(400);
      expect(JSON.stringify(refused.body)).toMatch(/registered customer/);
      const credit = await sell({ customerId: cust.id });
      expect((await ops.post(`/farm-sales/${id(credit)}/price`, price)).status).toBe(403); // not approved for credit
      await t.prisma.customer.update({
        where: { id: cust.id },
        data: { creditStatus: 'APPROVED', creditLimit: '10000' },
      });
      const p = await ops.post(`/farm-sales/${id(credit)}/price`, price);
      expect(p.status, JSON.stringify(p.body)).toBe(200);
      expect(p.body).toMatchObject({
        status: 'PRICED',
        amountPaid: '2000',
        paymentMethod: 'TRANSFER',
        invoiceStatus: 'ISSUED',
        invoiceBalance: '3000.00',
      });
      const inv = await t.prisma.invoice.findUniqueOrThrow({ where: { farmSaleId: id(credit) } });
      expect(inv).toMatchObject({ source: 'FARM_SALE', customerId: cust.id });
      expect(inv.amount.toFixed(2)).toBe('3000.00');
      // once invoiced, the price cannot change; the farm manager sees none of the money
      expect(
        (await ops.post(`/farm-sales/${id(credit)}/price`, { unitPrice: '600.00' })).status,
      ).toBe(409);
      expect(moneyKeys((await akure.get(`/farm-sales/${id(credit)}`)).body)).toEqual([]);
      // over the limit is refused
      const big = await sell({ customerId: cust.id, qtySold: '30' });
      expect(
        (await ops.post(`/farm-sales/${id(big)}/price`, { unitPrice: '500.00', amountPaid: '0' }))
          .status,
      ).toBe(409);
      // what was paid at the sale counts as the farm's cash
      const unit = (await t.prisma.farm.findUniqueOrThrow({ where: { id: akureFarm } })).unitId;
      const cash = (await admin.get(`/finance/revenue?month=${today.slice(0, 7)}`)).body
        .cashCollected;
      expect(Number(cash.byUnit[unit] ?? 0)).toBeGreaterThanOrEqual(2000);
    });

    it('are refused without a buyer, in the future, or at another farm; a sale from a harvest cannot be cancelled alone', async () => {
      const ok = {
        farmId: akureFarm,
        date: today,
        qtySold: '3',
        buyerName: 'Walk-in',
        reason: 'Sold before the harvest was recorded',
      };
      expect((await akure.post('/farm-sales', { ...ok, buyerName: undefined })).status).toBe(400);
      expect((await akure.post('/farm-sales', { ...ok, date: addDays(today, 1) })).status).toBe(
        400,
      );
      expect((await akure.post('/farm-sales', { ...ok, qtySold: '0' })).status).toBe(400);
      expect((await akure.post('/farm-sales', { ...ok, unitPrice: '5' })).status).toBe(400);
      expect((await ibadan.post('/farm-sales', ok)).status).toBe(404);
      for (const who of [attendant, supply])
        expect((await who.post('/farm-sales', ok)).status).toBe(403);
      const linked = await t.prisma.farmSale.findFirstOrThrow({
        where: { harvestId: { not: null } },
      });
      expect((await akure.post(`/farm-sales/${linked.id}/cancel`, { reason: 'x' })).status).toBe(
        409,
      );
      expect((await ibadan.get(`/farm-sales/${linked.id}`)).status).toBe(404);
    });
  });
});
