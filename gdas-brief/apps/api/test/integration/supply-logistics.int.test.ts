import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { startTestApp, type TestApp } from '../helpers/harness';
import { ledgerSum, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
type Body = Record<string, unknown>;
const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const MONEY =
  /cost|price|amount|profit|margin|revenue|income|fee|paymentStatus|account|result|lineTotal/i;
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
  transferId: string | null;
  lines: {
    id: string;
    qtyDispatchedKg: string;
    qtyAcceptedKg: string | null;
    lineTotal?: string | null;
  }[];
  result?: Record<string, string | null>;
  trips: { allocatedCost?: string | null; tripNumber: string }[];
}

/**
 * Phase 5, slice 5b: dispatching on trips and sharing their cost, holding overnight, waste, delivery and acceptance, the order's
 * cost and profit (worked example S1 in docs/05 §14), and an order to our own store arriving as a transfer at cost.
 */
describe('supply trips, delivery and costing', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let opsId: string;
  let officer: Client;
  let akure: Client;
  let attendant: Client;
  const tag = randomBytes(2).toString('hex');
  const today = businessDate();
  let seq = 0;
  const code = () => `L${tag}-${(seq += 1)}`.toUpperCase();
  let tomatoes: { id: string };
  let buyer: string;
  let cathedral: string;
  let holding: string;
  let akureFarm: string;
  let maize: string;
  let keys = 0;

  const id = (r: { body: unknown }) => (r.body as { id: string }).id;
  const body = (r: { body: unknown }) => r.body as Order;
  const withKey = (c: Client, url: string, b: object) =>
    t
      .http()
      .post(`/api/v1${url}`)
      .set('Cookie', c.cookie)
      .set('X-CSRF-Token', c.csrf)
      .set('Idempotency-Key', `supply-${tag}-${(keys += 1)}`)
      .send(b);
  const get = async (orderId: string, who: Client = ops) =>
    body(await who.get(`/supply-orders/${orderId}`));
  const newOrder = async (kg: string, over: Body = {}) => {
    const r = await officer.post('/supply-orders', {
      destinationType: 'EXTERNAL_BUYER',
      customerId: buyer,
      lines: [{ productId: tomatoes.id, qtyRequestedKg: kg }],
      ...over,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return body(r);
  };
  const source = async () =>
    id(await officer.post('/supply-sources', { name: `Source ${tag} ${code()}` }));
  /** Collects `kg` from a new source, at `price` a kilogram when given, and returns the order. */
  const sourced = async (o: Order, kg: string, price?: string, waste = '0') => {
    const r = await officer.post(`/supply-orders/${o.id}/lines/${o.lines[0]!.id}/sourcings`, {
      sourceId: await source(),
      collectedAt: today,
      qtyCollectedKg: kg,
      wasteAtPickupKg: waste,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    if (price) {
      const sid = (
        r.body as { lines: { sourcings: { id: string }[] }[] }
      ).lines[0]!.sourcings.slice(-1)[0]!.id;
      expect(
        (await ops.patch(`/supply-sourcings/${sid}/price`, { purchasePricePerKg: price })).status,
      ).toBe(200);
    }
    return get(o.id);
  };
  const trip = (
    orders: { o: Order; kg: string; fromHolding?: boolean }[],
    over: Body = {},
    who: Client = officer,
  ) =>
    who.post('/delivery-trips', {
      tripDate: today,
      vehicle: 'Bus 1',
      driverName: 'Sade',
      orders: orders.map(({ o, kg, fromHolding }) => ({
        supplyOrderId: o.id,
        lines: [{ lineId: o.lines[0]!.id, kg, ...(fromHolding ? { fromHolding } : {}) }],
      })),
      ...over,
    });
  const deliver = (o: Order, delivered: string, rejected = '0', over: Body = {}) =>
    officer.post(`/supply-orders/${o.id}/delivery`, {
      receivedByName: 'Chef Bola',
      receivedByPhone: '08030000000',
      lines: [{ lineId: o.lines[0]!.id, qtyDeliveredKg: delivered, qtyRejectedKg: rejected }],
      ...over,
    });

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    admin = await t.as(a);
    const o = await t.createUser({ role: Role.OPS_MANAGER });
    opsId = o.id;
    ops = await t.as(o);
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
    buyer = (
      await t.prisma.customer.create({
        data: {
          name: `Hotel ${tag}`,
          isSupplyBuyer: true,
          creditStatus: 'APPROVED',
          creditLimit: '100000000',
        } as never,
      })
    ).id;
    cathedral = (await t.prisma.location.findUniqueOrThrow({ where: { code: 'LOC-CAT' } })).id;
    holding = (await t.prisma.location.findUniqueOrThrow({ where: { code: 'LOC-SUP-HOLD' } })).id;
    const farms = (await admin.get('/farms')).body as { items: { id: string; name: string }[] };
    akureFarm = farms.items.find((f) => f.name === 'Akure farm')!.id;
    maize = id(await admin.post('/advisory/crops', { name: `Maize ${tag}` }));
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('worked example S1 (docs/05 §14)', () => {
    let a: Order;
    let b: Order;
    let tripId: string;

    it('collects from an outside source and from the farm, and ships on one trip shared with another order', async () => {
      // the farm set aside 45 kg for supply at 250.00 a kilogram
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
      const harvest = id(
        await akure.post(`/crop-cycles/${cycle}/harvests`, { date: today, marketableQty: '100' }),
      );
      const alloc = await akure.post(`/harvests/${harvest}/allocations`, {
        destination: 'SUPPLY',
        qty: '45',
      });
      const allocId = (alloc.body as { allocations: { id: string }[] }).allocations[0]!.id;
      expect(
        (
          await ops.patch(`/harvest-allocations/${allocId}/cost`, {
            unitCost: '250',
            reason: 'Costed by hand',
          })
        ).status,
      ).toBe(200);

      a = await newOrder('100');
      a = await sourced(a, '60', '400', '5'); // 60 kg at 400.00, 5 kg sorted out
      expect(a.status).toBe('ORDERED');
      const r = await officer.post(`/supply-orders/${a.id}/lines/${a.lines[0]!.id}/sourcings`, {
        harvestAllocationId: allocId,
        collectedAt: today,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      a = await get(a.id);
      expect(a.status).toBe('SOURCED');

      b = await sourced(await newOrder('50'), '50', '300');
      expect(b.status).toBe('SOURCED');

      // a trip cannot carry more than is ready, or an order that is not sourced
      const tooMuch = await trip([{ o: a, kg: '101' }]);
      expect(tooMuch.status).toBe(400);
      const notReady = await trip([{ o: await newOrder('10'), kg: '5' }]);
      expect(notReady.status).toBe(409);
      expect(
        (
          await trip(
            [
              { o: a, kg: '100' },
              { o: b, kg: '50' },
            ],
            {},
            attendant,
          )
        ).status,
      ).toBe(403);
      const tr = await trip(
        [
          { o: a, kg: '100' },
          { o: b, kg: '50' },
        ],
        { receiptFileIds: ['nope'] },
      );
      expect(tr.status).toBe(400); // receipt photo not found
      const ok = await trip([
        { o: a, kg: '100' },
        { o: b, kg: '50' },
      ]);
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      tripId = id(ok);
      expect(ok.body).toMatchObject({ vehicle: 'Bus 1', driverName: 'Sade' });
      expect((ok.body as { number: string }).number).toMatch(
        new RegExp(`^TRP-${today.slice(0, 4)}-\\d{6}$`),
      );
      expect(moneyKeys(ok.body)).toEqual([]);
      a = await get(a.id);
      b = await get(b.id);
      expect(a.status).toBe('DISPATCHED');
      expect(a.lines[0]!.qtyDispatchedKg).toBe('100');
      expect(b.status).toBe('DISPATCHED');
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'SUPPLY_TRIP_DISPATCHED', entityId: tripId },
        }),
      ).toBe(1);
    });

    it('the Admin or Operations Manager enters the trip cost, shared by dispatched weight', async () => {
      const bad = { cost: '6000.00', allocationBasis: 'WEIGHT' };
      expect((await officer.post(`/delivery-trips/${tripId}/cost`, bad)).status).toBe(403);
      expect(
        (
          await ops.post(`/delivery-trips/${tripId}/cost`, {
            cost: '6000.00',
            allocationBasis: 'MANUAL',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await ops.post(`/delivery-trips/${tripId}/cost`, {
            cost: '6000.00',
            allocationBasis: 'MANUAL',
            manual: [
              { supplyOrderId: a.id, amount: '1000.00' },
              { supplyOrderId: b.id, amount: '1000.00' },
            ],
          })
        ).status,
      ).toBe(400); // they must add up to the cost
      const ok = await ops.post(`/delivery-trips/${tripId}/cost`, bad);
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      const orders = (
        ok.body as { cost: string; orders: { supplyOrderId: string; allocatedCost: string }[] }
      ).orders;
      // 100 / 150 of 6,000.00 and 50 / 150
      expect(orders.find((o) => o.supplyOrderId === a.id)!.allocatedCost).toBe('4000');
      expect(orders.find((o) => o.supplyOrderId === b.id)!.allocatedCost).toBe('2000');
      expect(moneyKeys((await officer.get(`/delivery-trips/${tripId}`)).body)).toEqual([]);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'SUPPLY_TRIP_COST_SET', entityId: tripId },
        }),
      ).toBe(1);
    });

    it('waste on the road and rejects reduce what is accepted, and are refused when they do not add up', async () => {
      const line = a.lines[0]!.id;
      const w = (over: Body) =>
        officer.post(`/supply-orders/${a.id}/waste`, {
          lineId: line,
          stage: 'TRANSIT',
          qtyKg: '2',
          reason: 'Crushed in the bus',
          ...over,
        });
      expect((await w({ qtyKg: '101' })).status).toBe(400);
      expect((await w({ stage: 'HOLDING' })).status).toBe(400); // nothing is in holding
      expect((await w({ reason: undefined })).status).toBe(400);
      expect((await w({})).status).toBe(201);
      expect((await deliver(a, '99')).status).toBe(400); // 100 sent less 2 lost is 98 at most
      expect((await deliver(a, '98', '99')).status).toBe(400);
      expect(
        (await officer.post(`/supply-orders/${a.id}/delivery`, { receivedByName: 'X', lines: [] }))
          .status,
      ).toBe(400);
      expect((await deliver(a, '98', '3', { receivedByName: undefined })).status).toBe(400);
      // A photo taken at delivery and the receiver's signature are kept with it (docs/14 A2).
      const file = (purpose: string, mimeType: string) =>
        t.prisma.fileObject.create({
          data: {
            key: `supply/${purpose}-${Math.random().toString(36).slice(2)}`,
            bucket: 'b',
            mimeType,
            sizeBytes: 10,
            originalName: `${purpose}.png`,
            uploadedById: opsId,
            purpose,
          },
        });
      const photo = await file('supply-photo', 'image/jpeg');
      const sign = await file('signature', 'image/png');
      expect((await deliver(a, '98', '3', { photoFileIds: ['missing'] })).status).toBe(400);
      const ok = await deliver(a, '98', '3', {
        photoFileIds: [photo.id],
        signatureFileId: sign.id,
      });
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      expect(ok.body.acceptance).toMatchObject({
        photoFileIds: [photo.id],
        signatureFileId: sign.id,
      });
      expect(ok.body).toMatchObject({ status: 'DELIVERED' });
      expect(body(ok).lines[0]).toMatchObject({ qtyAcceptedKg: '95' });
      expect(
        (ok.body as { acceptance: { receivedByName: string } }).acceptance.receivedByName,
      ).toBe('Chef Bola');
      expect(moneyKeys(ok.body)).toEqual([]);
      expect((await deliver(a, '98', '3')).status).toBe(409);
      expect(
        (
          await officer.post(`/supply-orders/${a.id}/waste`, {
            lineId: line,
            stage: 'TRANSIT',
            qtyKg: '1',
            reason: 'late',
          })
        ).status,
      ).toBe(409);
      expect(await t.prisma.supplyWaste.count({ where: { supplyOrderId: a.id } })).toBe(2); // transit and the reject
    });

    it('with the price entered, the order costs 39,250.00, earns 57,000.00 and makes 17,750.00 at 413.16 a kilogram', async () => {
      expect(
        (
          await officer.post(`/supply-orders/${a.id}/prices`, {
            lines: [{ lineId: a.lines[0]!.id, pricePerKg: '600.00' }],
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await ops.post(`/supply-orders/${a.id}/prices`, {
            lines: [{ lineId: 'nope', pricePerKg: '600.00' }],
          })
        ).status,
      ).toBe(400);
      const p = await ops.post(`/supply-orders/${a.id}/prices`, {
        lines: [{ lineId: a.lines[0]!.id, pricePerKg: '600.00' }],
      });
      expect(p.status, JSON.stringify(p.body)).toBe(200);
      const o = body(p);
      expect(o.lines[0]).toMatchObject({ lineTotal: '57000' });
      expect(o.result).toMatchObject({
        collectedKg: '105.000',
        purchaseCost: '35250.00', // 24,000.00 and 11,250.00
        deliveryCost: '4000.00',
        totalCost: '39250.00',
        acceptedKg: '95.000',
        costPerKgAccepted: '413.16',
        unitCostAccepted: '413.1579',
        wasteKg: '10.000',
        wastePct: '9.52',
        revenue: '57000.00',
        profit: '17750.00',
      });
      // the supply officer sees the same order with none of the money
      const seen = await get(a.id, officer);
      expect(seen.result).toBeUndefined();
      expect(moneyKeys(seen)).toEqual([]);
      expect(seen.status).toBe('DELIVERED');
      // 9.52% is under the 10% alert level, so nobody was told
      expect(
        await t.prisma.inAppNotification.count({
          where: { type: 'supply.waste_alert', entityId: a.id },
        }),
      ).toBe(0);
    });

    it('the other order on the trip carries its own share', async () => {
      const o = await get(b.id);
      expect(o.result).toMatchObject({
        deliveryCost: '2000.00',
        purchaseCost: '15000.00',
        totalCost: '17000.00',
      });
      expect(o.trips[0]).toMatchObject({ allocatedCost: '2000' });
    });
  });

  describe('holding overnight and an order to our own store', () => {
    let o: Order;

    it('holds good produce at supply cost, loses some to waste, and sends the rest from holding', async () => {
      o = await newOrder('40', {
        destinationType: 'OWN_STORE',
        customerId: undefined,
        destinationLocationId: cathedral,
      });
      o = await sourced(o, '40', '100'); // 4,000.00
      expect(o.status).toBe('SOURCED');
      const line = o.lines[0]!.id;
      const hold = (kg: string) =>
        officer.post(`/supply-orders/${o.id}/hold`, { lines: [{ lineId: line, kg }] });
      expect((await hold('41')).status).toBe(400);
      expect((await hold('40')).status).toBe(200);
      expect(await ledgerSum(t, tomatoes.id, holding)).toBe('40');
      const move = await t.prisma.stockMovement.findFirstOrThrow({
        where: { refId: line, type: 'SUPPLY_RECEIPT' },
      });
      expect(move.unitCost.toString()).toBe('100');
      expect((await hold('1')).status).toBe(400); // nothing left to hold

      const waste = await officer.post(`/supply-orders/${o.id}/waste`, {
        lineId: line,
        stage: 'HOLDING',
        qtyKg: '2',
        reason: 'Rotted overnight',
      });
      expect(waste.status, JSON.stringify(waste.body)).toBe(201);
      expect(await ledgerSum(t, tomatoes.id, holding)).toBe('38');
      expect(
        (
          await officer.post(`/supply-orders/${o.id}/waste`, {
            lineId: line,
            stage: 'HOLDING',
            qtyKg: '39',
            reason: 'x',
          })
        ).status,
      ).toBe(400);

      // it cannot go out from holding more than is there, or as if it were not held
      expect((await trip([{ o, kg: '39', fromHolding: true }])).status).toBe(400);
      expect((await trip([{ o, kg: '38' }])).status).toBe(400); // 38 is held, so it is not ready to go out from outside
      const ok = await trip([{ o, kg: '38', fromHolding: true }]);
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      expect(await ledgerSum(t, tomatoes.id, holding)).toBe('0');
      const out = await t.prisma.stockMovement.findFirstOrThrow({
        where: { refId: line, type: 'TRANSFER_OUT' },
      });
      expect(out.qty.toString()).toBe('-38');
      expect(
        (
          await ops.post(`/delivery-trips/${id(ok)}/cost`, {
            cost: '1000.00',
            allocationBasis: 'WEIGHT',
          })
        ).status,
      ).toBe(200);
    });

    it('delivery creates a transfer to the store at the cost per kilogram accepted; the store books it in at that cost', async () => {
      const d = await deliver(o, '38');
      expect(d.status, JSON.stringify(d.body)).toBe(201);
      o = body(d);
      expect(o.status).toBe('DELIVERED');
      expect(o.transferId).toBeTruthy();
      // 4,000.00 bought and 1,000.00 of trip cost over 38 kg accepted
      const tr = await t.prisma.transfer.findUniqueOrThrow({
        where: { id: o.transferId! },
        include: { lines: true },
      });
      expect(tr).toMatchObject({
        kind: 'SUPPLY_TO_STORE',
        status: 'DISPATCHED',
        supplyOrderId: o.id,
        toLocationId: cathedral,
      });
      expect(tr.lines[0]!.qtySent?.toString()).toBe('38');
      expect(tr.lines[0]!.unitCost?.toString()).toBe('131.5789');
      expect((await get(o.id)).result).toMatchObject({
        unitCostAccepted: '131.5789',
        revenue: null,
        profit: null,
        wasteKg: '2.000',
      });

      // an Operations Manager may set the cost before the store receives it
      expect(
        (
          await officer.post(`/supply-orders/${o.id}/store-cost`, {
            lines: [{ lineId: o.lines[0]!.id, unitCost: '130' }],
            reason: 'x',
          })
        ).status,
      ).toBe(403);
      const sc = await ops.post(`/supply-orders/${o.id}/store-cost`, {
        lines: [{ lineId: o.lines[0]!.id, unitCost: '130' }],
        reason: 'Agreed cost',
      });
      expect(sc.status, JSON.stringify(sc.body)).toBe(200);

      const before = await ledgerSum(t, tomatoes.id, cathedral);
      const rec = await withKey(attendant, `/transfers/${o.transferId}/receive`, {
        receiveAll: true,
      });
      expect(rec.status, JSON.stringify(rec.body)).toBe(200);
      const mv = await t.prisma.stockMovement.findFirstOrThrow({
        where: { refType: 'Transfer', refId: o.transferId! },
      });
      expect(mv).toMatchObject({ type: 'SUPPLY_RECEIPT', locationId: cathedral });
      expect(mv.unitCost.toString()).toBe('130');
      expect(Number(await ledgerSum(t, tomatoes.id, cathedral)) - Number(before)).toBe(38);
      expect(
        (
          await ops.post(`/supply-orders/${o.id}/store-cost`, {
            lines: [{ lineId: o.lines[0]!.id, unitCost: '1' }],
            reason: 'late',
          })
        ).status,
      ).toBe(409);
    });

    it('a delivery to an external buyer has no store transfer, and everything rejected leaves nothing to invoice', async () => {
      let x = await sourced(await newOrder('20'), '20', '100');
      expect((await trip([{ o: x, kg: '20' }])).status).toBe(201);
      x = await get(x.id);
      const d = await deliver(x, '20', '20');
      expect(d.status, JSON.stringify(d.body)).toBe(201);
      expect(body(d).transferId).toBeNull();
      expect(body(d).lines[0]).toMatchObject({ qtyAcceptedKg: '0' });
      expect((await get(x.id)).result).toMatchObject({
        acceptedKg: '0.000',
        costPerKgAccepted: null,
      });
    });
  });

  describe('waste alerts', () => {
    it('tells the Admin and Operations Manager once when an order loses more than the alert level', async () => {
      let x = await sourced(await newOrder('100'), '100', '100');
      expect((await trip([{ o: x, kg: '100' }])).status).toBe(201);
      x = await get(x.id);
      const w = (kg: string) =>
        officer.post(`/supply-orders/${x.id}/waste`, {
          lineId: x.lines[0]!.id,
          stage: 'TRANSIT',
          qtyKg: kg,
          reason: 'Accident',
        });
      expect((await w('5')).status).toBe(201);
      expect(
        await t.prisma.inAppNotification.count({
          where: { userId: opsId, type: 'supply.waste_alert', entityId: x.id },
        }),
      ).toBe(0);
      expect((await w('30')).status).toBe(201);
      expect(
        await t.prisma.inAppNotification.count({
          where: { userId: opsId, type: 'supply.waste_alert', entityId: x.id },
        }),
      ).toBe(1);
      expect((await w('5')).status).toBe(201);
      expect(
        await t.prisma.inAppNotification.count({
          where: { userId: opsId, type: 'supply.waste_alert', entityId: x.id },
        }),
      ).toBe(1);
      // the supply officer is not told, and the other roles cannot do any of this
      const told = await t.prisma.inAppNotification.findMany({
        where: { type: 'supply.waste_alert', entityId: x.id },
        select: { userId: true },
      });
      const roles = await t.prisma.user.findMany({
        where: { id: { in: told.map((n) => n.userId) } },
        select: { role: true },
      });
      expect(roles.every((u) => u.role === 'ADMIN' || u.role === 'OPS_MANAGER')).toBe(true);
      for (const who of [attendant, akure]) {
        expect(
          (
            await who.post(`/supply-orders/${x.id}/waste`, {
              lineId: x.lines[0]!.id,
              stage: 'TRANSIT',
              qtyKg: '1',
              reason: 'x',
            })
          ).status,
        ).toBe(403);
        expect((await who.get('/delivery-trips')).status).toBe(403);
      }
      const list = (await officer.get('/delivery-trips')).body as {
        items: { id: string }[];
        total: number;
      };
      expect(list.total).toBeGreaterThan(0);
    });
  });
});
