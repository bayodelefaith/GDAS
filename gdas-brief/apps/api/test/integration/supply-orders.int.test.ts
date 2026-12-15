import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { startTestApp, type TestApp } from '../helpers/harness';
import { mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
type Body = Record<string, unknown>;
const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const MONEY = /cost|price|amount|profit|margin|revenue|income|fee|paymentStatus|account|estimate/i;
const moneyKeys = (v: unknown, path = ''): string[] =>
  Array.isArray(v)
    ? v.flatMap((x, i) => moneyKeys(x, `${path}[${i}]`))
    : v && typeof v === 'object'
      ? Object.entries(v).flatMap(([k, x]) =>
          MONEY.test(k) ? [`${path}.${k}`] : moneyKeys(x, `${path}.${k}`),
        )
      : [];

interface Order {
  id: string;
  version: number;
  status: string;
  lines: {
    id: string;
    qtyRequestedKg: string;
    qtySourcedKg: string;
    sourcings: {
      id: string;
      goodKg: string;
      sourceName: string;
      sourceType: string;
      harvestId: string | null;
    }[];
  }[];
  creditCheck?: string | null;
}

/**
 * Phase 5, slice 5a: supply sources, supply orders with the credit check, sourcing (external sources and produce a farm set aside
 * for supply) and the purchase prices only the Admin and Operations Manager enter. Made-up content.
 */
describe('supply sources, orders and sourcing', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let officer: Client;
  let akure: Client;
  let attendant: Client;
  const tag = randomBytes(2).toString('hex');
  const today = businessDate();
  let seq = 0;
  const code = () => `S${tag}-${(seq += 1)}`.toUpperCase();
  let tomatoes: { id: string };
  let peppers: { id: string };
  let notProduce: { id: string };
  let buyer: string; // approved, large limit
  let smallBuyer: string; // approved, tiny limit
  let pausedBuyer: string;
  let cashBuyer: string;
  let notABuyer: string;
  let cathedral: string;
  let akureStore: string;
  let akureFarm: string;
  let maize: string;
  let farmSource: string;

  const id = (r: { body: unknown }) => (r.body as { id: string }).id;
  const body = (r: { body: unknown }) => r.body as Order;
  const order = async (over: Body = {}, who: Client = officer) => {
    const r = await who.post('/supply-orders', {
      destinationType: 'EXTERNAL_BUYER',
      customerId: buyer,
      lines: [{ productId: tomatoes.id, qtyRequestedKg: '100' }],
      ...over,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return body(r);
  };
  const source = async (name = `Source ${tag} ${code()}`) => {
    const r = await officer.post('/supply-sources', {
      name,
      location: 'Mile 12',
      produceSupplied: 'Tomatoes',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return id(r);
  };
  const collect = (o: Order, sourceId: string, over: Body = {}, who: Client = officer, line = 0) =>
    who.post(`/supply-orders/${o.id}/lines/${o.lines[line]!.id}/sourcings`, {
      sourceId,
      collectedAt: today,
      qtyCollectedKg: '60',
      wasteAtPickupKg: '5',
      ...over,
    });

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    officer = await t.as(
      await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
    );
    akure = await t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }));
    attendant = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    tomatoes = await mkProduct(t, {
      name: `Tomatoes ${tag}`,
      type: 'PRODUCE',
      baseUom: 'KG',
      allowDecimalQty: true,
    });
    peppers = await mkProduct(t, {
      name: `Peppers ${tag}`,
      type: 'PRODUCE',
      baseUom: 'KG',
      allowDecimalQty: true,
    });
    notProduce = await mkProduct(t, { name: `Spray ${tag}`, kind: 'AGROCHEMICAL' });
    await t.prisma.productPrice.create({
      data: {
        productId: tomatoes.id,
        sellingPrice: '600',
        effectiveFrom: new Date('2026-01-01'),
        setById: a.id,
      },
    });
    const customer = (name: string, over: Body) =>
      t.prisma.customer
        .create({ data: { name: `${name} ${tag}`, isSupplyBuyer: true, ...over } as never })
        .then((c) => c.id);
    buyer = await customer('Big hotel', { creditStatus: 'APPROVED', creditLimit: '10000000' });
    smallBuyer = await customer('Small shop', { creditStatus: 'APPROVED', creditLimit: '1000' });
    pausedBuyer = await customer('Paused school', {
      creditStatus: 'PAUSED',
      creditLimit: '10000000',
    });
    cashBuyer = await customer('Cash trader', { creditStatus: 'CASH_ONLY' });
    notABuyer = await customer('Farmer', { isSupplyBuyer: false });
    cathedral = (await t.prisma.location.findUniqueOrThrow({ where: { code: 'LOC-CAT' } })).id;
    const farms = (await admin.get('/farms')).body as {
      items: { name: string; locationId: string }[];
    };
    akureStore = farms.items.find((f) => f.name === 'Akure farm')!.locationId;
    akureFarm = (farms as unknown as { items: { id: string; name: string }[] }).items.find(
      (f) => f.name === 'Akure farm',
    )!.id;
    maize = id(await admin.post('/advisory/crops', { name: `Maize ${tag}` }));
    const farm = await t.prisma.farm.findFirstOrThrow({ where: { locationId: akureStore } });
    farmSource = (
      await t.prisma.supplySource.findFirstOrThrow({
        where: { type: 'OWN_FARM', unitId: farm.unitId },
      })
    ).id;
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('sources', () => {
    it('the farms are sources already; the supply officer adds external ones, and only the Admin or Operations Manager adds bank details', async () => {
      const list = (await officer.get('/supply-sources?type=OWN_FARM')).body as {
        items: { name: string }[];
      };
      expect(list.items.map((s) => s.name).sort()).toEqual(
        expect.arrayContaining(['Akure farm', 'Ibadan farm']),
      );
      const name = `Mile 12 trader ${tag}`;
      const r = await officer.post('/supply-sources', {
        name,
        phone: '08030000000',
        location: 'Mile 12',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({ type: 'EXTERNAL', isActive: true, name });
      expect(
        (await officer.post('/supply-sources', { name: `X ${tag}`, bankName: 'GTB' })).status,
      ).toBe(403);
      expect((await officer.post('/supply-sources', { name })).status).toBe(409);
      const bank = await ops.patch(`/supply-sources/${id(r)}`, {
        bankName: 'GTBank',
        bankAccountNo: '0123456789',
        bankAccountName: 'Mile 12 trader',
      });
      expect(bank.status, JSON.stringify(bank.body)).toBe(200);
      expect(bank.body).toMatchObject({ accountNumber: '0123456789' });
      // the officer sees the source but not the account number
      const seen = await officer.get(`/supply-sources/${id(r)}`);
      expect(seen.status).toBe(200);
      expect(JSON.stringify(seen.body)).not.toContain('0123456789');
      expect((seen.body as { accountNumber?: string }).accountNumber).toBeUndefined();
      expect((await officer.patch(`/supply-sources/${id(r)}`, { bankName: 'Other' })).status).toBe(
        403,
      );
      expect(
        (await officer.patch(`/supply-sources/${id(r)}`, { phone: '08099999999' })).status,
      ).toBe(200);
      const stored = await t.prisma.supplySource.findUniqueOrThrow({ where: { id: id(r) } });
      expect(stored.bankAccountNoEnc).not.toContain('0123456789');
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'SUPPLY_SOURCE_UPDATED', entityId: id(r) },
        }),
      ).toBe(2);
    });

    it('a farm cannot be renamed or switched off; others cannot see sources', async () => {
      expect((await ops.patch(`/supply-sources/${farmSource}`, { name: 'Renamed' })).status).toBe(
        409,
      );
      expect((await ops.patch(`/supply-sources/${farmSource}`, { isActive: false })).status).toBe(
        409,
      );
      expect((await attendant.get('/supply-sources')).status).toBe(403);
      expect((await akure.get('/supply-sources')).status).toBe(403);
      expect((await t.http().get('/api/v1/supply-sources')).status).toBe(401);
    });
  });

  describe('orders', () => {
    it('are numbered, start as ordered, and the supply officer sees kilograms and no money', async () => {
      const r = await officer.post('/supply-orders', {
        destinationType: 'EXTERNAL_BUYER',
        customerId: buyer,
        requiredDate: addDays(today, 2),
        deliveryAddress: 'The hotel, GRA',
        instructions: 'Early please',
        lines: [
          { productId: tomatoes.id, qtyRequestedKg: '100' },
          { productId: peppers.id, qtyRequestedKg: '40.5' },
        ],
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        status: 'ORDERED',
        destinationType: 'EXTERNAL_BUYER',
        requiredDate: addDays(today, 2),
        version: 1,
        creditCheck: 'OK',
      });
      expect((r.body as { number: string }).number).toMatch(
        new RegExp(`^SUP-${today.slice(0, 4)}-\\d{6}$`),
      );
      const o = body(r);
      expect(o.lines).toHaveLength(2);
      expect(o.lines.map((l) => l.qtyRequestedKg).sort()).toEqual(['100', '40.5']);
      expect(moneyKeys(r.body)).toEqual([]);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'SUPPLY_ORDER_CREATED', entityId: o.id },
        }),
      ).toBe(1);
      expect(((await officer.get(`/supply-orders/${o.id}`)).body as Order).status).toBe('ORDERED');
      const list = (await officer.get('/supply-orders?status=ORDERED')).body as {
        items: { id: string }[];
      };
      expect(list.items.map((x) => x.id)).toContain(o.id);
    });

    it('an order to our own store names the store and has no buyer', async () => {
      const o = await order({
        destinationType: 'OWN_STORE',
        customerId: undefined,
        destinationLocationId: cathedral,
      });
      expect(o.status).toBe('ORDERED');
      const bad = async (over: Body) =>
        (
          await officer.post('/supply-orders', {
            destinationType: 'OWN_STORE',
            destinationLocationId: cathedral,
            lines: [{ productId: tomatoes.id, qtyRequestedKg: '10' }],
            ...over,
          })
        ).status;
      expect(await bad({ customerId: buyer })).toBe(400);
      expect(await bad({ destinationLocationId: akureStore })).toBe(400); // a farm is not a store
      expect(await bad({ destinationLocationId: undefined })).toBe(400);
    });

    it('is refused for the wrong buyer, produce, dates, fields or role', async () => {
      const lines = [{ productId: tomatoes.id, qtyRequestedKg: '10' }];
      const post = (b: Body, who: Client = officer) => who.post('/supply-orders', b);
      const ext = { destinationType: 'EXTERNAL_BUYER', customerId: buyer, lines };
      expect((await post({ ...ext, customerId: notABuyer })).status).toBe(404);
      expect((await post({ ...ext, customerId: undefined })).status).toBe(400);
      expect(
        (await post({ ...ext, lines: [{ productId: notProduce.id, qtyRequestedKg: '10' }] }))
          .status,
      ).toBe(400);
      expect(
        (await post({ ...ext, lines: [lines[0], { productId: tomatoes.id, qtyRequestedKg: '5' }] }))
          .status,
      ).toBe(400);
      expect((await post({ ...ext, lines: [] })).status).toBe(400);
      expect(
        (await post({ ...ext, lines: [{ productId: tomatoes.id, qtyRequestedKg: '0' }] })).status,
      ).toBe(400);
      expect((await post({ ...ext, requiredDate: addDays(today, -1) })).status).toBe(400);
      expect((await post({ ...ext, price: '5' })).status).toBe(400);
      expect((await post(ext, attendant)).status).toBe(403);
      expect((await post(ext, akure)).status).toBe(403);
      expect((await t.http().get('/api/v1/supply-orders')).status).toBe(401);
    });

    it('a buyer whose credit is on hold needs the Admin; the officer is only told there is a hold', async () => {
      const big = [{ productId: tomatoes.id, qtyRequestedKg: '100' }]; // about 100 x 600 = 60,000.00
      const ext = (customerId: string) => ({
        destinationType: 'EXTERNAL_BUYER',
        customerId,
        lines: big,
      });
      const held = await officer.post('/supply-orders', ext(smallBuyer));
      expect(held.status).toBe(409);
      expect(JSON.stringify(held.body)).toMatch(/credit hold/i);
      expect(JSON.stringify(held.body)).not.toMatch(/[":]60000|₦/);
      const asOps = await ops.post('/supply-orders', ext(smallBuyer));
      expect(asOps.status).toBe(409);
      expect(JSON.stringify(asOps.body)).toContain('60000.00');
      expect(
        (await officer.post('/supply-orders', { ...ext(smallBuyer), overrideCreditHold: true }))
          .status,
      ).toBe(403);
      const forced = await ops.post('/supply-orders', {
        ...ext(smallBuyer),
        overrideCreditHold: true,
      });
      expect(forced.status, JSON.stringify(forced.body)).toBe(201);
      expect(forced.body).toMatchObject({ creditCheck: 'HOLD' });
      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'SUPPLY_ORDER_CREATED', entityId: id(forced) },
      });
      expect(audit.reason).toBe('Credit hold overridden');
      expect((await officer.post('/supply-orders', ext(pausedBuyer))).status).toBe(409);
      // a buyer who pays cash is not held by a credit limit, and a large limit is no problem
      expect((await officer.post('/supply-orders', ext(cashBuyer))).status).toBe(201);
      expect((await officer.post('/supply-orders', ext(buyer))).status).toBe(201);
    });

    it('can be changed until produce is collected, and a stale edit is refused', async () => {
      const o = await order();
      const up = await officer.patch(`/supply-orders/${o.id}`, {
        version: o.version,
        requiredDate: addDays(today, 3),
        instructions: 'Call on arrival',
        lines: [{ productId: peppers.id, qtyRequestedKg: '25' }],
      });
      expect(up.status, JSON.stringify(up.body)).toBe(200);
      expect(up.body).toMatchObject({ version: 2, instructions: 'Call on arrival' });
      expect(body(up).lines.map((l) => l.qtyRequestedKg)).toEqual(['25']);
      expect(
        (await officer.patch(`/supply-orders/${o.id}`, { version: 1, instructions: 'x' })).status,
      ).toBe(409);
      const src = await source();
      const fresh = body(up);
      expect(
        (await collect(fresh, src, { qtyCollectedKg: '10', wasteAtPickupKg: '0' })).status,
      ).toBe(201);
      const blocked = await officer.patch(`/supply-orders/${o.id}`, {
        version: 2,
        lines: [{ productId: tomatoes.id, qtyRequestedKg: '5' }],
      });
      expect(blocked.status).toBe(409);
    });

    it('is cancelled with a reason before it goes out, and then takes nothing more', async () => {
      const o = await order();
      expect(
        (await officer.post(`/supply-orders/${o.id}/cancel`, { version: o.version })).status,
      ).toBe(400);
      expect(
        (await officer.post(`/supply-orders/${o.id}/cancel`, { version: 9, reason: 'x' })).status,
      ).toBe(409);
      const c = await officer.post(`/supply-orders/${o.id}/cancel`, {
        version: o.version,
        reason: 'Buyer changed mind',
      });
      expect(c.status, JSON.stringify(c.body)).toBe(200);
      expect(c.body).toMatchObject({ status: 'CANCELLED', cancelledReason: 'Buyer changed mind' });
      expect((await collect(o, await source())).status).toBe(409);
      expect(
        (await officer.post(`/supply-orders/${o.id}/cancel`, { version: 3, reason: 'again' }))
          .status,
      ).toBe(409);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'SUPPLY_ORDER_CANCELLED', entityId: o.id },
        }),
      ).toBe(1);
    });
  });

  describe('sourcing from external sources', () => {
    it('adds collections with their waste; the order becomes sourced when the good kilograms cover what was asked', async () => {
      const o = await order();
      const a = await source();
      const b = await source();
      const first = await collect(o, a, { qtyCollectedKg: '60', wasteAtPickupKg: '5', grade: 'A' });
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      expect(body(first).status).toBe('ORDERED');
      expect(body(first).lines[0]).toMatchObject({ qtySourcedKg: '55' });
      expect(body(first).lines[0]!.sourcings[0]).toMatchObject({
        goodKg: '55.000',
        sourceType: 'EXTERNAL',
      });
      const second = await collect(o, b, { qtyCollectedKg: '50', wasteAtPickupKg: '5' });
      expect(body(second).status).toBe('SOURCED');
      expect(body(second).lines[0]).toMatchObject({ qtySourcedKg: '100' });
      expect(moneyKeys(second.body)).toEqual([]);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'SUPPLY_SOURCING_ADDED', entityId: o.id },
        }),
      ).toBe(2);
    });

    it('is refused when it does not add up, or from the wrong source or order', async () => {
      const o = await order();
      const a = await source();
      expect((await collect(o, a, { wasteAtPickupKg: '61' })).status).toBe(400);
      expect((await collect(o, a, { collectedAt: addDays(today, 1) })).status).toBe(400);
      expect((await collect(o, a, { qtyCollectedKg: '0' })).status).toBe(400);
      expect((await collect(o, a, { cost: '5' })).status).toBe(400);
      expect((await collect(o, farmSource)).status).toBe(400); // a farm's produce comes from its own allocation
      expect((await collect(o, 'nope')).status).toBe(404);
      expect(
        (
          await officer.post(`/supply-orders/${o.id}/lines/nope/sourcings`, {
            sourceId: a,
            collectedAt: today,
            qtyCollectedKg: '1',
          })
        ).status,
      ).toBe(404);
      expect((await collect(o, a, {}, attendant)).status).toBe(403);
      expect((await collect(o, a, { purchasePricePerKg: '400' })).status).toBe(403);
      const off = await source();
      await officer.patch(`/supply-sources/${off}`, { isActive: false });
      expect((await collect(o, off)).status).toBe(404);
    });

    it('prices are entered by the Admin or Operations Manager: kilograms collected times the price paid', async () => {
      const o = await order();
      const a = await source();
      const c = await collect(o, a, { qtyCollectedKg: '60', wasteAtPickupKg: '5' });
      const sid = body(c).lines[0]!.sourcings[0]!.id;
      expect(
        (await officer.patch(`/supply-sourcings/${sid}/price`, { purchasePricePerKg: '400' }))
          .status,
      ).toBe(403);
      expect(
        (await officer.get(`/supply-sources/${a}/last-price?productId=${tomatoes.id}`)).status,
      ).toBe(403);
      expect(
        (await ops.patch(`/supply-sourcings/${sid}/price`, { purchasePricePerKg: '-1' })).status,
      ).toBe(400);
      const p = await ops.patch(`/supply-sourcings/${sid}/price`, { purchasePricePerKg: '400' });
      expect(p.status, JSON.stringify(p.body)).toBe(200);
      const seen = p.body as {
        purchaseCost: string;
        lines: { sourcings: { purchasePricePerKg: string; totalPurchaseCost: string }[] }[];
      };
      expect(seen.lines[0]!.sourcings[0]).toMatchObject({
        purchasePricePerKg: '400',
        totalPurchaseCost: '24000',
      });
      expect(seen.purchaseCost).toBe('24000.00');
      // the officer's view of the same order has none of it
      expect(moneyKeys((await officer.get(`/supply-orders/${o.id}`)).body)).toEqual([]);
      // the next collection from this source is pre-filled
      const last = await ops.get(`/supply-sources/${a}/last-price?productId=${tomatoes.id}`);
      expect(last.body).toMatchObject({ purchasePricePerKg: '400' });
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'SUPPLY_PURCHASE_PRICE_SET', entityId: sid },
        }),
      ).toBe(1);
      // an Operations Manager entering the collection can give the price at once
      const o2 = await order();
      const c2 = await collect(
        o2,
        a,
        { qtyCollectedKg: '10', wasteAtPickupKg: '0', purchasePricePerKg: '410.5' },
        ops,
      );
      expect(c2.status, JSON.stringify(c2.body)).toBe(201);
      expect((c2.body as { purchaseCost: string }).purchaseCost).toBe('4105.00');
    });

    it('a collection recorded by mistake is removed with a reason, and the order goes back to ordered', async () => {
      const o = await order({ lines: [{ productId: tomatoes.id, qtyRequestedKg: '50' }] });
      const a = await source();
      const c = await collect(o, a, { qtyCollectedKg: '50', wasteAtPickupKg: '0' });
      expect(body(c).status).toBe('SOURCED');
      const sid = body(c).lines[0]!.sourcings[0]!.id;
      expect((await officer.post(`/supply-sourcings/${sid}/remove`, {})).status).toBe(400);
      const r = await officer.post(`/supply-sourcings/${sid}/remove`, { reason: 'Wrong weight' });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({ status: 'ORDERED' });
      expect(body(r).lines[0]).toMatchObject({ qtySourcedKg: '0' });
      expect(body(r).lines[0]!.sourcings).toHaveLength(0);
      expect(
        (await officer.post(`/supply-sourcings/${sid}/remove`, { reason: 'again' })).status,
      ).toBe(404);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'SUPPLY_SOURCING_REMOVED', entityId: o.id },
        }),
      ).toBe(1);
    });

    it('the officer can say sourcing is done although it fell short', async () => {
      const o = await order();
      expect(
        (await officer.post(`/supply-orders/${o.id}/complete-sourcing`, { version: o.version }))
          .status,
      ).toBe(400);
      const c = await collect(o, await source(), { qtyCollectedKg: '30', wasteAtPickupKg: '0' });
      const v = (c.body as Order).version;
      expect(
        (await officer.post(`/supply-orders/${o.id}/complete-sourcing`, { version: v + 5 })).status,
      ).toBe(409);
      const done = await officer.post(`/supply-orders/${o.id}/complete-sourcing`, { version: v });
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      expect(done.body).toMatchObject({ status: 'SOURCED' });
    });
  });

  describe('produce a farm set aside for supply', () => {
    let allocation: string;
    let harvest: string;

    beforeAll(async () => {
      const plot = id(
        await ops.post(`/farms/${akureFarm}/plots`, { code: code(), areaM2: '10000' }),
      );
      const cycle = id(
        await akure.post('/crop-cycles', {
          plotId: plot,
          cropId: maize,
          startDate: addDays(today, -30),
        }),
      );
      await akure.post(`/crop-cycles/${cycle}/status`, { version: 1, status: 'GROWING' });
      // the cycle has cost 2,000.00, so 100 kg costs 20.00 a kilogram
      const e = await admin.post('/expenses', {
        date: today,
        categoryId: (
          await t.prisma.expenseCategory.findFirstOrThrow({ where: { unitTypes: { has: 'FARM' } } })
        ).id,
        description: 'Seedlings',
        cropCycleId: cycle,
        amount: '2000.00',
      });
      expect(e.status, JSON.stringify(e.body)).toBe(201);
      harvest = id(
        await akure.post(`/crop-cycles/${cycle}/harvests`, { date: today, marketableQty: '100' }),
      );
      const a = await akure.post(`/harvests/${harvest}/allocations`, {
        destination: 'SUPPLY',
        qty: '40',
      });
      expect(a.status, JSON.stringify(a.body)).toBe(201);
      allocation = (a.body as { allocations: { id: string }[] }).allocations[0]!.id;
    });

    it('is listed as available, in kilograms only, until an order takes it', async () => {
      const list = await officer.get('/supply-orders/available-from-farms');
      expect(list.status).toBe(200);
      const row = (
        list.body as {
          items: { allocationId: string; qtyKg: string; farmName: string; cropName: string }[];
        }
      ).items.find((x) => x.allocationId === allocation);
      expect(row).toMatchObject({ qtyKg: '40', farmName: 'Akure farm', cropName: `Maize ${tag}` });
      expect(moneyKeys(list.body)).toEqual([]);
      expect((await attendant.get('/supply-orders/available-from-farms')).status).toBe(403);
    });

    it('goes onto an order costed at the farm’s production cost; only the Admin or Operations Manager see the cost', async () => {
      const o = await order({ lines: [{ productId: tomatoes.id, qtyRequestedKg: '40' }] });
      const r = await officer.post(`/supply-orders/${o.id}/lines/${o.lines[0]!.id}/sourcings`, {
        harvestAllocationId: allocation,
        collectedAt: today,
        qtyWeighedKg: '39.5',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const s = body(r).lines[0]!.sourcings[0]!;
      expect(s).toMatchObject({
        sourceName: 'Akure farm',
        sourceType: 'OWN_FARM',
        harvestId: harvest,
        goodKg: '40.000',
      });
      expect(body(r).status).toBe('SOURCED');
      expect(moneyKeys(r.body)).toEqual([]);
      const money = (await ops.get(`/supply-orders/${o.id}`)).body as {
        purchaseCost: string;
        lines: {
          sourcings: {
            purchasePricePerKg: string;
            totalPurchaseCost: string;
            qtyWeighedKg: string;
          }[];
        }[];
      };
      expect(money.lines[0]!.sourcings[0]).toMatchObject({
        purchasePricePerKg: '20',
        totalPurchaseCost: '800',
        qtyWeighedKg: '39.5',
      });
      expect(money.purchaseCost).toBe('800.00');
      const link = await t.prisma.harvestAllocation.findUniqueOrThrow({
        where: { id: allocation },
      });
      expect(link.supplySourcingId).toBe(s.id);
      // it is no longer available, cannot be taken twice, and its cost can no longer be changed on the farm side
      const avail = (await officer.get('/supply-orders/available-from-farms')).body as {
        items: { allocationId: string }[];
      };
      expect(avail.items.map((x) => x.allocationId)).not.toContain(allocation);
      const o2 = await order({ lines: [{ productId: tomatoes.id, qtyRequestedKg: '40' }] });
      expect(
        (
          await officer.post(`/supply-orders/${o2.id}/lines/${o2.lines[0]!.id}/sourcings`, {
            harvestAllocationId: allocation,
            collectedAt: today,
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await ops.patch(`/harvest-allocations/${allocation}/cost`, {
            unitCost: '30',
            reason: 'x',
          })
        ).status,
      ).toBe(409);
      // a farm's produce is not paid for
      expect(
        (await ops.patch(`/supply-sourcings/${s.id}/price`, { purchasePricePerKg: '22' })).status,
      ).toBe(200);
      // removing it puts it back on the list; cancelling the order does the same
      expect(
        (await officer.post(`/supply-sourcings/${s.id}/remove`, { reason: 'Wrong order' })).status,
      ).toBe(200);
      const back = (await officer.get('/supply-orders/available-from-farms')).body as {
        items: { allocationId: string }[];
      };
      expect(back.items.map((x) => x.allocationId)).toContain(allocation);
      const again = await officer.post(
        `/supply-orders/${o2.id}/lines/${o2.lines[0]!.id}/sourcings`,
        { harvestAllocationId: allocation, collectedAt: today },
      );
      expect(again.status, JSON.stringify(again.body)).toBe(201);
      await officer.post(`/supply-orders/${o2.id}/cancel`, {
        version: (again.body as Order).version,
        reason: 'Not needed',
      });
      const free = await t.prisma.harvestAllocation.findUniqueOrThrow({
        where: { id: allocation },
      });
      expect(free.supplySourcingId).toBeNull();
    });

    it('is refused when not set aside for supply, with a price, or with a source named', async () => {
      const o = await order();
      const url = `/supply-orders/${o.id}/lines/${o.lines[0]!.id}/sourcings`;
      expect(
        (await officer.post(url, { harvestAllocationId: 'nope', collectedAt: today })).status,
      ).toBe(404);
      expect(
        (
          await ops.post(url, {
            harvestAllocationId: allocation,
            collectedAt: today,
            purchasePricePerKg: '5',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await officer.post(url, {
            harvestAllocationId: allocation,
            sourceId: farmSource,
            collectedAt: today,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await officer.post(url, {
            harvestAllocationId: allocation,
            collectedAt: today,
            qtyCollectedKg: '10',
          })
        ).status,
      ).toBe(400);
      const store = await t.prisma.harvestAllocation.findFirst({
        where: { destination: { not: 'SUPPLY' } },
      });
      if (store)
        expect(
          (await officer.post(url, { harvestAllocationId: store.id, collectedAt: today })).status,
        ).toBe(404);
    });
  });

  it('summary: due soon, delivered this week, the sourcing gap and waste, in quantities only', async () => {
    const due = await order({ requiredDate: addDays(today, 1) });
    const before = (await officer.get('/supply-orders/summary')).body;
    expect(before.dueSoon.count).toBeGreaterThanOrEqual(1);
    expect(before.dueSoon.toBuyers).toBeGreaterThanOrEqual(1);
    expect(Number(before.sourcingGap.kg)).toBeGreaterThanOrEqual(100);
    expect(before.sourcingGap.first).toEqual(
      expect.objectContaining({ product: expect.any(String), kg: expect.any(String) }),
    );
    // Collecting 60 kg (5 kg lost at pickup) narrows the gap by the good 55 kg and counts towards waste.
    expect((await collect(due, await source())).status).toBe(201);
    const after = (await officer.get('/supply-orders/summary')).body;
    expect(Number(after.sourcingGap.kg)).toBeCloseTo(Number(before.sourcingGap.kg) - 55, 3);
    expect(after.waste.pct).toMatch(/^\d+\.\d$/);
    expect(after.deliveredThisWeek).toEqual(
      expect.objectContaining({ kg: expect.any(String), orders: expect.any(Number) }),
    );
    expect(moneyKeys(after)).toEqual([]);
    expect((await admin.get('/supply-orders/summary')).status).toBe(200);
    expect((await attendant.get('/supply-orders/summary')).status).toBe(403);
    expect((await akure.get('/supply-orders/summary')).status).toBe(403);
  });
});
