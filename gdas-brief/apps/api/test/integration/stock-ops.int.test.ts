import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { ledgerSum, locationId, mkBatch, mkProduct } from '../helpers/fixtures';

describe('stock counts, adjustments, batches, stock views', () => {
  let t: TestApp;
  let inv: InventoryService;
  let cat: string;
  let oda: string;
  let adminId: string;

  beforeAll(async () => {
    t = await startTestApp();
    inv = t.app.get(InventoryService);
    cat = await locationId(t, 'LOC-CAT');
    oda = await locationId(t, 'LOC-ODA');
    adminId = (await t.createUser({ role: Role.ADMIN })).id;
  });
  afterAll(async () => {
    await t?.close();
  });

  const seed = (productId: string, locId: string, qty: string, cost: string, batchId?: string) =>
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
  const sell = (productId: string, locId: string, qty: string) =>
    t.prisma.$transaction((tx) =>
      inv.issue(tx, {
        type: 'SALE',
        productId,
        locationId: locId,
        qty,
        refType: 'Test',
        refId: 'sale',
        createdById: adminId,
      }),
    );
  const onHand = async (productId: string, locId: string) =>
    (
      await t.prisma.stockBalance.findUnique({
        where: { productId_locationId: { productId, locationId: locId } },
      })
    )?.qtyOnHand.toFixed(3) ?? '0.000';
  const people = async () => {
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const ops = await t.createUser({ role: Role.OPS_MANAGER });
    const admin = await t.createUser({ role: Role.ADMIN });
    return {
      att,
      ops,
      admin,
      cAtt: await t.as(att),
      cOps: await t.as(ops),
      cAdmin: await t.as(admin),
    };
  };

  describe('stock counts', () => {
    it('blind count by an attendant; Ops reviews variances with value; approval posts the adjustments', async () => {
      const { cAtt, cOps } = await people();
      const a = await mkProduct(t, { name: 'Count A' });
      const b = await mkProduct(t, { name: 'Count B' });
      const c = await mkProduct(t, { name: 'Count C' });
      await seed(a.id, cat, '10', '100');
      await seed(b.id, cat, '8', '50');
      await seed(c.id, cat, '5', '20');

      const created = await cAtt.post('/stock-counts', {
        locationId: cat,
        scope: 'SELECTED',
        productIds: [a.id, b.id, c.id],
      });
      expect(created.status).toBe(201);
      expect(created.body.number).toMatch(/^CNT-\d{4}-\d{6}$/);
      expect(created.body.blind).toBe(true);
      expect(JSON.stringify(created.body.lines)).not.toMatch(
        /expectedQty|varianceQty|varianceValue":"/,
      ); // blind: nothing about the books
      const asOps = await cOps.get(`/stock-counts/${created.body.id}`);
      expect(
        asOps.body.lines.every((l: { expectedQty: string }) => l.expectedQty !== undefined),
      ).toBe(true);

      const lineOf = (name: string) =>
        created.body.lines.find((l: { product: { name: string } }) => l.product.name === name)
          .id as string;
      const put = await cAtt.put(`/stock-counts/${created.body.id}/lines`, {
        lines: [
          { lineId: lineOf('Count A'), countedQty: '9' },
          { lineId: lineOf('Count B'), countedQty: '10' },
          { lineId: lineOf('Count C'), countedQty: '5' },
        ],
      });
      expect(put.status).toBe(200);

      const submitted = await cAtt.post(`/stock-counts/${created.body.id}/submit`);
      expect(submitted.body.status).toBe('SUBMITTED');
      expect(submitted.body.pendingApprovalId).toBeTruthy();
      expect(await onHand(a.id, cat)).toBe('10.000'); // nothing posted yet

      expect((await cAtt.post(`/stock-counts/${created.body.id}/approve`)).status).toBe(403);
      const review = await cOps.get(`/stock-counts/${created.body.id}`);
      const varOf = (name: string) =>
        review.body.lines.find((l: { product: { name: string } }) => l.product.name === name);
      expect(varOf('Count A')).toMatchObject({ varianceQty: '-1', varianceValue: '-100.00' });
      expect(varOf('Count B')).toMatchObject({ varianceQty: '2', varianceValue: '100.00' });

      expect((await cOps.post(`/stock-counts/${created.body.id}/approve`)).body.status).toBe(
        'APPROVED',
      );
      expect(await onHand(a.id, cat)).toBe('9.000');
      expect(await onHand(b.id, cat)).toBe('10.000');
      expect(await onHand(c.id, cat)).toBe('5.000');
      const types = (
        await t.prisma.stockMovement.findMany({
          where: { refType: 'StockCount', refId: created.body.id },
        })
      )
        .map((m) => m.type)
        .sort();
      expect(types).toEqual(['ADJUSTMENT_IN', 'ADJUSTMENT_OUT']);
    });

    it('a count with no variance closes by itself and posts nothing', async () => {
      const { cAtt } = await people();
      const p = await mkProduct(t);
      await seed(p.id, cat, '4', '10');
      const c = await cAtt.post('/stock-counts', {
        locationId: cat,
        scope: 'SELECTED',
        productIds: [p.id],
      });
      await cAtt.put(`/stock-counts/${c.body.id}/lines`, {
        lines: [{ lineId: c.body.lines[0].id, countedQty: '4' }],
      });
      const s = await cAtt.post(`/stock-counts/${c.body.id}/submit`);
      expect(s.body.status).toBe('APPROVED');
      expect(await t.prisma.approvalRequest.count({ where: { entityId: c.body.id } })).toBe(0);
      expect(
        await t.prisma.stockMovement.count({ where: { refType: 'StockCount', refId: c.body.id } }),
      ).toBe(0);
    });

    it('sales made after an item was counted do not show up as a variance', async () => {
      const { cAtt } = await people();
      const p = await mkProduct(t);
      await seed(p.id, cat, '10', '10');
      const c = await cAtt.post('/stock-counts', {
        locationId: cat,
        scope: 'SELECTED',
        productIds: [p.id],
      });
      await cAtt.put(`/stock-counts/${c.body.id}/lines`, {
        lines: [{ lineId: c.body.lines[0].id, countedQty: '10' }],
      });
      await new Promise((r) => setTimeout(r, 30));
      await sell(p.id, cat, '3'); // sold after the shelf was counted
      const s = await cAtt.post(`/stock-counts/${c.body.id}/submit`);
      expect(s.body.status).toBe('APPROVED'); // counted 10 was right when it was counted
      expect(await onHand(p.id, cat)).toBe('7.000');
    });

    it('can add something found on the shelf that was not on the books; uncounted lines are skipped', async () => {
      const { cAtt, cOps } = await people();
      const listed = await mkProduct(t);
      const found = await mkProduct(t);
      await seed(listed.id, cat, '5', '10');
      const c = await cAtt.post('/stock-counts', {
        locationId: cat,
        scope: 'SELECTED',
        productIds: [listed.id],
      });
      const added = await cAtt.post(`/stock-counts/${c.body.id}/items`, { productId: found.id });
      expect(added.status).toBe(200);
      expect(
        (await cAtt.post(`/stock-counts/${c.body.id}/items`, { productId: found.id })).status,
      ).toBe(409);
      const foundLine = added.body.lines.find(
        (l: { productId: string }) => l.productId === found.id,
      ).id;
      await cAtt.put(`/stock-counts/${c.body.id}/lines`, {
        lines: [{ lineId: foundLine, countedQty: '2' }],
      }); // the listed one stays uncounted
      const s = await cAtt.post(`/stock-counts/${c.body.id}/submit`);
      expect(s.body.status).toBe('SUBMITTED');
      await cOps.post(`/stock-counts/${c.body.id}/approve`);
      expect(await onHand(found.id, cat)).toBe('2.000');
      expect(await onHand(listed.id, cat)).toBe('5.000');
    });

    it('batch-tracked items are counted per batch', async () => {
      const { cAtt, cOps } = await people();
      const p = await mkProduct(t, { kind: 'AGROCHEMICAL', tracksBatch: true });
      const b1 = await mkBatch(t, p.id, 'CB1', { expiry: '2030-01-01' });
      const b2 = await mkBatch(t, p.id, 'CB2', { expiry: '2031-01-01' });
      await seed(p.id, cat, '6', '10', b1.id);
      await seed(p.id, cat, '4', '10', b2.id);
      const c = await cAtt.post('/stock-counts', {
        locationId: cat,
        scope: 'SELECTED',
        productIds: [p.id],
      });
      expect(c.body.lines).toHaveLength(2);
      const l1 = c.body.lines.find((l: { batchNo: string }) => l.batchNo === 'CB1').id;
      const l2 = c.body.lines.find((l: { batchNo: string }) => l.batchNo === 'CB2').id;
      await cAtt.put(`/stock-counts/${c.body.id}/lines`, {
        lines: [
          { lineId: l1, countedQty: '5' },
          { lineId: l2, countedQty: '4' },
        ],
      });
      await cAtt.post(`/stock-counts/${c.body.id}/submit`);
      await cOps.post(`/stock-counts/${c.body.id}/approve`);
      const bb = await t.prisma.batchBalance.findMany({
        where: { locationId: cat, batch: { productId: p.id } },
      });
      expect(Object.fromEntries(bb.map((x) => [x.batchId, x.qty.toFixed(3)]))).toEqual({
        [b1.id]: '5.000',
        [b2.id]: '4.000',
      });
    });

    it('if stock fell so a decrease no longer fits, approval fails and the count stays pending', async () => {
      const { cAtt, cOps } = await people();
      const p = await mkProduct(t);
      await seed(p.id, cat, '5', '10');
      const c = await cAtt.post('/stock-counts', {
        locationId: cat,
        scope: 'SELECTED',
        productIds: [p.id],
      });
      await cAtt.put(`/stock-counts/${c.body.id}/lines`, {
        lines: [{ lineId: c.body.lines[0].id, countedQty: '1' }],
      }); // 4 missing
      await cAtt.post(`/stock-counts/${c.body.id}/submit`);
      await sell(p.id, cat, '4'); // 4 sold after the count, so only 1 is left on the books
      const res = await cOps.post(`/stock-counts/${c.body.id}/approve`);
      expect(res.status).toBe(409);
      expect((await cOps.get(`/stock-counts/${c.body.id}`)).body.status).toBe('SUBMITTED');
      expect(await onHand(p.id, cat)).toBe('1.000');
      expect(
        (await cOps.post(`/stock-counts/${c.body.id}/reject`, { note: 'Recount please' })).body
          .status,
      ).toBe('REJECTED');
    });

    it('scope and state rules', async () => {
      const { cAtt, cOps } = await people();
      const p = await mkProduct(t);
      await seed(p.id, oda, '5', '10');
      await seed(p.id, cat, '5', '10');
      expect(
        (
          await cAtt.post('/stock-counts', {
            locationId: oda,
            scope: 'SELECTED',
            productIds: [p.id],
          })
        ).status,
      ).toBe(403);
      const ok = await cAtt.post('/stock-counts', {
        locationId: cat,
        scope: 'SELECTED',
        productIds: [p.id],
      });
      expect(ok.status).toBe(201);
      // a submitted or approved count cannot be edited
      await cAtt.put(`/stock-counts/${ok.body.id}/lines`, {
        lines: [{ lineId: ok.body.lines[0].id, countedQty: '5' }],
      });
      await cAtt.post(`/stock-counts/${ok.body.id}/submit`);
      expect(
        (
          await cAtt.put(`/stock-counts/${ok.body.id}/lines`, {
            lines: [{ lineId: ok.body.lines[0].id, countedQty: '1' }],
          })
        ).status,
      ).toBe(409);
      // a category count with nothing in it is refused; whole units only
      const q = await mkProduct(t);
      await seed(q.id, cat, '2', '1');
      const c2 = await cOps.post('/stock-counts', {
        locationId: cat,
        scope: 'SELECTED',
        productIds: [q.id],
      });
      expect(
        (
          await cOps.put(`/stock-counts/${c2.body.id}/lines`, {
            lines: [{ lineId: c2.body.lines[0].id, countedQty: '1.5' }],
          })
        ).status,
      ).toBe(400);
      expect((await cAtt.get(`/stock-counts/${c2.body.id}`)).status).toBe(200);
      const other = await t.as(
        await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
      );
      expect((await other.get(`/stock-counts/${c2.body.id}`)).status).toBe(404);
    });
  });

  it('an attendant who counts never learns what the difference is worth', async () => {
    const { cAtt, cOps } = await people();
    const p = await mkProduct(t);
    await seed(p.id, cat, '10', '1234.56');
    const c = await cAtt.post('/stock-counts', {
      locationId: cat,
      scope: 'SELECTED',
      productIds: [p.id],
    });
    await cAtt.put(`/stock-counts/${c.body.id}/lines`, {
      lines: [{ lineId: c.body.lines[0].id, countedQty: '9' }],
    });
    expect((await cAtt.post(`/stock-counts/${c.body.id}/submit`)).status).toBe(200);
    const own = await cAtt.get('/approvals');
    expect(own.body.items).toHaveLength(1);
    expect((await cOps.get(`/approvals/${own.body.items[0].id}`)).body.amount).toBe('1234.56');
    expect((await cOps.post(`/stock-counts/${c.body.id}/approve`)).status).toBe(200);
    const told = await cAtt.get('/notifications');
    expect(JSON.stringify(told.body)).toContain(c.body.number);
    for (const res of [own, told]) expect(JSON.stringify(res.body)).not.toMatch(/1,?234\.56|₦/);
  });

  describe('adjustments and write-offs', () => {
    it('waste: attendant records with a reason, Ops approves, WASTE posts at average cost', async () => {
      const { cAtt, cOps } = await people();
      const p = await mkProduct(t, { type: 'PRODUCE', baseUom: 'KG', allowDecimalQty: true });
      await seed(p.id, cat, '20.5', '300');
      const created = await cAtt.post('/stock-adjustments', {
        locationId: cat,
        kind: 'WASTE',
        reason: 'Spoiled in the heat',
        lines: [{ productId: p.id, qtyChange: '-3.250' }],
        submit: true,
      });
      expect(created.status).toBe(201);
      expect(created.body.status).toBe('PENDING_APPROVAL');
      expect(created.body.number).toMatch(/^ADJ-/);
      expect(await onHand(p.id, cat)).toBe('20.500');

      expect((await cAtt.post(`/stock-adjustments/${created.body.id}/approve`)).status).toBe(403);
      const approved = await cOps.post(`/stock-adjustments/${created.body.id}/approve`, {
        note: 'ok',
      });
      expect(approved.body.status).toBe('APPROVED');
      expect(await onHand(p.id, cat)).toBe('17.250');
      const m = await t.prisma.stockMovement.findFirstOrThrow({
        where: { refType: 'StockAdjustment', refId: created.body.id },
      });
      expect(m.type).toBe('WASTE');
      expect(m.totalCost.toFixed(2)).toBe('975.00'); // 3.25 x 300
      expect(m.reason).toBe('Spoiled in the heat');
    });

    it.each([
      [Role.STORE_ATTENDANT, 'STORE'],
      [Role.FARM_MANAGER, 'FARM'],
    ] as const)(
      '%s never learns the cost of what they adjust, from the request or the message about it',
      async (role, type) => {
        const place = await t.prisma.location.findFirstOrThrow({ where: { type } });
        const user = await t.createUser({ role, locationCodes: [place.code] });
        const mine = await t.as(user);
        const ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
        const p = await mkProduct(t);
        await seed(p.id, place.id, '10', '1234.56');
        const made = await mine.post('/stock-adjustments', {
          locationId: place.id,
          kind: 'ADJUSTMENT',
          reason: 'Counted one short',
          lines: [{ productId: p.id, qtyChange: '-1' }],
          submit: true,
        });
        expect(made.status).toBe(201);

        const own = await mine.get('/approvals');
        expect(own.body.items).toHaveLength(1);
        expect(own.body.items[0].payload.summary).toContain(made.body.number);
        // The manager sees what it is worth, beside the summary.
        const seen = await ops.get(`/approvals/${own.body.items[0].id}`);
        expect(seen.body.amount).toBe('1234.56');

        expect((await ops.post(`/stock-adjustments/${made.body.id}/approve`)).status).toBe(200);
        const told = await mine.get('/notifications');
        expect(JSON.stringify(told.body)).toContain(made.body.number);
        for (const res of [made, own, told])
          expect(JSON.stringify(res.body)).not.toMatch(/1,?234\.56|₦/);
      },
    );

    it("Ops cannot approve their own adjustment; Admin can, and the Admin's own goes straight through", async () => {
      const { cOps, cAdmin } = await people();
      const p = await mkProduct(t);
      await seed(p.id, cat, '10', '10');
      const a = await cOps.post('/stock-adjustments', {
        locationId: cat,
        kind: 'ADJUSTMENT',
        reason: 'Found 2 extra',
        lines: [{ productId: p.id, qtyChange: '2' }],
        submit: true,
      });
      expect((await cOps.post(`/stock-adjustments/${a.body.id}/approve`)).status).toBe(403);
      expect((await cAdmin.post(`/stock-adjustments/${a.body.id}/approve`)).body.status).toBe(
        'APPROVED',
      );
      expect(await onHand(p.id, cat)).toBe('12.000');
      const own = await cAdmin.post('/stock-adjustments', {
        locationId: cat,
        kind: 'DAMAGE_WRITE_OFF',
        reason: 'Dropped pallet',
        lines: [{ productId: p.id, qtyChange: '-1' }],
        submit: true,
      });
      // No second press: sending it is approving it, and the stock moves at once.
      expect(own.body.status).toBe('APPROVED');
      expect(await onHand(p.id, cat)).toBe('11.000');
    });

    it('expiry write-off accepts only expired batches, and posts from the expired batch', async () => {
      const { cAtt, cOps } = await people();
      const p = await mkProduct(t, { kind: 'VET_DRUG', tracksBatch: true });
      const old = await mkBatch(t, p.id, 'OLD', { expiry: '2020-05-01' });
      const fresh = await mkBatch(t, p.id, 'NEW', { expiry: '2031-05-01' });
      await seed(p.id, cat, '6', '10', old.id);
      await seed(p.id, cat, '6', '10', fresh.id);
      const bad = await cAtt.post('/stock-adjustments', {
        locationId: cat,
        kind: 'EXPIRY_WRITE_OFF',
        reason: 'Expired',
        lines: [{ productId: p.id, batchId: fresh.id, qtyChange: '-1' }],
      });
      expect(bad.status).toBe(400);
      const noBatch = await cAtt.post('/stock-adjustments', {
        locationId: cat,
        kind: 'EXPIRY_WRITE_OFF',
        reason: 'Expired',
        lines: [{ productId: p.id, qtyChange: '-1' }],
      });
      expect(noBatch.status).toBe(400);
      const ok = await cAtt.post('/stock-adjustments', {
        locationId: cat,
        kind: 'EXPIRY_WRITE_OFF',
        reason: 'Expired stock',
        lines: [{ productId: p.id, batchId: old.id, qtyChange: '-6' }],
        submit: true,
      });
      expect(ok.status).toBe(201);
      await cOps.post(`/stock-adjustments/${ok.body.id}/approve`);
      const bb = await t.prisma.batchBalance.findUniqueOrThrow({
        where: { batchId_locationId: { batchId: old.id, locationId: cat } },
      });
      expect(bb.qty.toFixed(3)).toBe('0.000');
      expect(
        (await t.prisma.stockMovement.findFirstOrThrow({ where: { refId: ok.body.id } })).type,
      ).toBe('EXPIRY_WRITE_OFF');
    });

    it('rejection posts nothing; approval fails cleanly if the stock is gone', async () => {
      const { cAtt, cOps } = await people();
      const p = await mkProduct(t);
      await seed(p.id, cat, '5', '10');
      const r = await cAtt.post('/stock-adjustments', {
        locationId: cat,
        kind: 'WASTE',
        reason: 'Broken',
        lines: [{ productId: p.id, qtyChange: '-2' }],
        submit: true,
      });
      const rej = await cOps.post(`/stock-adjustments/${r.body.id}/reject`, {
        note: 'Not convinced',
      });
      expect(rej.body.status).toBe('REJECTED');
      expect(rej.body.decisionNote).toBe('Not convinced');
      expect(await onHand(p.id, cat)).toBe('5.000');

      const g = await cAtt.post('/stock-adjustments', {
        locationId: cat,
        kind: 'WASTE',
        reason: 'Lost',
        lines: [{ productId: p.id, qtyChange: '-5' }],
        submit: true,
      });
      await sell(p.id, cat, '4');
      const res = await cOps.post(`/stock-adjustments/${g.body.id}/approve`);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
      expect((await cOps.get(`/stock-adjustments/${g.body.id}`)).body.status).toBe(
        'PENDING_APPROVAL',
      );
    });

    it('validation and scope', async () => {
      const { cAtt } = await people();
      const p = await mkProduct(t);
      const base = {
        locationId: cat,
        reason: 'x reason',
        lines: [{ productId: p.id, qtyChange: '1' }],
      };
      expect((await cAtt.post('/stock-adjustments', { ...base, kind: 'WASTE' })).status).toBe(400); // waste must reduce
      expect(
        (await cAtt.post('/stock-adjustments', { ...base, kind: 'ADJUSTMENT', reason: '' })).status,
      ).toBe(400);
      expect(
        (await cAtt.post('/stock-adjustments', { ...base, locationId: oda, kind: 'ADJUSTMENT' }))
          .status,
      ).toBe(403);
      expect(
        (
          await cAtt.post('/stock-adjustments', {
            ...base,
            kind: 'ADJUSTMENT',
            lines: [{ productId: p.id, qtyChange: '0' }],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await cAtt.post('/stock-adjustments', {
            ...base,
            kind: 'ADJUSTMENT',
            lines: [{ productId: p.id, qtyChange: '1.5' }],
          })
        ).status,
      ).toBe(400); // whole units
      const ok = await cAtt.post('/stock-adjustments', { ...base, kind: 'ADJUSTMENT' });
      expect(ok.status).toBe(201);
      expect(ok.body.status).toBe('DRAFT');
      const other = await t.as(
        await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
      );
      expect((await other.get(`/stock-adjustments/${ok.body.id}`)).status).toBe(404);
    });

    it('attendants never see adjustment values', async () => {
      const { cAtt, cOps } = await people();
      const p = await mkProduct(t);
      await seed(p.id, cat, '5', '999');
      const a = await cAtt.post('/stock-adjustments', {
        locationId: cat,
        kind: 'ADJUSTMENT',
        reason: 'Recount fix',
        lines: [{ productId: p.id, qtyChange: '-1' }],
      });
      expect(JSON.stringify(a.body)).not.toMatch(/valueDelta/);
      expect((await cOps.get(`/stock-adjustments/${a.body.id}`)).body.lines[0].valueDelta).toBe(
        '-999.00',
      );
    });
  });

  describe('batches', () => {
    it('Ops can block and unblock with a reason; attendants cannot; the ledger is untouched', async () => {
      const { cAtt, cOps } = await people();
      const p = await mkProduct(t, { kind: 'VACCINE', tracksBatch: true });
      const b = await mkBatch(t, p.id, 'RECALL1', { expiry: '2030-01-01' });
      await seed(p.id, cat, '5', '10', b.id);
      expect((await cAtt.post(`/batches/${b.id}/block`, { reason: 'Recall' })).status).toBe(403);
      expect((await cOps.post(`/batches/${b.id}/block`, {})).status).toBe(400);
      expect(
        (await cOps.post(`/batches/${b.id}/block`, { reason: 'Supplier recall notice' })).status,
      ).toBe(200);
      expect((await cOps.post(`/batches/${b.id}/block`, { reason: 'again' })).status).toBe(409);
      await expect(
        t.prisma.$transaction((tx) =>
          inv.issue(tx, {
            type: 'SALE',
            productId: p.id,
            locationId: cat,
            qty: '1',
            refType: 'T',
            refId: 'x',
            createdById: adminId,
          }),
        ),
      ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
      expect(
        (await cAtt.get(`/batches?productId=${p.id}&blocked=true`)).body.items[0],
      ).toMatchObject({
        batchNo: 'RECALL1',
        isBlocked: true,
        blockedReason: 'Supplier recall notice',
      });
      expect(
        (await cOps.post(`/batches/${b.id}/unblock`, { reason: 'Cleared by supplier' })).status,
      ).toBe(200);
      expect(await t.prisma.stockMovement.count({ where: { batchId: b.id } })).toBe(1);
      expect(
        await t.prisma.auditLog.count({
          where: { entityId: b.id, action: { in: ['BATCH_BLOCKED', 'BATCH_UNBLOCKED'] } },
        }),
      ).toBe(2);
    });
  });

  describe('stock views and valuation', () => {
    it('scoped listing with pack text, low-stock and expiry chips, and no cost for attendants', async () => {
      const { cAtt, cOps } = await people();
      const p = await mkProduct(t, {
        name: 'Insecticide X',
        kind: 'AGROCHEMICAL',
        tracksBatch: true,
        baseUom: 'ML',
        allowDecimalQty: false,
      });
      await t.prisma.productPack.createMany({
        data: [
          { productId: p.id, name: 'carton', uom: 'CARTON', unitsPerPack: '6000' },
          { productId: p.id, name: 'bottle', uom: 'BOTTLE', unitsPerPack: '250' },
        ],
      });
      const soon = await mkBatch(t, p.id, 'SOON', {
        expiry: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10),
      });
      await seed(p.id, cat, '6500', '0.5', soon.id);
      await seed(p.id, oda, '300', '0.5', soon.id);
      await t.prisma.reorderSetting.create({
        data: { productId: p.id, locationId: cat, minLevel: '10000' },
      });

      const att = await cAtt.get(`/stock?q=Insecticide%20X`);
      expect(att.status).toBe(200);
      expect(att.body.items).toHaveLength(1); // only Cathedral, the attendant's own location
      expect(att.body.items[0]).toMatchObject({
        locationName: 'Cathedral store',
        qtyOnHand: '6500',
        packBreakdown: '1 carton + 2 bottles',
        isLow: true,
        nearExpiryBatchCount: 1,
        expiringWithin30Days: true,
      });
      expect(att.body.items[0]).not.toHaveProperty('avgCost');
      expect(att.body.items[0]).not.toHaveProperty('stockValue');

      expect((await cAtt.get(`/stock?locationId=${oda}`)).status).toBe(403);
      const ops = await cOps.get(`/stock?q=Insecticide%20X`);
      expect(ops.body.items).toHaveLength(2);
      expect(
        ops.body.items.find((i: { locationName: string }) => i.locationName === 'Cathedral store'),
      ).toMatchObject({ avgCost: '0.5', stockValue: '3250.00' });

      expect(
        (await cAtt.get('/stock?lowOnly=true')).body.items.map((i: { name: string }) => i.name),
      ).toContain('Insecticide X');
      expect(
        (await cAtt.get('/stock?expiringWithinDays=10&q=Insecticide')).body.items,
      ).toHaveLength(0);
      expect(
        (await cAtt.get('/stock?expiringWithinDays=30&q=Insecticide')).body.items,
      ).toHaveLength(1);
    });

    it('the status tiles: each item is ok, low, out soon or out; the counts do not change with the chosen status; a sold-out item with a reorder level is listed', async () => {
      const { cAtt, cOps } = await people();
      const admin = await t.createUser({ role: Role.ADMIN });
      const mk = async (name: string, qty: string, min: string | null, odaQty?: string) => {
        const p = await mkProduct(t, { name });
        if (qty !== '0') await seed(p.id, cat, qty, '10');
        if (odaQty) await seed(p.id, oda, odaQty, '10');
        if (min)
          await t.prisma.reorderSetting.create({
            data: { productId: p.id, locationId: cat, minLevel: min },
          });
        return p.id as string;
      };
      const plenty = await mk('Tiles Plenty', '50', '10', '7');
      await mk('Tiles Fine No Level', '9', null);
      await mk('Tiles Low', '8', '10');
      await mk('Tiles Out Soon', '4', '10');
      await mk('Tiles Sold Out', '0', '10'); // nothing left, but it has a reorder level
      await t.prisma.productPrice.create({
        data: {
          productId: plenty,
          sellingPrice: '1500',
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          setById: admin.id,
        },
      });

      const all = await cAtt.get('/stock?q=Tiles');
      expect(all.status, JSON.stringify(all.body)).toBe(200);
      const names = (all.body.items as { name: string }[]).map((i) => i.name);
      expect(names).toEqual([
        'Tiles Fine No Level',
        'Tiles Low',
        'Tiles Out Soon',
        'Tiles Plenty',
        'Tiles Sold Out',
      ]);
      const by = (n: string) =>
        (all.body.items as Record<string, unknown>[]).find((i) => i.name === n)!;
      expect(by('Tiles Plenty')).toMatchObject({ level: null, minLevel: '10' });
      expect(by('Tiles Fine No Level')).toMatchObject({ level: null, minLevel: null });
      expect(by('Tiles Low')).toMatchObject({ level: 'LOW' });
      expect(by('Tiles Out Soon')).toMatchObject({ level: 'OUT_SOON' });
      expect(by('Tiles Sold Out')).toMatchObject({ level: 'OUT', qtyOnHand: '0' });
      expect(all.body.counts).toEqual({ all: 5, ok: 2, low: 1, outSoon: 2, expiring: 0 });

      // Each tile filters the list but not the counts, so the tiles keep showing the whole picture.
      const filtered = async (status: string) =>
        (await cAtt.get(`/stock?q=Tiles&status=${status}`)).body as {
          items: { name: string }[];
          counts: unknown;
        };
      expect((await filtered('OK')).items.map((i) => i.name)).toEqual([
        'Tiles Fine No Level',
        'Tiles Plenty',
      ]);
      expect((await filtered('LOW')).items.map((i) => i.name)).toEqual(['Tiles Low']);
      expect((await filtered('OUT_SOON')).items.map((i) => i.name)).toEqual([
        'Tiles Out Soon',
        'Tiles Sold Out',
      ]);
      expect((await filtered('ATTENTION')).items).toHaveLength(3);
      expect((await filtered('LOW')).counts).toEqual(all.body.counts);
      expect((await cAtt.get('/stock?status=NOPE')).status).toBe(400);

      // The selling price and what the other store has, for the rows shown. Never cost for an attendant.
      expect(by('Tiles Plenty')).toMatchObject({
        sellingPrice: '1500',
        otherStores: [{ locationName: 'Oda store', qtyOnHand: '7' }],
      });
      expect(by('Tiles Low')).toMatchObject({ sellingPrice: null, otherStores: [] });
      expect(JSON.stringify(all.body)).not.toMatch(/avgCost|stockValue/);
      // A manager sees both stores' rows and the cost, and the same counts logic.
      const ops = await cOps.get('/stock?q=Tiles%20Plenty');
      expect(ops.body.items).toHaveLength(2);
      expect(ops.body.items[0]).toHaveProperty('avgCost');
    });

    it('the internal piggery receiving location never shows up in stock views', async () => {
      const { cOps } = await people();
      const p = await mkProduct(t, { name: 'Hidden stock' });
      await seed(p.id, await locationId(t, 'LOC-PIG-RECV'), '5', '10');
      expect((await cOps.get('/stock?q=Hidden%20stock')).body.items).toHaveLength(0);
      expect(
        (await cOps.get(`/stock?locationId=${await locationId(t, 'LOC-PIG-RECV')}`)).status,
      ).toBe(404);
    });

    it('product stock card: locations with batches, and movement history without cost for attendants', async () => {
      const { cAtt, cOps } = await people();
      const p = await mkProduct(t, { kind: 'FEED', tracksBatch: true });
      const b = await mkBatch(t, p.id, 'FD1', { expiry: '2031-01-01' });
      await seed(p.id, cat, '10', '40', b.id);
      await sell(p.id, cat, '3');
      const card = await cAtt.get(`/stock/${p.id}/locations`);
      expect(card.status).toBe(200);
      expect(card.body.locations[0]).toMatchObject({
        locationName: 'Cathedral store',
        qtyOnHand: '7',
      });
      expect(card.body.locations[0].batches[0]).toMatchObject({
        batchNo: 'FD1',
        qty: '7',
        isBlocked: false,
      });
      expect(JSON.stringify(card.body)).not.toMatch(/avgCost|stockValue/);

      const moves = await cAtt.get(`/stock/${p.id}/movements`);
      expect(
        moves.body.items.map((m: { type: string; balanceAfter: string }) => [
          m.type,
          m.balanceAfter,
        ]),
      ).toEqual([
        ['SALE', '7'],
        ['OPENING', '10'],
      ]);
      expect(JSON.stringify(moves.body)).not.toMatch(/unitCost|totalCost|avgCostAfter/);
      const asOps = await cOps.get(`/stock/${p.id}/movements?locationId=${cat}`);
      expect(asOps.body.items[0]).toMatchObject({
        unitCost: '40',
        totalCost: '120',
        avgCostAfter: '40',
      });
      expect(asOps.body.items[0].createdByName).toBeTruthy();
      expect((await cAtt.get(`/stock/${p.id}/movements?locationId=${oda}`)).status).toBe(403);
    });

    it('valuation: Ops/Admin only, equals sum of qty x average cost, and works as of a past date', async () => {
      const { cAtt, cOps } = await people();
      const p = await mkProduct(t, { name: 'Valued thing', kind: 'FERTILIZER' });
      await seed(p.id, cat, '10', '100');
      expect((await cAtt.get('/inventory/valuation')).status).toBe(403);
      const now = await cOps.get(`/inventory/valuation?locationId=${cat}`);
      expect(now.status).toBe(200);
      const expected = (
        await t.prisma.stockBalance.findMany({ where: { locationId: cat, qtyOnHand: { gt: 0 } } })
      ).reduce((s, b) => s + Math.round(Number(b.qtyOnHand) * Number(b.avgCost) * 100) / 100, 0);
      expect(Number(now.body.valuation.total)).toBeCloseTo(expected, 2);
      expect(now.body.valuation.byCategory.map((c: { category: string }) => c.category)).toContain(
        'Fertilizers',
      );
      const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      const before = await cOps.get(`/inventory/valuation?locationId=${cat}&asOf=${yesterday}`);
      expect(Number(before.body.valuation.total)).toBeLessThan(Number(now.body.valuation.total));
    });

    it('ledger sums still equal cached balances after all of the above', async () => {
      const rows = await t.prisma.stockBalance.findMany();
      for (const b of rows) {
        expect(b.qtyOnHand.toFixed(3), `${b.productId}@${b.locationId}`).toBe(
          Number(await ledgerSum(t, b.productId, b.locationId)).toFixed(3),
        );
      }
    });
  });
});
