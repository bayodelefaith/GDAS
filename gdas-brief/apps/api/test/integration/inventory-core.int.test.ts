import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { inDays, ledgerSum, locationId, mkBatch, mkProduct } from '../helpers/fixtures';
import { Role } from '@gdas/shared';

describe('inventory core: ledger, WAC, FEFO, reversals', () => {
  let t: TestApp;
  let inv: InventoryService;
  let userId: string;
  let cat: string;
  let oda: string;

  beforeAll(async () => {
    t = await startTestApp();
    inv = t.app.get(InventoryService);
    userId = (await t.createUser({ role: Role.ADMIN })).id;
    cat = await locationId(t, 'LOC-CAT');
    oda = await locationId(t, 'LOC-ODA');
  });
  afterAll(async () => {
    await t?.close();
  });

  const tx = <T>(
    fn: (tx: Parameters<Parameters<TestApp['prisma']['$transaction']>[0]>[0]) => Promise<T>,
  ) => t.prisma.$transaction(fn as never) as Promise<T>;

  const base = (productId: string, locId: string) => ({
    productId,
    locationId: locId,
    refType: 'Test',
    refId: 'r1',
    createdById: userId,
  });
  const balance = (productId: string, locId: string) =>
    t.prisma.stockBalance.findUniqueOrThrow({
      where: { productId_locationId: { productId, locationId: locId } },
    });

  it('W1: receive 20 @ 1150 on 10 @ 1000 gives avg 1100; selling 5 costs 5500.00', async () => {
    const p = await mkProduct(t);
    await tx((x) =>
      inv.post(x, { ...base(p.id, cat), type: 'OPENING', qty: '10', unitCost: '1000' }),
    );
    const receipt = await tx((x) =>
      inv.post(x, { ...base(p.id, cat), type: 'PURCHASE_RECEIPT', qty: '20', unitCost: '1150' }),
    );
    expect(receipt.avgCostAfter.toFixed(4)).toBe('1100.0000');
    expect(receipt.balanceAfter.toFixed(3)).toBe('30.000');

    const [sale] = await tx((x) => inv.issue(x, { ...base(p.id, cat), type: 'SALE', qty: '5' }));
    expect(sale!.totalCost.toFixed(2)).toBe('5500.00');
    expect(sale!.unitCost.toFixed(4)).toBe('1100.0000');
    expect(sale!.qty.toFixed(3)).toBe('-5.000');
    const b = await balance(p.id, cat);
    expect(b.qtyOnHand.toFixed(3)).toBe('25.000');
    expect(b.avgCost.toFixed(4)).toBe('1100.0000');
  });

  it('W2 and W3 hold through the ledger', async () => {
    const p2 = await mkProduct(t);
    await tx((x) =>
      inv.post(x, { ...base(p2.id, cat), type: 'OPENING', qty: '5', unitCost: '1100' }),
    );
    await tx((x) => inv.issue(x, { ...base(p2.id, cat), type: 'SALE', qty: '5' }));
    const r2 = await tx((x) =>
      inv.post(x, { ...base(p2.id, cat), type: 'PURCHASE_RECEIPT', qty: '12', unitCost: '1250' }),
    );
    expect(r2.avgCostAfter.toFixed(4)).toBe('1250.0000');

    const p3 = await mkProduct(t);
    await tx((x) =>
      inv.post(x, { ...base(p3.id, cat), type: 'OPENING', qty: '3', unitCost: '333.3333' }),
    );
    const r3 = await tx((x) =>
      inv.post(x, { ...base(p3.id, cat), type: 'PURCHASE_RECEIPT', qty: '1', unitCost: '500' }),
    );
    expect(r3.avgCostAfter.toFixed(4)).toBe('375.0000');
  });

  it('refuses to sell more than is on hand, and writes nothing when it refuses', async () => {
    const p = await mkProduct(t);
    await tx((x) => inv.post(x, { ...base(p.id, cat), type: 'OPENING', qty: '2', unitCost: '10' }));
    await expect(
      tx((x) => inv.issue(x, { ...base(p.id, cat), type: 'SALE', qty: '3' })),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    expect(await t.prisma.stockMovement.count({ where: { productId: p.id } })).toBe(1);
    expect((await balance(p.id, cat)).qtyOnHand.toFixed(3)).toBe('2.000');
  });

  it('two concurrent sales of the last unit: exactly one succeeds', async () => {
    const p = await mkProduct(t);
    await tx((x) =>
      inv.post(x, { ...base(p.id, cat), type: 'OPENING', qty: '1', unitCost: '100' }),
    );
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        tx((x) => inv.issue(x, { ...base(p.id, cat), type: 'SALE', qty: '1' })),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(5);
    expect(await ledgerSum(t, p.id, cat)).toBe('0');
    expect((await balance(p.id, cat)).qtyOnHand.toFixed(3)).toBe('0.000');
  });

  it('the cached balance always equals the sum of the ledger, under concurrent mixed traffic', async () => {
    const p = await mkProduct(t);
    await tx((x) =>
      inv.post(x, { ...base(p.id, cat), type: 'OPENING', qty: '100', unitCost: '50' }),
    );
    await Promise.allSettled([
      ...Array.from({ length: 10 }, () =>
        tx((x) => inv.issue(x, { ...base(p.id, cat), type: 'SALE', qty: '3' })),
      ),
      ...Array.from({ length: 5 }, (_, i) =>
        tx((x) =>
          inv.post(x, {
            ...base(p.id, cat),
            type: 'PURCHASE_RECEIPT',
            qty: '7',
            unitCost: String(50 + i),
          }),
        ),
      ),
    ]);
    const b = await balance(p.id, cat);
    expect(b.qtyOnHand.toFixed(3)).toBe(Number(await ledgerSum(t, p.id, cat)).toFixed(3));
    const last = await t.prisma.stockMovement.findFirstOrThrow({
      where: { productId: p.id },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
    });
    expect(last.balanceAfter.toFixed(3)).toBe(b.qtyOnHand.toFixed(3));
  });

  it('stock is tracked per location', async () => {
    const p = await mkProduct(t);
    await tx((x) => inv.post(x, { ...base(p.id, cat), type: 'OPENING', qty: '4', unitCost: '10' }));
    await expect(
      tx((x) => inv.issue(x, { ...base(p.id, oda), type: 'SALE', qty: '1' })),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
  });

  it('quantities must respect whole-unit products; produce allows decimals', async () => {
    const each = await mkProduct(t);
    await expect(
      tx((x) =>
        inv.post(x, { ...base(each.id, cat), type: 'OPENING', qty: '1.5', unitCost: '10' }),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const kg = await mkProduct(t, { type: 'PRODUCE', baseUom: 'KG', allowDecimalQty: true });
    const m = await tx((x) =>
      inv.post(x, { ...base(kg.id, cat), type: 'HARVEST_IN', qty: '12.345', unitCost: '200' }),
    );
    expect(m.qty.toFixed(3)).toBe('12.345');
    expect(m.totalCost.toFixed(2)).toBe('2469.00');
  });

  it('services and zero quantities are refused', async () => {
    const svc = await mkProduct(t, { type: 'SERVICE' });
    await expect(
      tx((x) => inv.post(x, { ...base(svc.id, cat), type: 'OPENING', qty: '1', unitCost: '1' })),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });
    const p = await mkProduct(t);
    await expect(
      tx((x) => inv.post(x, { ...base(p.id, cat), type: 'OPENING', qty: '0', unitCost: '1' })),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      tx((x) => inv.post(x, { ...base(p.id, cat), type: 'OPENING', qty: '1' })),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' }); // no cost
  });

  it('adjustment-in without a cost uses the current average', async () => {
    const p = await mkProduct(t);
    await tx((x) =>
      inv.post(x, { ...base(p.id, cat), type: 'OPENING', qty: '10', unitCost: '80' }),
    );
    const m = await tx((x) => inv.post(x, { ...base(p.id, cat), type: 'ADJUSTMENT_IN', qty: '2' }));
    expect(m.unitCost.toFixed(4)).toBe('80.0000');
    expect(m.avgCostAfter.toFixed(4)).toBe('80.0000');
  });

  it('movements cannot be edited or deleted, even by the application', async () => {
    const p = await mkProduct(t);
    const m = await tx((x) =>
      inv.post(x, { ...base(p.id, cat), type: 'OPENING', qty: '1', unitCost: '1' }),
    );
    await expect(
      t.prisma.stockMovement.update({ where: { id: m.id }, data: { qty: '99' } }),
    ).rejects.toThrow(/append-only/);
    await expect(t.prisma.stockMovement.delete({ where: { id: m.id } })).rejects.toThrow(
      /append-only/,
    );
  });

  describe('batches and FEFO', () => {
    it('F1: batches A (exp in 61 days, 5), B (exp in 30 days, 3), C (no expiry, 10); need 6 takes B 3 then A 3', async () => {
      const p = await mkProduct(t, { kind: 'AGROCHEMICAL', tracksBatch: true });
      const a = await mkBatch(t, p.id, 'A', { expiry: inDays(61) });
      const b = await mkBatch(t, p.id, 'B', { expiry: inDays(30) });
      const c = await mkBatch(t, p.id, 'C', { expiry: null });
      for (const [batch, qty] of [
        [a, '5'],
        [b, '3'],
        [c, '10'],
      ] as const) {
        await tx((x) =>
          inv.post(x, {
            ...base(p.id, cat),
            type: 'OPENING',
            qty,
            unitCost: '100',
            batchId: batch.id,
          }),
        );
      }
      const moves = await tx((x) => inv.issue(x, { ...base(p.id, cat), type: 'SALE', qty: '6' }));
      expect(moves.map((m) => [m.batchId, m.qty.toFixed(3)])).toEqual([
        [b.id, '-3.000'],
        [a.id, '-3.000'],
      ]);
      const balances = await t.prisma.batchBalance.findMany({
        where: { locationId: cat, batch: { productId: p.id } },
      });
      const byId = Object.fromEntries(balances.map((x) => [x.batchId, x.qty.toFixed(3)]));
      expect(byId).toEqual({ [a.id]: '2.000', [b.id]: '0.000', [c.id]: '10.000' });
    });

    it('batch-tracked products need a batch on inbound, and a batch from the right product', async () => {
      const p = await mkProduct(t, { kind: 'AGROCHEMICAL', tracksBatch: true });
      const other = await mkProduct(t, { kind: 'AGROCHEMICAL', tracksBatch: true });
      const wrong = await mkBatch(t, other.id, 'X1');
      await expect(
        tx((x) => inv.post(x, { ...base(p.id, cat), type: 'OPENING', qty: '1', unitCost: '1' })),
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
      await expect(
        tx((x) =>
          inv.post(x, {
            ...base(p.id, cat),
            type: 'OPENING',
            qty: '1',
            unitCost: '1',
            batchId: wrong.id,
          }),
        ),
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
      const plain = await mkProduct(t);
      const stray = await mkBatch(t, plain.id, 'S1');
      await expect(
        tx((x) =>
          inv.post(x, {
            ...base(plain.id, cat),
            type: 'OPENING',
            qty: '1',
            unitCost: '1',
            batchId: stray.id,
          }),
        ),
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    });

    it('blocked and expired batches are skipped by FEFO; insufficient usable stock is refused', async () => {
      const p = await mkProduct(t, { kind: 'VET_DRUG', tracksBatch: true });
      const good = await mkBatch(t, p.id, 'G', { expiry: '2030-01-01' });
      const blocked = await mkBatch(t, p.id, 'BL', { expiry: '2029-01-01', blocked: true });
      const expired = await mkBatch(t, p.id, 'EX', { expiry: '2020-01-01' });
      for (const [batch, qty] of [
        [good, '4'],
        [blocked, '10'],
        [expired, '10'],
      ] as const) {
        await tx((x) =>
          inv.post(x, {
            ...base(p.id, cat),
            type: 'OPENING',
            qty,
            unitCost: '10',
            batchId: batch.id,
          }),
        );
      }
      const m = await tx((x) => inv.issue(x, { ...base(p.id, cat), type: 'SALE', qty: '4' }));
      expect(m.map((x) => x.batchId)).toEqual([good.id]);
      await expect(
        tx((x) => inv.issue(x, { ...base(p.id, cat), type: 'SALE', qty: '1' })),
      ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
      // A total on hand of 20 exists, but none of it is usable.
      expect((await balance(p.id, cat)).qtyOnHand.toFixed(3)).toBe('20.000');
    });

    it('explicit batches: sales cannot use blocked or expired stock, write-offs and vendor returns can', async () => {
      const p = await mkProduct(t, { kind: 'VET_DRUG', tracksBatch: true });
      const blocked = await mkBatch(t, p.id, 'BL2', { expiry: '2030-01-01', blocked: true });
      const expired = await mkBatch(t, p.id, 'EX2', { expiry: '2020-01-01' });
      for (const b of [blocked, expired])
        await tx((x) =>
          inv.post(x, {
            ...base(p.id, cat),
            type: 'OPENING',
            qty: '5',
            unitCost: '10',
            batchId: b.id,
          }),
        );

      await expect(
        tx((x) =>
          inv.issue(x, { ...base(p.id, cat), type: 'SALE', qty: '1', batchId: blocked.id }),
        ),
      ).rejects.toMatchObject({ code: 'INVALID_STATE' });
      await expect(
        tx((x) =>
          inv.issue(x, { ...base(p.id, cat), type: 'TRANSFER_OUT', qty: '1', batchId: expired.id }),
        ),
      ).rejects.toMatchObject({ code: 'INVALID_STATE' });
      await tx((x) =>
        inv.issue(x, {
          ...base(p.id, cat),
          type: 'RETURN_TO_VENDOR',
          qty: '2',
          batchId: blocked.id,
        }),
      );
      await tx((x) =>
        inv.issue(x, {
          ...base(p.id, cat),
          type: 'EXPIRY_WRITE_OFF',
          qty: '5',
          batchId: expired.id,
        }),
      );
      const left = await t.prisma.batchBalance.findMany({
        where: { locationId: cat, batch: { productId: p.id } },
      });
      expect(Object.fromEntries(left.map((x) => [x.batchId, x.qty.toFixed(3)]))).toEqual({
        [blocked.id]: '3.000',
        [expired.id]: '0.000',
      });
    });

    it('the product-level balance and the sum of its batch balances always agree', async () => {
      const p = await mkProduct(t, { kind: 'FEED', tracksBatch: true });
      const b1 = await mkBatch(t, p.id, 'F1', { expiry: '2030-01-01' });
      const b2 = await mkBatch(t, p.id, 'F2', { expiry: '2031-01-01' });
      await tx((x) =>
        inv.post(x, {
          ...base(p.id, cat),
          type: 'OPENING',
          qty: '10',
          unitCost: '5',
          batchId: b1.id,
        }),
      );
      await tx((x) =>
        inv.post(x, {
          ...base(p.id, cat),
          type: 'OPENING',
          qty: '10',
          unitCost: '6',
          batchId: b2.id,
        }),
      );
      await Promise.allSettled(
        Array.from({ length: 8 }, () =>
          tx((x) => inv.issue(x, { ...base(p.id, cat), type: 'SALE', qty: '3' })),
        ),
      );
      const bals = await t.prisma.batchBalance.aggregate({
        where: { locationId: cat, batch: { productId: p.id } },
        _sum: { qty: true },
      });
      expect((await balance(p.id, cat)).qtyOnHand.toFixed(3)).toBe(bals._sum.qty!.toFixed(3));
      expect(bals._sum.qty!.gte(0)).toBe(true);
    });
  });

  describe('reversals', () => {
    it('a reversal restores stock, links to the original, and cannot be repeated', async () => {
      const p = await mkProduct(t);
      await tx((x) =>
        inv.post(x, { ...base(p.id, cat), type: 'OPENING', qty: '10', unitCost: '100' }),
      );
      const [sale] = await tx((x) => inv.issue(x, { ...base(p.id, cat), type: 'SALE', qty: '4' }));
      const rev = await tx((x) =>
        inv.reverse(x, sale!.id, { reason: 'Sale voided', createdById: userId }),
      );
      expect(rev.type).toBe('REVERSAL');
      expect(rev.qty.toFixed(3)).toBe('4.000');
      expect(rev.unitCost.toFixed(4)).toBe(sale!.unitCost.toFixed(4));
      expect(rev.reversalOfId).toBe(sale!.id);
      expect((await balance(p.id, cat)).qtyOnHand.toFixed(3)).toBe('10.000');
      await expect(
        tx((x) => inv.reverse(x, sale!.id, { reason: 'again', createdById: userId })),
      ).rejects.toMatchObject({ code: 'INVALID_STATE' });
      await expect(
        tx((x) => inv.reverse(x, rev.id, { reason: 'undo undo', createdById: userId })),
      ).rejects.toMatchObject({ code: 'INVALID_STATE' });
    });

    it('reversing a batch movement restores the same batch', async () => {
      const p = await mkProduct(t, { kind: 'SEED', tracksBatch: true });
      const b = await mkBatch(t, p.id, 'SD1', { expiry: '2030-01-01' });
      await tx((x) =>
        inv.post(x, {
          ...base(p.id, cat),
          type: 'OPENING',
          qty: '10',
          unitCost: '100',
          batchId: b.id,
        }),
      );
      const [sale] = await tx((x) => inv.issue(x, { ...base(p.id, cat), type: 'SALE', qty: '4' }));
      await tx((x) => inv.reverse(x, sale!.id, { reason: 'return', createdById: userId }));
      const bb = await t.prisma.batchBalance.findUniqueOrThrow({
        where: { batchId_locationId: { batchId: b.id, locationId: cat } },
      });
      expect(bb.qty.toFixed(3)).toBe('10.000');
    });

    it('reversing a receipt that has already been sold fails instead of going negative', async () => {
      const p = await mkProduct(t);
      const receipt = await tx((x) =>
        inv.post(x, { ...base(p.id, cat), type: 'PURCHASE_RECEIPT', qty: '5', unitCost: '10' }),
      );
      await tx((x) => inv.issue(x, { ...base(p.id, cat), type: 'SALE', qty: '5' }));
      await expect(
        tx((x) => inv.reverse(x, receipt.id, { reason: 'wrong GRN', createdById: userId })),
      ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    });

    it('concurrent reversals of the same movement: only one wins', async () => {
      const p = await mkProduct(t);
      await tx((x) =>
        inv.post(x, { ...base(p.id, cat), type: 'OPENING', qty: '10', unitCost: '100' }),
      );
      const [sale] = await tx((x) => inv.issue(x, { ...base(p.id, cat), type: 'SALE', qty: '4' }));
      const results = await Promise.allSettled(
        [1, 2, 3].map(() =>
          tx((x) => inv.reverse(x, sale!.id, { reason: 'dup', createdById: userId })),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect((await balance(p.id, cat)).qtyOnHand.toFixed(3)).toBe('10.000');
    });
  });
});
