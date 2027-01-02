import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { inDays, ledgerSum, locationId, mkBatch, mkProduct } from '../helpers/fixtures';

describe('transfers: full lifecycle', () => {
  let t: TestApp;
  let inv: InventoryService;
  let cat: string;
  let oda: string;
  let akr: string;
  let adminId: string;
  let n = 0;

  beforeAll(async () => {
    t = await startTestApp();
    inv = t.app.get(InventoryService);
    cat = await locationId(t, 'LOC-CAT');
    oda = await locationId(t, 'LOC-ODA');
    akr = await locationId(t, 'LOC-AKR');
    adminId = (await t.createUser({ role: Role.ADMIN })).id;
  });
  afterAll(async () => {
    await t?.close();
  });

  const key = () => `idem-${Date.now()}-${++n}-${Math.random().toString(36).slice(2, 8)}`;
  const withKey = async (
    c: Awaited<ReturnType<TestApp['as']>>,
    url: string,
    body: object,
    k = key(),
  ) => {
    const res = await t
      .http()
      .post(`/api/v1${url}`)
      .set('Cookie', c.cookie)
      .set('X-CSRF-Token', c.csrf)
      .set('Idempotency-Key', k)
      .send(body);
    return res;
  };
  const stock = async (
    productId: string,
    locId: string,
    qty: string,
    cost: string,
    batchId?: string,
  ) =>
    t.prisma.$transaction((tx) =>
      inv.post(tx, {
        type: 'OPENING',
        productId,
        locationId: locId,
        batchId,
        qty,
        unitCost: cost,
        refType: 'Test',
        refId: 'seed',
        createdById: adminId,
      }),
    );
  const onHand = async (productId: string, locId: string) =>
    (
      await t.prisma.stockBalance.findUnique({
        where: { productId_locationId: { productId, locationId: locId } },
      })
    )?.qtyOnHand.toFixed(3) ?? '0.000';

  const setup = async () => {
    const attCat = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const attOda = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] });
    const ops = await t.createUser({ role: Role.OPS_MANAGER });
    return {
      attCat,
      attOda,
      ops,
      cCat: await t.as(attCat),
      cOda: await t.as(attOda),
      cOps: await t.as(ops),
    };
  };

  it('happy path: create, submit, approve, dispatch, receive, with stock and cost moving correctly', async () => {
    const { cCat, cOda, cOps } = await setup();
    const p = await mkProduct(t, { name: 'Maize seed 5kg' });
    await stock(p.id, cat, '50', '1000');
    await stock(p.id, oda, '10', '1200'); // destination already has stock at a different cost

    const created = await cCat.post('/transfers', {
      fromLocationId: cat,
      toLocationId: oda,
      notes: 'Oda is low',
      lines: [{ productId: p.id, qtyRequested: '20' }],
    });
    expect(created.status).toBe(201);
    expect(created.body.number).toMatch(/^TRF-\d{4}-\d{6}$/);
    expect(created.body.status).toBe('DRAFT');
    const id = created.body.id;

    expect((await cCat.post(`/transfers/${id}/submit`)).body.status).toBe('PENDING_APPROVAL');
    expect((await cCat.post(`/transfers/${id}/approve`)).status).toBe(403); // requester cannot approve own
    const approved = await cOps.post(`/transfers/${id}/approve`);
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('APPROVED');
    // The transfer shows what each place holds now, so the screen can say what it will do to stock.
    const before = await cCat.get(`/transfers/${id}`);
    expect(before.body.lines[0]).toMatchObject({ onHandAtSource: '50', onHandAtDestination: '10' });

    // The destination cannot dispatch; the source can.
    expect((await withKey(cOda, `/transfers/${id}/dispatch`, {})).status).toBe(403);
    const dispatched = await withKey(cCat, `/transfers/${id}/dispatch`, {});
    expect(dispatched.status).toBe(200);
    expect(dispatched.body.status).toBe('DISPATCHED');
    expect(await onHand(p.id, cat)).toBe('30.000');
    expect(await onHand(p.id, oda)).toBe('10.000'); // not arrived yet
    // Sent and not received: the stock list shows it on the way at both ends.
    const row = async (c: typeof cOps, loc: string) =>
      (await c.get(`/stock?locationId=${loc}&q=${encodeURIComponent(p.name)}`)).body.items.find(
        (i: { productId: string }) => i.productId === p.id,
      );
    expect(await row(cOps, oda)).toMatchObject({
      qtyOnHand: '10',
      onTheWayIn: '20',
      onTheWayOut: '0',
    });
    expect(await row(cOps, cat)).toMatchObject({
      qtyOnHand: '30',
      onTheWayIn: '0',
      onTheWayOut: '20',
    });

    // The source cannot receive; the destination can.
    expect((await withKey(cCat, `/transfers/${id}/receive`, { receiveAll: true })).status).toBe(
      403,
    );
    const received = await withKey(cOda, `/transfers/${id}/receive`, { receiveAll: true });
    expect(received.status).toBe(200);
    expect(received.body.status).toBe('RECEIVED');
    expect(await onHand(p.id, oda)).toBe('30.000');
    expect(await row(cOps, oda)).toMatchObject({ onTheWayIn: '0' });
    // 10 @ 1200 + 20 @ 1000 -> (12000 + 20000) / 30 = 1066.6667 at the destination (cost from the source).
    expect(
      (
        await t.prisma.stockBalance.findUniqueOrThrow({
          where: { productId_locationId: { productId: p.id, locationId: oda } },
        })
      ).avgCost.toFixed(4),
    ).toBe('1066.6667');

    expect(await ledgerSum(t, p.id, cat)).toBe('30');
    const types = (
      await t.prisma.stockMovement.findMany({
        where: { refType: 'Transfer', refId: id },
        orderBy: { at: 'asc' },
      })
    ).map((m) => m.type);
    expect(types).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
    for (const action of [
      'TRANSFER_CREATED',
      'TRANSFER_SUBMITTED',
      'TRANSFER_APPROVED',
      'TRANSFER_DISPATCHED',
      'TRANSFER_RECEIVED',
    ]) {
      expect(await t.prisma.auditLog.count({ where: { entityId: id, action } }), action).toBe(1);
    }
  });

  it('Admin/Ops transfers skip approval', async () => {
    const { cOps } = await setup();
    const p = await mkProduct(t);
    await stock(p.id, cat, '5', '10');
    const created = await cOps.post('/transfers', {
      fromLocationId: cat,
      toLocationId: oda,
      lines: [{ productId: p.id, qtyRequested: '2' }],
    });
    const submitted = await cOps.post(`/transfers/${created.body.id}/submit`);
    expect(submitted.body.status).toBe('APPROVED');
    expect(await t.prisma.approvalRequest.count({ where: { entityId: created.body.id } })).toBe(0);
  });

  it('a rejected transfer goes back to draft and can be edited and resubmitted', async () => {
    const { cCat, cOps } = await setup();
    const p = await mkProduct(t);
    const c = await cCat.post('/transfers', {
      fromLocationId: cat,
      toLocationId: oda,
      lines: [{ productId: p.id, qtyRequested: '9' }],
    });
    const id = c.body.id;
    await cCat.post(`/transfers/${id}/submit`);
    expect((await cOps.post(`/transfers/${id}/reject`, {})).status).toBe(400); // reason needed
    const rej = await cOps.post(`/transfers/${id}/reject`, { note: 'Too much, send 4' });
    expect(rej.body.status).toBe('DRAFT');
    const edited = await cCat.patch(`/transfers/${id}`, {
      version: rej.body.version,
      lines: [{ productId: p.id, qtyRequested: '4' }],
    });
    expect(edited.status).toBe(200);
    expect(edited.body.lines[0].qtyRequested).toBe('4');
    expect((await cCat.post(`/transfers/${id}/submit`)).body.status).toBe('PENDING_APPROVAL');
  });

  it('batch products: FEFO allocation splits the line per batch, and receiving keeps the batches', async () => {
    const { cCat, cOda, cOps } = await setup();
    const p = await mkProduct(t, { kind: 'AGROCHEMICAL', tracksBatch: true });
    const early = await mkBatch(t, p.id, 'E1', { expiry: inDays(30) });
    const late = await mkBatch(t, p.id, 'L1', { expiry: inDays(540) });
    await stock(p.id, cat, '3', '100', early.id);
    await stock(p.id, cat, '10', '110', late.id);

    const c = await cOps.post('/transfers', {
      fromLocationId: cat,
      toLocationId: oda,
      lines: [{ productId: p.id, qtyRequested: '5' }],
    });
    await cOps.post(`/transfers/${c.body.id}/submit`);
    const d = await withKey(cOps, `/transfers/${c.body.id}/dispatch`, {});
    expect(d.status).toBe(200);
    const lines = d.body.lines as { batchNo: string; qtySent: string }[];
    expect(lines.map((l) => [l.batchNo, l.qtySent]).sort()).toEqual([
      ['E1', '3'],
      ['L1', '2'],
    ]);

    await withKey(cOda, `/transfers/${c.body.id}/receive`, { receiveAll: true });
    const dest = await t.prisma.batchBalance.findMany({
      where: { locationId: oda, batch: { productId: p.id } },
    });
    expect(Object.fromEntries(dest.map((b) => [b.batchId, b.qty.toFixed(3)]))).toEqual({
      [early.id]: '3.000',
      [late.id]: '2.000',
    });
    void cCat;
  });

  it('a shortfall is received as such, and booked as a transit loss only after Ops/Admin approve it', async () => {
    const { cCat, cOda, cOps } = await setup();
    const p = await mkProduct(t);
    await stock(p.id, cat, '20', '500');
    const c = await cOps.post('/transfers', {
      fromLocationId: cat,
      toLocationId: oda,
      lines: [{ productId: p.id, qtyRequested: '10' }],
    });
    await cOps.post(`/transfers/${c.body.id}/submit`);
    const d = await withKey(cOps, `/transfers/${c.body.id}/dispatch`, {});
    const lineId = d.body.lines[0].id;

    // A shortfall without a note is refused.
    expect(
      (
        await withKey(cOda, `/transfers/${c.body.id}/receive`, {
          lines: [{ lineId, qtyReceived: '8' }],
        })
      ).status,
    ).toBe(400);
    const r = await withKey(cOda, `/transfers/${c.body.id}/receive`, {
      lines: [{ lineId, qtyReceived: '8', discrepancyNote: '2 bags torn in the van' }],
    });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('RECEIVED_WITH_DISCREPANCY');
    expect(await onHand(p.id, oda)).toBe('8.000');
    expect(await onHand(p.id, cat)).toBe('10.000');
    expect(r.body.pendingApprovalId).toBeTruthy();

    // The receiver cannot approve their own loss report; Ops can.
    expect((await cOda.post(`/approvals/${r.body.pendingApprovalId}/approve`)).status).toBe(403);
    expect((await cCat.post(`/approvals/${r.body.pendingApprovalId}/approve`)).status).toBe(403);
    expect((await cOps.post(`/approvals/${r.body.pendingApprovalId}/approve`)).status).toBe(200);

    const moves = await t.prisma.stockMovement.findMany({
      where: { refType: 'Transfer', refId: c.body.id, locationId: oda },
      orderBy: [{ at: 'asc' }, { id: 'asc' }],
    });
    expect(moves.map((m) => [m.type, m.qty.toFixed(3)])).toEqual([
      ['TRANSFER_IN', '8.000'],
      ['TRANSFER_IN', '2.000'],
      ['WASTE', '-2.000'],
    ]);
    expect(moves[2]!.totalCost.toFixed(2)).toBe('1000.00'); // 2 x 500, visible to the owner
    expect(moves[2]!.reason).toBe('Transit loss');
    expect(await onHand(p.id, oda)).toBe('8.000'); // the loss nets out; only what arrived is on hand
  });

  it("the Admin's own transfer is approved as it is sent: nothing waits in the inbox", async () => {
    const admin = await t.createUser({ role: Role.ADMIN });
    const cAdmin = await t.as(admin);
    const p = await mkProduct(t);
    await stock(p.id, cat, '20', '5');
    const c = await cAdmin.post('/transfers', {
      fromLocationId: cat,
      toLocationId: oda,
      lines: [{ productId: p.id, qtyRequested: '4' }],
    });
    const s = await cAdmin.post(`/transfers/${c.body.id}/submit`);
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body.status).toBe('APPROVED');
    expect(
      await t.prisma.approvalRequest.count({
        where: { entityType: 'Transfer', entityId: c.body.id, status: 'PENDING' },
      }),
    ).toBe(0);
  });

  it('cannot receive more than was sent', async () => {
    const { cOda, cOps } = await setup();
    const p = await mkProduct(t);
    await stock(p.id, cat, '20', '5');
    const c = await cOps.post('/transfers', {
      fromLocationId: cat,
      toLocationId: oda,
      lines: [{ productId: p.id, qtyRequested: '10' }],
    });
    await cOps.post(`/transfers/${c.body.id}/submit`);
    const d = await withKey(cOps, `/transfers/${c.body.id}/dispatch`, {});
    const res = await withKey(cOda, `/transfers/${c.body.id}/receive`, {
      lines: [{ lineId: d.body.lines[0].id, qtyReceived: '11' }],
    });
    expect(res.status).toBe(409);
    expect(await onHand(p.id, oda)).toBe('0.000');
  });

  it('dispatch with not enough stock fails cleanly and leaves the transfer approved', async () => {
    const { cOps } = await setup();
    const p = await mkProduct(t);
    await stock(p.id, cat, '3', '5');
    const c = await cOps.post('/transfers', {
      fromLocationId: cat,
      toLocationId: oda,
      lines: [{ productId: p.id, qtyRequested: '10' }],
    });
    await cOps.post(`/transfers/${c.body.id}/submit`);
    const d = await withKey(cOps, `/transfers/${c.body.id}/dispatch`, {});
    expect(d.status).toBe(409);
    expect(d.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect((await cOps.get(`/transfers/${c.body.id}`)).body.status).toBe('APPROVED');
    expect(await onHand(p.id, cat)).toBe('3.000');
    // sending part of the request is allowed
    const partial = await withKey(cOps, `/transfers/${c.body.id}/dispatch`, {
      lines: [{ lineId: c.body.lines[0].id, qtySent: '3' }],
    });
    expect(partial.status).toBe(200);
    expect(partial.body.lines[0].qtySent).toBe('3');
  });

  it('idempotency: a retried dispatch does not move stock twice; a missing or reused key is refused', async () => {
    const { cOps } = await setup();
    const p = await mkProduct(t);
    await stock(p.id, cat, '10', '5');
    const c = await cOps.post('/transfers', {
      fromLocationId: cat,
      toLocationId: oda,
      lines: [{ productId: p.id, qtyRequested: '4' }],
    });
    await cOps.post(`/transfers/${c.body.id}/submit`);

    expect((await cOps.post(`/transfers/${c.body.id}/dispatch`, {})).status).toBe(400); // no Idempotency-Key
    const k = key();
    const first = await withKey(cOps, `/transfers/${c.body.id}/dispatch`, {}, k);
    const retry = await withKey(cOps, `/transfers/${c.body.id}/dispatch`, {}, k);
    expect(first.status).toBe(200);
    expect(retry.status).toBe(200);
    expect(retry.headers['idempotent-replay']).toBe('true');
    expect(retry.body.id).toBe(first.body.id);
    expect(await onHand(p.id, cat)).toBe('6.000');
    expect(
      await t.prisma.stockMovement.count({ where: { refType: 'Transfer', refId: c.body.id } }),
    ).toBe(1);
    // same key, different body
    expect((await withKey(cOps, `/transfers/${c.body.id}/dispatch`, { lines: [] }, k)).status).toBe(
      400,
    );
    // a new key on an already dispatched transfer is refused by the state machine, not run again
    expect((await withKey(cOps, `/transfers/${c.body.id}/dispatch`, {})).status).toBe(409);
  });

  it('two simultaneous dispatches of one transfer: exactly one runs', async () => {
    const { cOps } = await setup();
    const p = await mkProduct(t);
    await stock(p.id, cat, '10', '5');
    const c = await cOps.post('/transfers', {
      fromLocationId: cat,
      toLocationId: oda,
      lines: [{ productId: p.id, qtyRequested: '4' }],
    });
    await cOps.post(`/transfers/${c.body.id}/submit`);
    const results = await Promise.all([
      withKey(cOps, `/transfers/${c.body.id}/dispatch`, {}),
      withKey(cOps, `/transfers/${c.body.id}/dispatch`, {}),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await onHand(p.id, cat)).toBe('6.000');
  });

  it('cancel works before dispatch (and cancels the approval), not after', async () => {
    const { cCat, cOps } = await setup();
    const p = await mkProduct(t);
    await stock(p.id, cat, '10', '5');
    const c = await cCat.post('/transfers', {
      fromLocationId: cat,
      toLocationId: oda,
      lines: [{ productId: p.id, qtyRequested: '4' }],
    });
    await cCat.post(`/transfers/${c.body.id}/submit`);
    expect((await cCat.post(`/transfers/${c.body.id}/cancel`, {})).status).toBe(400);
    const cancelled = await cCat.post(`/transfers/${c.body.id}/cancel`, {
      reason: 'Customer cancelled',
    });
    expect(cancelled.body.status).toBe('CANCELLED');
    expect(
      (await t.prisma.approvalRequest.findFirstOrThrow({ where: { entityId: c.body.id } })).status,
    ).toBe('CANCELLED');
    expect((await cOps.post(`/transfers/${c.body.id}/approve`)).status).toBe(409);

    const c2 = await cOps.post('/transfers', {
      fromLocationId: cat,
      toLocationId: oda,
      lines: [{ productId: p.id, qtyRequested: '4' }],
    });
    await cOps.post(`/transfers/${c2.body.id}/submit`);
    await withKey(cOps, `/transfers/${c2.body.id}/dispatch`, {});
    expect(
      (await cOps.post(`/transfers/${c2.body.id}/cancel`, { reason: 'too late' })).status,
    ).toBe(409);
  });

  it('scope: attendants only see and create transfers involving their own location', async () => {
    const { cCat, cOda } = await setup();
    const farm = await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] });
    const cFarm = await t.as(farm);
    const p = await mkProduct(t);

    // neither end is theirs
    const notMine = await cCat.post('/transfers', {
      fromLocationId: oda,
      toLocationId: akr,
      lines: [{ productId: p.id, qtyRequested: '1' }],
    });
    expect(notMine.status).toBe(403);

    const mine = await cCat.post('/transfers', {
      fromLocationId: cat,
      toLocationId: akr,
      lines: [{ productId: p.id, qtyRequested: '1' }],
    });
    expect(mine.status).toBe(201);
    expect((await cFarm.get(`/transfers/${mine.body.id}`)).status).toBe(200); // destination is the farm
    expect((await cOda.get(`/transfers/${mine.body.id}`)).status).toBe(404); // unrelated store
    const odaList = (await cOda.get('/transfers')).body.items.map((x: { id: string }) => x.id);
    expect(odaList).not.toContain(mine.body.id);
    expect((await cFarm.get('/transfers')).body.items.map((x: { id: string }) => x.id)).toContain(
      mine.body.id,
    );
  });

  it('validation: same location, hidden location, duplicates, services, fractional quantities', async () => {
    const { cOps } = await setup();
    const p = await mkProduct(t);
    const svc = await mkProduct(t, { type: 'SERVICE' });
    const piggery = await locationId(t, 'LOC-PIG-RECV');
    const line = { productId: p.id, qtyRequested: '1' };
    expect(
      (await cOps.post('/transfers', { fromLocationId: cat, toLocationId: cat, lines: [line] }))
        .status,
    ).toBe(400);
    expect(
      (await cOps.post('/transfers', { fromLocationId: cat, toLocationId: piggery, lines: [line] }))
        .status,
    ).toBe(400);
    expect(
      (
        await cOps.post('/transfers', {
          fromLocationId: cat,
          toLocationId: oda,
          lines: [line, line],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await cOps.post('/transfers', {
          fromLocationId: cat,
          toLocationId: oda,
          lines: [{ productId: svc.id, qtyRequested: '1' }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await cOps.post('/transfers', {
          fromLocationId: cat,
          toLocationId: oda,
          lines: [{ productId: p.id, qtyRequested: '1.5' }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await cOps.post('/transfers', {
          fromLocationId: cat,
          toLocationId: oda,
          lines: [{ productId: p.id, qtyRequested: '0' }],
        })
      ).status,
    ).toBe(400);
    expect(
      (await cOps.post('/transfers', { fromLocationId: cat, toLocationId: oda, lines: [] })).status,
    ).toBe(400);
  });

  it('money visibility: attendants never see transfer line costs; Ops do', async () => {
    const { cCat, cOps } = await setup();
    const p = await mkProduct(t);
    await stock(p.id, cat, '10', '777');
    const c = await cOps.post('/transfers', {
      fromLocationId: cat,
      toLocationId: oda,
      lines: [{ productId: p.id, qtyRequested: '2' }],
    });
    await cOps.post(`/transfers/${c.body.id}/submit`);
    await withKey(cOps, `/transfers/${c.body.id}/dispatch`, {});
    const asOps = await cOps.get(`/transfers/${c.body.id}`);
    expect(asOps.body.lines[0].unitCost).toBe('777');
    const asAttendant = await cCat.get(`/transfers/${c.body.id}`);
    expect(asAttendant.status).toBe(200);
    expect(JSON.stringify(asAttendant.body)).not.toMatch(/unitCost|avgCost|totalCost/);
  });
});
