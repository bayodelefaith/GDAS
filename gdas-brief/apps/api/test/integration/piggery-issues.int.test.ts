import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { inDays, ledgerSum, mkBatch, mkProduct } from '../helpers/fixtures';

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

interface Issue {
  id: string;
  number: string;
  status: string;
  totalCost?: string;
  expenses: { id: string; category: string }[];
  lines: {
    id: string;
    productId: string;
    batchId: string | null;
    qty: string;
    withdrawalNote: string | null;
    lineCost?: string;
  }[];
}

/** Phase 5, slice 6b: Issue to Piggery, its approval, the cost at what the stock cost, and the automatic expenses. Made-up content. */
describe('issue to the piggery', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let opsId: string;
  let cat: Client; // attendant at Cathedral
  let oda: Client;
  let akure: Client;
  let supply: Client;
  let adminId: string;
  const tag = randomBytes(2).toString('hex');
  let cathedral: string;
  let feed: { id: string };
  let drug: { id: string };
  let tool: { id: string };
  let tracked: { id: string };

  const body = (r: { body: unknown }) => r.body as Issue;
  const stock = (productId: string, qty: string, unitCost: string, batchId?: string) =>
    t.prisma.$transaction((tx) =>
      t.app.get(InventoryService).post(tx, {
        type: 'OPENING',
        productId,
        locationId: cathedral,
        ...(batchId ? { batchId } : {}),
        qty,
        unitCost,
        refType: 'OpeningStock',
        refId: 'test',
        createdById: adminId,
      }),
    );
  const issue = async (who: Client, lines: Body[], over: Body = {}) => {
    const r = await who.post('/piggery-issues', { sourceLocationId: cathedral, lines, ...over });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return body(r);
  };
  const expensesOf = (id: string) =>
    t.prisma.expense.findMany({
      where: { source: 'AUTO_PIGGERY_ISSUE', sourceRefId: id },
      include: { category: true },
    });

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    const o = await t.createUser({ role: Role.OPS_MANAGER });
    opsId = o.id;
    ops = await t.as(o);
    cat = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    oda = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
    );
    akure = await t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }));
    supply = await t.as(
      await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
    );
    cathedral = (await t.prisma.location.findUniqueOrThrow({ where: { code: 'LOC-CAT' } })).id;
    feed = await mkProduct(t, {
      name: `Pig feed ${tag}`,
      kind: 'FEED',
      baseUom: 'KG',
      allowDecimalQty: true,
    });
    drug = await mkProduct(t, { name: `Pig drug ${tag}`, kind: 'VET_DRUG', baseUom: 'BOTTLE' });
    await t.prisma.product.update({
      where: { id: drug.id },
      data: { withdrawalDaysMeat: 14, withdrawalDaysMilk: 3 },
    });
    tool = await mkProduct(t, { name: `Trough ${tag}`, kind: 'OTHER', baseUom: 'EACH' });
    tracked = await mkProduct(t, {
      name: `Tracked feed ${tag}`,
      kind: 'FEED',
      baseUom: 'KG',
      tracksBatch: true,
      allowDecimalQty: true,
    });
    await stock(feed.id, '500', '20');
    await stock(drug.id, '50', '50');
    await stock(tool.id, '10', '5');
    const early = await mkBatch(t, tracked.id, `E-${tag}`, { expiry: inDays(30) });
    const late = await mkBatch(t, tracked.id, `L-${tag}`, { expiry: inDays(240) });
    await stock(tracked.id, '30', '10', early.id);
    await stock(tracked.id, '30', '12', late.id);
  });
  afterAll(async () => {
    await t?.close();
  });

  describe("an attendant's issue", () => {
    let i: Issue;

    it('waits for approval; no stock moves and no expense yet; the attendant sees no cost', async () => {
      i = await issue(
        cat,
        [
          { productId: feed.id, qty: '10' },
          { productId: drug.id, qty: '2' },
        ],
        { notes: 'Weekly feed' },
      );
      expect(i.number).toMatch(/^PIG-\d{4}-\d{6}$/);
      expect(i).toMatchObject({ status: 'DRAFT' });
      const before = await ledgerSum(t, feed.id, cathedral);
      const s = await cat.post(`/piggery-issues/${i.id}/submit`);
      expect(s.status, JSON.stringify(s.body)).toBe(200);
      expect(s.body).toMatchObject({ status: 'PENDING_APPROVAL' });
      expect(await ledgerSum(t, feed.id, cathedral)).toBe(before);
      expect(await expensesOf(i.id)).toHaveLength(0);
      expect(
        await t.prisma.approvalRequest.count({
          where: { type: 'ISSUE_TO_PIGGERY', entityId: i.id, status: 'PENDING' },
        }),
      ).toBe(1);
      expect((await cat.post(`/piggery-issues/${i.id}/submit`)).status).toBe(409);
      expect(moneyKeys(s.body)).toEqual([]);
    });

    it('the Operations Manager approves it: stock leaves at cost and one approved expense is made for feed and one for drugs', async () => {
      const req = await t.prisma.approvalRequest.findFirstOrThrow({
        where: { type: 'ISSUE_TO_PIGGERY', entityId: i.id },
      });
      expect((await cat.post(`/approvals/${req.id}/approve`, {})).status).toBe(403);
      const ok = await ops.post(`/approvals/${req.id}/approve`, {});
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(await ledgerSum(t, feed.id, cathedral)).toBe('490');
      expect(await ledgerSum(t, drug.id, cathedral)).toBe('48');
      const moves = await t.prisma.stockMovement.findMany({
        where: { refType: 'PiggeryIssue', refId: i.id },
      });
      expect(moves.map((m) => m.type)).toEqual(['ISSUE_TO_PIGGERY', 'ISSUE_TO_PIGGERY']);

      const seen = body(await ops.get(`/piggery-issues/${i.id}`));
      expect(seen).toMatchObject({ status: 'ISSUED', totalCost: '300' }); // 10 x 20.00 and 2 x 50.00
      expect(seen.expenses.map((e) => e.category).sort()).toEqual(['Drugs and vaccines', 'Feed']);
      const drugLine = seen.lines.find((l) => l.productId === drug.id)!;
      expect(drugLine.withdrawalNote).toBe('Withdrawal: meat 14 days, milk 3 days');
      expect(seen.lines.find((l) => l.productId === feed.id)!.withdrawalNote).toBeNull();

      const ex = await expensesOf(i.id);
      expect(ex).toHaveLength(2);
      const amounts = Object.fromEntries(ex.map((e) => [e.category.name, e.amount?.toString()]));
      expect(amounts).toEqual({ Feed: '200', 'Drugs and vaccines': '100' });
      for (const e of ex) {
        expect(e).toMatchObject({
          status: 'APPROVED',
          source: 'AUTO_PIGGERY_ISSUE',
          sourceRefType: 'PiggeryIssue',
          approvedById: opsId,
        });
        expect(e.number).toMatch(/^EXP-/);
      }
      const unit = await t.prisma.unit.findUniqueOrThrow({ where: { id: ex[0]!.unitId } });
      expect(unit.type).toBe('PIGGERY');
      expect(
        await t.prisma.auditLog.count({ where: { action: 'PIGGERY_ISSUED', entityId: i.id } }),
      ).toBe(1);

      // the attendant who recorded it sees what went out but no cost
      const theirs = await cat.get(`/piggery-issues/${i.id}`);
      expect(theirs.status).toBe(200);
      expect(moneyKeys(theirs.body)).toEqual([]);
      expect(JSON.stringify(theirs.body)).toContain('Withdrawal');
    });

    it('an Operations Manager or Admin issue goes straight through; the expense is for the Others category when it is neither feed nor drug', async () => {
      const mine = await issue(ops, [{ productId: tool.id, qty: '4' }]);
      const r = await ops.post(`/piggery-issues/${mine.id}/submit`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({ status: 'ISSUED', totalCost: '20' });
      expect(await ledgerSum(t, tool.id, cathedral)).toBe('6');
      const ex = await expensesOf(mine.id);
      expect(ex.map((e) => [e.category.name, e.amount?.toString()])).toEqual([['Others', '20']]);
      expect(body(r).expenses).toHaveLength(1);
      expect((await admin.get('/piggery-issues')).status).toBe(200);
    });

    it('batch-tracked stock goes out first expiry first, one line per batch, at the store average cost', async () => {
      const mine = await issue(admin, [{ productId: tracked.id, qty: '40' }]);
      const r = await admin.post(`/piggery-issues/${mine.id}/submit`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const lines = body(r).lines;
      expect(lines).toHaveLength(2);
      expect(lines.map((l) => [l.qty, l.lineCost]).sort()).toEqual([
        ['10', '110'],
        ['30', '330'],
      ]);
      // the store's average cost is 11.00 a kilogram (30 at 10.00 and 30 at 12.00), whichever batch goes first
      expect(body(r).totalCost).toBe('440');
      expect(await ledgerSum(t, tracked.id, cathedral)).toBe('20');
      const ex = await expensesOf(mine.id);
      expect(ex.map((e) => e.amount?.toString())).toEqual(['440']);
    });
  });

  describe('refusals and the other ways it ends', () => {
    it('more than the store holds is refused, and nothing is booked', async () => {
      const big = await issue(admin, [{ productId: feed.id, qty: '9999' }]);
      const r = await admin.post(`/piggery-issues/${big.id}/submit`);
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(
        (await t.prisma.piggeryIssue.findUniqueOrThrow({ where: { id: big.id } })).status,
      ).toBe('DRAFT');
      expect(await expensesOf(big.id)).toHaveLength(0);
      expect(
        await t.prisma.stockMovement.count({ where: { refType: 'PiggeryIssue', refId: big.id } }),
      ).toBe(0);
    });

    it('a rejection sends it back to a draft; a draft or waiting issue can be cancelled with a reason', async () => {
      const a = await issue(cat, [{ productId: feed.id, qty: '1' }]);
      await cat.post(`/piggery-issues/${a.id}/submit`);
      const req = await t.prisma.approvalRequest.findFirstOrThrow({
        where: { type: 'ISSUE_TO_PIGGERY', entityId: a.id },
      });
      expect((await ops.post(`/approvals/${req.id}/reject`, {})).status).toBe(400);
      expect(
        (await ops.post(`/approvals/${req.id}/reject`, { note: 'Not this week' })).status,
      ).toBe(200);
      expect((await t.prisma.piggeryIssue.findUniqueOrThrow({ where: { id: a.id } })).status).toBe(
        'DRAFT',
      );
      expect((await cat.post(`/piggery-issues/${a.id}/cancel`, {})).status).toBe(400);
      const c = await cat.post(`/piggery-issues/${a.id}/cancel`, { reason: 'Changed my mind' });
      expect(c.body).toMatchObject({ status: 'CANCELLED' });
      const b = await issue(cat, [{ productId: feed.id, qty: '1' }]);
      await cat.post(`/piggery-issues/${b.id}/submit`);
      expect((await cat.post(`/piggery-issues/${b.id}/cancel`, { reason: 'x' })).status).toBe(200);
      expect(
        await t.prisma.approvalRequest.count({ where: { entityId: b.id, status: 'PENDING' } }),
      ).toBe(0);
      // one that has gone out cannot be cancelled
      const done = await issue(ops, [{ productId: tool.id, qty: '1' }]);
      await ops.post(`/piggery-issues/${done.id}/submit`);
      expect((await ops.post(`/piggery-issues/${done.id}/cancel`, { reason: 'x' })).status).toBe(
        409,
      );
    });

    it('is checked for the place, the items and the role', async () => {
      const ok = { sourceLocationId: cathedral, lines: [{ productId: feed.id, qty: '1' }] };
      const post = (b: Body, who: Client = cat) => who.post('/piggery-issues', { ...ok, ...b });
      const odaId = (await t.prisma.location.findUniqueOrThrow({ where: { code: 'LOC-ODA' } })).id;
      expect((await post({ sourceLocationId: odaId })).status).toBe(403); // not their store
      expect((await post({ sourceLocationId: 'nope' }, admin)).status).toBe(400);
      expect(
        (
          await post({
            lines: [
              { productId: feed.id, qty: '1' },
              { productId: feed.id, qty: '2' },
            ],
          })
        ).status,
      ).toBe(400);
      expect((await post({ lines: [{ productId: drug.id, qty: '1.5' }] })).status).toBe(400); // whole bottles
      expect((await post({ lines: [{ productId: feed.id, qty: '0' }] })).status).toBe(400);
      expect((await post({ lines: [] })).status).toBe(400);
      expect((await post({ price: 5 })).status).toBe(400);
      expect((await post({}, akure)).status).toBe(403);
      expect((await post({}, supply)).status).toBe(403);
      expect((await t.http().get('/api/v1/piggery-issues')).status).toBe(401);
    });

    it('an attendant sees only their own store’s issues', async () => {
      const mine = await issue(cat, [{ productId: feed.id, qty: '1' }]);
      const ids = async (c: Client) =>
        (
          (await c.get('/piggery-issues?pageSize=200')).body as { items: { id: string }[] }
        ).items.map((x) => x.id);
      expect(await ids(cat)).toContain(mine.id);
      expect(await ids(oda)).not.toContain(mine.id);
      expect(await ids(ops)).toContain(mine.id);
      expect((await oda.get(`/piggery-issues/${mine.id}`)).status).toBe(404);
      expect((await oda.post(`/piggery-issues/${mine.id}/submit`)).status).toBe(404);
    });
  });
});
