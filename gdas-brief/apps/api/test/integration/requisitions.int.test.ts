import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { ledgerSum, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
type Body = Record<string, unknown>;
const MONEY = /cost|price|amount|profit|margin|revenue|income|fee/i;
const moneyKeys = (v: unknown, path = ''): string[] =>
  Array.isArray(v)
    ? v.flatMap((x, i) => moneyKeys(x, `${path}[${i}]`))
    : v && typeof v === 'object'
      ? Object.entries(v).flatMap(([k, x]) =>
          MONEY.test(k) ? [`${path}.${k}`] : moneyKeys(x, `${path}.${k}`),
        )
      : [];

interface Req {
  id: string;
  version: number;
  status: string;
  number: string;
  lines: {
    id: string;
    productId: string;
    qtyRequested: string;
    qtyApproved: string | null;
    qtyIssued: string;
  }[];
  transfers: { id: string; number: string; status: string }[];
}

/** Phase 5, slice 6a: farm requisitions from request to receipt at the farm. Made-up content. */
describe('farm requisitions', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let akure: Client;
  let ibadan: Client;
  let cathedralStaff: Client; // the store asked
  let odaStaff: Client;
  let supply: Client;
  let adminId: string;
  const tag = randomBytes(2).toString('hex');
  let cathedral: string;
  let oda: string;
  let akureStore: string;
  let seeds: { id: string };
  let fertilizer: { id: string };
  let bags: { id: string }; // whole units only
  let keys = 0;

  const body = (r: { body: unknown }) => r.body as Req;
  const withKey = (c: Client, url: string, b: object) =>
    t
      .http()
      .post(`/api/v1${url}`)
      .set('Cookie', c.cookie)
      .set('X-CSRF-Token', c.csrf)
      .set('Idempotency-Key', `req-${tag}-${(keys += 1)}`)
      .send(b);
  const stock = (productId: string, qty: string) =>
    t.prisma.$transaction((tx) =>
      t.app.get(InventoryService).post(tx, {
        type: 'OPENING',
        productId,
        locationId: cathedral,
        qty,
        unitCost: '10',
        refType: 'OpeningStock',
        refId: 'test',
        createdById: adminId,
      }),
    );
  const create = async (lines: Body[], over: Body = {}, who: Client = akure) => {
    const r = await who.post('/requisitions', { sourceLocationId: cathedral, lines, ...over });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return body(r);
  };
  const submitted = async (
    lines: Body[] = [
      { productId: seeds.id, qtyRequested: '40' },
      { productId: fertilizer.id, qtyRequested: '10' },
    ],
  ) => {
    const r = await create(lines);
    const s = await akure.post(`/requisitions/${r.id}/submit`);
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    return body(s);
  };
  const approved = async (adjust?: { lineIndex: number; qty: string }) => {
    const r = await submitted();
    const a = await ops.post(`/requisitions/${r.id}/approve`, {
      ...(adjust
        ? { lines: [{ lineId: r.lines[adjust.lineIndex]!.id, qtyApproved: adjust.qty }] }
        : {}),
    });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    return body(a);
  };

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    akure = await t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }));
    ibadan = await t.as(
      await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-IBD'] }),
    );
    cathedralStaff = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    odaStaff = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
    );
    supply = await t.as(
      await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
    );
    cathedral = (await t.prisma.location.findUniqueOrThrow({ where: { code: 'LOC-CAT' } })).id;
    oda = (await t.prisma.location.findUniqueOrThrow({ where: { code: 'LOC-ODA' } })).id;
    akureStore = (await t.prisma.location.findUniqueOrThrow({ where: { code: 'LOC-AKR' } })).id;
    seeds = await mkProduct(t, {
      name: `Seeds ${tag}`,
      kind: 'SEED',
      baseUom: 'KG',
      allowDecimalQty: true,
    });
    fertilizer = await mkProduct(t, {
      name: `NPK ${tag}`,
      kind: 'FERTILIZER',
      baseUom: 'KG',
      allowDecimalQty: true,
    });
    bags = await mkProduct(t, { name: `Bags ${tag}`, kind: 'OTHER', baseUom: 'BAG' });
    await stock(seeds.id, '100');
    await stock(fertilizer.id, '100');
    await stock(bags.id, '100');
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('asking', () => {
    it('a farm manager asks their store for items: it is a numbered draft for their own farm, with no money', async () => {
      const r = await akure.post('/requisitions', {
        sourceLocationId: cathedral,
        neededBy: '2026-12-20',
        notes: 'Planting week',
        lines: [
          { productId: seeds.id, qtyRequested: '40', note: 'Tomato' },
          { productId: fertilizer.id, qtyRequested: '10.5' },
        ],
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        status: 'DRAFT',
        requestingLocationId: akureStore,
        sourceLocationId: cathedral,
        purpose: 'FARM',
        neededBy: '2026-12-20',
        requestingLocationName: 'Akure farm store',
        version: 1,
      });
      expect((r.body as { number: string }).number).toMatch(/^REQ-\d{4}-\d{6}$/);
      expect(
        body(r)
          .lines.map((l) => l.qtyRequested)
          .sort(),
      ).toEqual(['10.5', '40']);
      expect(moneyKeys(r.body)).toEqual([]);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'REQUISITION_CREATED', entityId: body(r).id },
        }),
      ).toBe(1);
    });

    it('is refused for the wrong place, items or role', async () => {
      const ok = {
        sourceLocationId: cathedral,
        lines: [{ productId: seeds.id, qtyRequested: '5' }],
      };
      const post = (b: Body, who: Client = akure) => who.post('/requisitions', { ...ok, ...b });
      expect((await post({ sourceLocationId: akureStore })).status).toBe(400); // itself
      expect((await post({ sourceLocationId: 'nope' })).status).toBe(400);
      expect((await post({ requestingLocationId: cathedral })).status).toBe(403); // not their farm
      expect(
        (
          await post({
            lines: [
              { productId: seeds.id, qtyRequested: '5' },
              { productId: seeds.id, qtyRequested: '2' },
            ],
          })
        ).status,
      ).toBe(400);
      expect((await post({ lines: [{ productId: bags.id, qtyRequested: '2.5' }] })).status).toBe(
        400,
      ); // whole units only
      expect((await post({ lines: [{ productId: seeds.id, qtyRequested: '0' }] })).status).toBe(
        400,
      );
      expect((await post({ lines: [] })).status).toBe(400);
      expect((await post({ purpose: 'PIGGERY' })).status).toBe(400);
      expect((await post({ price: '5' })).status).toBe(400);
      expect((await post({}, cathedralStaff)).status).toBe(403);
      expect((await post({}, supply)).status).toBe(403);
      expect((await t.http().get('/api/v1/requisitions')).status).toBe(401);
      // an Admin names the farm
      expect((await post({}, admin)).status).toBe(400);
      expect((await post({ requestingLocationId: akureStore }, admin)).status).toBe(201);
    });

    it('a draft is changed from the version seen, then submitted for approval and no longer changed', async () => {
      const r = await create([{ productId: seeds.id, qtyRequested: '5' }]);
      const up = await akure.patch(`/requisitions/${r.id}`, {
        version: 1,
        notes: 'More',
        lines: [
          { productId: seeds.id, qtyRequested: '8' },
          { productId: fertilizer.id, qtyRequested: '2' },
        ],
      });
      expect(up.status, JSON.stringify(up.body)).toBe(200);
      expect(up.body).toMatchObject({ version: 2, notes: 'More' });
      expect(body(up).lines).toHaveLength(2);
      expect((await akure.patch(`/requisitions/${r.id}`, { version: 1, notes: 'x' })).status).toBe(
        409,
      );
      expect((await ibadan.patch(`/requisitions/${r.id}`, { version: 2, notes: 'x' })).status).toBe(
        404,
      );
      const s = await akure.post(`/requisitions/${r.id}/submit`);
      expect(s.body).toMatchObject({ status: 'SUBMITTED' });
      expect(
        await t.prisma.approvalRequest.count({
          where: { type: 'REQUISITION', entityId: r.id, status: 'PENDING' },
        }),
      ).toBe(1);
      expect((await akure.patch(`/requisitions/${r.id}`, { version: 3, notes: 'x' })).status).toBe(
        409,
      );
      expect((await akure.post(`/requisitions/${r.id}/submit`)).status).toBe(409);
    });
  });

  describe('approving', () => {
    it('the Operations Manager approves what was asked, or less on some lines; the farm manager cannot', async () => {
      const r = await submitted(); // 40 seeds, 10 fertilizer
      expect((await akure.post(`/requisitions/${r.id}/approve`, {})).status).toBe(403);
      expect((await cathedralStaff.post(`/requisitions/${r.id}/approve`, {})).status).toBe(403);
      expect(
        (
          await ops.post(`/requisitions/${r.id}/approve`, {
            lines: [{ lineId: r.lines[0]!.id, qtyApproved: '41' }],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await ops.post(`/requisitions/${r.id}/approve`, {
            lines: r.lines.map((l) => ({ lineId: l.id, qtyApproved: '0' })),
          })
        ).status,
      ).toBe(400);
      const a = await ops.post(`/requisitions/${r.id}/approve`, {
        lines: [{ lineId: r.lines[0]!.id, qtyApproved: '30' }],
      });
      expect(a.status, JSON.stringify(a.body)).toBe(200);
      const lines = body(a).lines;
      expect(body(a).status).toBe('APPROVED');
      expect(lines.find((l) => l.productId === seeds.id)!.qtyApproved).toBe('30');
      expect(lines.find((l) => l.productId === fertilizer.id)!.qtyApproved).toBe('10'); // as asked
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'REQUISITION_APPROVED', entityId: r.id },
        }),
      ).toBe(1);
      expect((await ops.post(`/requisitions/${r.id}/approve`, {})).status).toBe(409);
    });

    it('can be rejected with a reason, and a rejected or cancelled one goes nowhere', async () => {
      const r = await submitted();
      expect((await ops.post(`/requisitions/${r.id}/reject`, {})).status).toBe(400);
      const rej = await ops.post(`/requisitions/${r.id}/reject`, { note: 'Use what you have' });
      expect(rej.body).toMatchObject({ status: 'REJECTED' });
      expect((await ops.post(`/requisitions/${r.id}/approve`, {})).status).toBe(409);
      expect((await akure.post(`/requisitions/${r.id}/cancel`, { reason: 'x' })).status).toBe(409);
      const c = await submitted();
      const cancelled = await akure.post(`/requisitions/${c.id}/cancel`, {
        reason: 'No longer needed',
      });
      expect(cancelled.body).toMatchObject({ status: 'CANCELLED' });
      expect(
        await t.prisma.approvalRequest.count({ where: { entityId: c.id, status: 'PENDING' } }),
      ).toBe(0);
      expect((await ops.post(`/requisitions/${c.id}/approve`, {})).status).toBe(409);
      expect((await ibadan.post(`/requisitions/${c.id}/cancel`, { reason: 'x' })).status).toBe(404);
    });
  });

  describe('issuing and receiving', () => {
    it('the store issues some of what was approved as a transfer, then the rest; never more than approved', async () => {
      const r = await approved({ lineIndex: 0, qty: '30' }); // 30 seeds, 10 fertilizer
      const seedLine = r.lines.find((l) => l.productId === seeds.id)!.id;
      const fertLine = r.lines.find((l) => l.productId === fertilizer.id)!.id;
      expect(
        (
          await odaStaff.post(`/requisitions/${r.id}/issue`, {
            lines: [{ lineId: seedLine, qty: '10' }],
          })
        ).status,
      ).toBe(404); // cannot even see it
      expect(
        (
          await akure.post(`/requisitions/${r.id}/issue`, {
            lines: [{ lineId: seedLine, qty: '10' }],
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await cathedralStaff.post(`/requisitions/${r.id}/issue`, {
            lines: [{ lineId: seedLine, qty: '31' }],
          })
        ).status,
      ).toBe(400);
      const first = await cathedralStaff.post(`/requisitions/${r.id}/issue`, {
        lines: [
          { lineId: seedLine, qty: '20' },
          { lineId: fertLine, qty: '10' },
        ],
      });
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      expect(first.body).toMatchObject({ status: 'PARTIALLY_ISSUED' });
      expect(body(first).transfers).toHaveLength(1);
      expect(body(first).transfers[0]).toMatchObject({ status: 'APPROVED' });
      const tr = await t.prisma.transfer.findUniqueOrThrow({
        where: { id: body(first).transfers[0]!.id },
        include: { lines: true },
      });
      expect(tr).toMatchObject({
        kind: 'REQUISITION',
        requisitionId: r.id,
        fromLocationId: cathedral,
        toLocationId: akureStore,
      });
      expect(tr.lines.map((l) => l.qtyRequested.toString()).sort()).toEqual(['10', '20']);
      expect(
        (
          await cathedralStaff.post(`/requisitions/${r.id}/issue`, {
            lines: [{ lineId: seedLine, qty: '11' }],
          })
        ).status,
      ).toBe(400); // only 10 left
      const second = await cathedralStaff.post(`/requisitions/${r.id}/issue`, {
        lines: [{ lineId: seedLine, qty: '10' }],
      });
      expect(second.body).toMatchObject({ status: 'ISSUED' });
      expect(
        (
          await cathedralStaff.post(`/requisitions/${r.id}/issue`, {
            lines: [{ lineId: seedLine, qty: '1' }],
          })
        ).status,
      ).toBe(409);
      expect(moneyKeys(second.body)).toEqual([]);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'REQUISITION_ISSUED', entityId: r.id } }),
      ).toBe(2);
    });

    it('a short dispatch gives the difference back so it can be issued again; the farm receives what was sent', async () => {
      const r = await approved(); // 40 seeds, 10 fertilizer
      const seedLine = r.lines.find((l) => l.productId === seeds.id)!.id;
      const issued = body(
        await cathedralStaff.post(`/requisitions/${r.id}/issue`, {
          lines: [{ lineId: seedLine, qty: '40' }],
        }),
      );
      expect(issued.status).toBe('PARTIALLY_ISSUED'); // fertilizer not yet
      const tr = await t.prisma.transfer.findUniqueOrThrow({
        where: { id: issued.transfers[0]!.id },
        include: { lines: true },
      });
      const beforeFarm = await ledgerSum(t, seeds.id, akureStore);
      const d = await withKey(cathedralStaff, `/transfers/${tr.id}/dispatch`, {
        lines: [{ lineId: tr.lines[0]!.id, qtySent: '35' }],
      });
      expect(d.status, JSON.stringify(d.body)).toBe(200);
      let now = body(await akure.get(`/requisitions/${r.id}`));
      expect(now.lines.find((l) => l.productId === seeds.id)!.qtyIssued).toBe('35');
      const again = await cathedralStaff.post(`/requisitions/${r.id}/issue`, {
        lines: [
          { lineId: seedLine, qty: '5' },
          { lineId: r.lines.find((l) => l.productId === fertilizer.id)!.id, qty: '10' },
        ],
      });
      expect(again.status, JSON.stringify(again.body)).toBe(200);
      expect(again.body).toMatchObject({ status: 'ISSUED' });
      // the farm manager receives the first transfer
      const rec = await withKey(akure, `/transfers/${tr.id}/receive`, { receiveAll: true });
      expect(rec.status, JSON.stringify(rec.body)).toBe(200);
      expect(Number(await ledgerSum(t, seeds.id, akureStore)) - Number(beforeFarm)).toBe(35);
      now = body(await akure.get(`/requisitions/${r.id}`));
      expect(now.transfers).toHaveLength(2);
      expect(now.transfers.map((x) => x.status).sort()).toEqual(['APPROVED', 'RECEIVED']);
    });

    it('cancelling a transfer that has not been sent gives the quantities back to the requisition', async () => {
      const r = await approved();
      const issued = body(
        await cathedralStaff.post(`/requisitions/${r.id}/issue`, {
          lines: r.lines.map((l) => ({ lineId: l.id, qty: l.qtyApproved! })),
        }),
      );
      expect(issued.status).toBe('ISSUED');
      const c = await withKey(cathedralStaff, `/transfers/${issued.transfers[0]!.id}/cancel`, {
        reason: 'Wrong day',
      });
      expect(c.status, JSON.stringify(c.body)).toBe(200);
      const back = body(await akure.get(`/requisitions/${r.id}`));
      expect(back.status).toBe('APPROVED');
      expect(back.lines.every((l) => l.qtyIssued === '0')).toBe(true);
    });
  });

  describe('sending unused items back (docs/13 #2)', () => {
    /** A requisition fully issued and received at the farm: 40 seeds and 10 fertilizer at Akure. */
    const atTheFarm = async () => {
      const r = await approved();
      const issued = body(
        await cathedralStaff.post(`/requisitions/${r.id}/issue`, {
          lines: r.lines.map((l) => ({ lineId: l.id, qty: l.qtyApproved! })),
        }),
      );
      const trId = issued.transfers[0]!.id;
      expect((await withKey(cathedralStaff, `/transfers/${trId}/dispatch`, {})).status).toBe(200);
      expect(
        (await withKey(akure, `/transfers/${trId}/receive`, { receiveAll: true })).status,
      ).toBe(200);
      return body(await akure.get(`/requisitions/${r.id}`));
    };
    const lineOf = (r: Req, productId: string) => r.lines.find((l) => l.productId === productId)!;

    it('the farm sends part back; the store receives it, and the requisition shows issued, returned and kept', async () => {
      const r = await atTheFarm();
      const seedsAtStore = await ledgerSum(t, seeds.id, cathedral);
      const seedsAtFarm = await ledgerSum(t, seeds.id, akureStore);
      const ret = await akure.post(`/requisitions/${r.id}/returns`, {
        lines: [{ lineId: lineOf(r, seeds.id).id, qty: '15' }],
      });
      expect(ret.status, JSON.stringify(ret.body)).toBe(201);
      expect(ret.body).toMatchObject({
        kind: 'REQUISITION_RETURN',
        requisitionId: r.id,
        fromLocationId: akureStore,
        toLocationId: cathedral,
      });
      expect(moneyKeys(ret.body)).toEqual([]);
      // the normal flow: approved (setting) or waiting, then dispatched at the farm, received at the store
      if (ret.body.status === 'PENDING_APPROVAL')
        expect((await ops.post(`/approvals/${ret.body.pendingApprovalId}/approve`)).status).toBe(
          200,
        );
      const d = await withKey(akure, `/transfers/${ret.body.id}/dispatch`, {});
      expect(d.status, JSON.stringify(d.body)).toBe(200);
      const rec = await withKey(cathedralStaff, `/transfers/${ret.body.id}/receive`, {
        receiveAll: true,
      });
      expect(rec.status, JSON.stringify(rec.body)).toBe(200);
      expect(Number(await ledgerSum(t, seeds.id, cathedral)) - Number(seedsAtStore)).toBe(15);
      expect(Number(seedsAtFarm) - Number(await ledgerSum(t, seeds.id, akureStore))).toBe(15);

      const now = body(await akure.get(`/requisitions/${r.id}`)) as Req & {
        lines: { productId: string; qtyIssued: string; qtyReturned: string; qtyNet: string }[];
      };
      expect(now.lines.find((l) => l.productId === seeds.id)).toMatchObject({
        qtyIssued: '40',
        qtyReturned: '15.000',
        qtyNet: '25.000',
      });
      // a return never gives quantity back to the requisition
      expect(now.status).toBe('ISSUED');
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'REQUISITION_RETURN_CREATED', entityId: r.id },
        }),
      ).toBe(1);
    });

    it('never more than was issued less what is already returning; only the farm or the Admin and Ops', async () => {
      const r = await atTheFarm();
      const seedLine = lineOf(r, seeds.id).id;
      const first = await akure.post(`/requisitions/${r.id}/returns`, {
        lines: [{ lineId: seedLine, qty: '30' }],
      });
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      const over = await akure.post(`/requisitions/${r.id}/returns`, {
        lines: [{ lineId: seedLine, qty: '11' }],
      });
      expect(over.status).toBe(400);
      expect(JSON.stringify(over.body)).toMatch(/Only 10 of/);
      expect(
        (
          await cathedralStaff.post(`/requisitions/${r.id}/returns`, {
            lines: [{ lineId: seedLine, qty: '1' }],
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await ibadan.post(`/requisitions/${r.id}/returns`, {
            lines: [{ lineId: seedLine, qty: '1' }],
          })
        ).status,
      ).toBe(404);
      // cancelling the first return frees its quantity again, and leaves what was issued alone
      expect(
        (
          await withKey(akure, `/transfers/${first.body.id}/cancel`, {
            reason: 'Kept them after all',
          })
        ).status,
      ).toBe(200);
      const after = body(await akure.get(`/requisitions/${r.id}`));
      expect(lineOf(after, seeds.id).qtyIssued).toBe('40');
      expect(
        (
          await akure.post(`/requisitions/${r.id}/returns`, {
            lines: [{ lineId: seedLine, qty: '40' }],
          })
        ).status,
      ).toBe(201);
    });

    it('is refused before anything was issued', async () => {
      const r = await approved();
      const res = await akure.post(`/requisitions/${r.id}/returns`, {
        lines: [{ lineId: r.lines[0]!.id, qty: '1' }],
      });
      expect(res.status).toBe(409);
    });
  });

  describe('who sees what', () => {
    it('the farm that asked and the store asked see it; another farm and store do not; the Admin sees all', async () => {
      const r = await submitted();
      expect((await akure.get(`/requisitions/${r.id}`)).status).toBe(200);
      expect((await cathedralStaff.get(`/requisitions/${r.id}`)).status).toBe(200);
      expect((await ibadan.get(`/requisitions/${r.id}`)).status).toBe(404);
      expect((await odaStaff.get(`/requisitions/${r.id}`)).status).toBe(404);
      expect((await supply.get(`/requisitions/${r.id}`)).status).toBe(403);
      const ids = async (c: Client) =>
        ((await c.get('/requisitions?pageSize=200')).body as { items: { id: string }[] }).items.map(
          (i) => i.id,
        );
      expect(await ids(akure)).toContain(r.id);
      expect(await ids(cathedralStaff)).toContain(r.id);
      expect(await ids(ibadan)).not.toContain(r.id);
      expect(await ids(odaStaff)).not.toContain(r.id);
      expect(await ids(admin)).toContain(r.id);
      void oda;
      expect(
        (
          (await akure.get('/requisitions?status=SUBMITTED')).body as {
            items: { status: string }[];
          }
        ).items.every((i) => i.status === 'SUBMITTED'),
      ).toBe(true);
    });
  });
});
