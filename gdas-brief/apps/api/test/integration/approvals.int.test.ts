import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { ApprovalsService } from '../../src/approvals/approvals.service';
import { startTestApp, type TestApp } from '../helpers/harness';

describe('approvals framework', () => {
  let t: TestApp;
  let approvals: ApprovalsService;
  const seen: string[] = [];

  beforeAll(async () => {
    t = await startTestApp();
    approvals = t.app.get(ApprovalsService);
    approvals.register('TRANSFER', {
      onApproved: async (_tx, r) => void seen.push(`approved:${r.entityId}`),
      onRejected: async (_tx, r) => void seen.push(`rejected:${r.entityId}`),
      onCancelled: async (_tx, r) => void seen.push(`cancelled:${r.entityId}`),
    });
    // This file tests the framework's rules (who may decide, at what amount), not purchasing, so purchase order requests
    // here use a recorder like transfers do. The real handler is covered in purchase-orders.int.test.ts.
    approvals.register('PO', {
      onApproved: async (_tx, r) => void seen.push(`approved:${r.entityId}`),
    });
  });
  afterAll(async () => {
    await t?.close();
  });

  const ask = async (
    requester: { id: string; name: string },
    over: Partial<Parameters<ApprovalsService['request']>[0]> = {},
  ) =>
    t.prisma.$transaction((tx) =>
      approvals.request(
        {
          type: 'TRANSFER',
          entityType: 'Transfer',
          entityId: `T-${Math.random().toString(36).slice(2, 8)}`,
          summary: 'Move 10 bags',
          ...over,
        },
        requester,
        tx,
      ),
    );

  it('creates one pending request per entity and notifies approvers but not the requester', async () => {
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const ops = await t.createUser({ role: Role.OPS_MANAGER });
    const r1 = await ask(att, { entityId: 'T-DUP' });
    const r2 = await ask(att, { entityId: 'T-DUP' });
    expect(r2.id).toBe(r1.id);
    expect(
      await t.prisma.inAppNotification.count({
        where: { userId: ops.id, entityId: r1.id, type: 'approval.requested' },
      }),
    ).toBe(1);
    expect(
      await t.prisma.inAppNotification.count({
        where: { userId: att.id, entityId: r1.id, type: 'approval.requested' },
      }),
    ).toBe(0);
  });

  it('OPS approves remotely; the handler runs, the requester is told, and it is audited', async () => {
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const ops = await t.createUser({ role: Role.OPS_MANAGER });
    const req = await ask(att);
    const oc = await t.as(ops);

    const inbox = await oc.get('/approvals?status=PENDING');
    expect(inbox.body.items.map((i: { id: string }) => i.id)).toContain(req.id);

    const res = await oc.post(`/approvals/${req.id}/approve`, { note: 'ok' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'APPROVED', decidedById: ops.id });
    expect(seen).toContain(`approved:${req.entityId}`);
    expect(
      await t.prisma.inAppNotification.count({
        where: { userId: att.id, type: 'approval.decided', entityId: req.id },
      }),
    ).toBe(1);
    expect(
      await t.prisma.auditLog.count({
        where: { entityId: req.id, action: 'APPROVAL_APPROVED', actorId: ops.id },
      }),
    ).toBe(1);
  });

  it('refuses a second decision on the same request', async () => {
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const ops = await t.createUser({ role: Role.OPS_MANAGER });
    const admin = await t.createUser({ role: Role.ADMIN });
    const req = await ask(att);
    expect((await (await t.as(ops)).post(`/approvals/${req.id}/approve`)).status).toBe(200);
    const again = await (
      await t.as(admin)
    ).post(`/approvals/${req.id}/reject`, { note: 'too late' });
    expect(again.status).toBe(409);
  });

  it('two approvers pressing at once: exactly one wins and the handler runs once', async () => {
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const a = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    const b = await t.as(await t.createUser({ role: Role.ADMIN }));
    const req = await ask(att);
    const [x, y] = await Promise.all([
      a.post(`/approvals/${req.id}/approve`),
      b.post(`/approvals/${req.id}/approve`),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    expect(seen.filter((s) => s === `approved:${req.entityId}`)).toHaveLength(1);
  });

  it('rejecting needs a reason; the handler runs on reject', async () => {
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    const req = await ask(att);
    expect((await ops.post(`/approvals/${req.id}/reject`, {})).status).toBe(400);
    const res = await ops.post(`/approvals/${req.id}/reject`, { note: 'not needed' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('REJECTED');
    expect(seen).toContain(`rejected:${req.entityId}`);
  });

  it('attendants cannot approve; they only see their own requests', async () => {
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const other = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] });
    const mine = await ask(att);
    const theirs = await ask(other);
    const ac = await t.as(att);
    expect((await ac.post(`/approvals/${theirs.id}/approve`)).status).toBe(403);
    const ids = (await ac.get('/approvals')).body.items.map((i: { id: string }) => i.id);
    expect(ids).toContain(mine.id);
    expect(ids).not.toContain(theirs.id);
    expect((await ac.get(`/approvals/${theirs.id}`)).status).toBe(403);
  });

  it('no self-approval, except ADMIN', async () => {
    const ops = await t.createUser({ role: Role.OPS_MANAGER });
    const admin = await t.createUser({ role: Role.ADMIN });
    const opsReq = await ask(ops, { type: 'DISCOUNT', entityType: 'Sale' });
    expect((await (await t.as(ops)).post(`/approvals/${opsReq.id}/approve`)).status).toBe(403);
    // The Admin's own request does not wait in their inbox: it is approved as it is raised, by that Admin, and audited.
    const adminReq = await ask(admin, { type: 'DISCOUNT', entityType: 'Sale' });
    expect(adminReq).toMatchObject({ status: 'APPROVED', decidedById: admin.id });
    expect(
      await t.prisma.auditLog.count({
        where: { action: 'APPROVAL_APPROVED', entityId: adminReq.id, actorId: admin.id },
      }),
    ).toBe(1);
    // Nobody is asked to decide it.
    expect(await t.prisma.inAppNotification.count({ where: { entityId: adminReq.id } })).toBe(0);
  });

  it('ADMIN-only types and above-threshold amounts are closed to OPS', async () => {
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    const admin = await t.as(await t.createUser({ role: Role.ADMIN }));
    const restricted = await ask(att, { type: 'RESTRICTED_PRODUCT', entityType: 'Sale' });
    expect((await ops.post(`/approvals/${restricted.id}/approve`)).status).toBe(403);
    expect((await admin.post(`/approvals/${restricted.id}/approve`)).status).toBe(200);

    const bigPo = await ask(att, { type: 'PO', entityType: 'PurchaseOrder', amount: '200000.01' });
    expect((await ops.post(`/approvals/${bigPo.id}/approve`)).status).toBe(403);
    const smallPo = await ask(att, {
      type: 'PO',
      entityType: 'PurchaseOrder',
      amount: '200000.00',
    });
    expect((await ops.post(`/approvals/${smallPo.id}/approve`)).status).toBe(200);
  });

  it('admin-only requests do not notify OPS', async () => {
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const ops = await t.createUser({ role: Role.OPS_MANAGER });
    const req = await ask(att, { type: 'REMINDER_BATCH', entityType: 'ReminderBatch' });
    expect(
      await t.prisma.inAppNotification.count({ where: { userId: ops.id, entityId: req.id } }),
    ).toBe(0);
  });

  it('on-the-spot approval by PIN: the requester stays signed in, the approver is recorded', async () => {
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const ops = await t.createUser({ role: Role.OPS_MANAGER, pin: '2580' });
    const req = await ask(att, { type: 'DISCOUNT', entityType: 'Sale' });
    const ac = await t.as(att);

    const wrong = await ac.post(`/approvals/${req.id}/approve`, {
      approver: { identifier: ops.email, pin: '0000' },
    });
    expect(wrong.status).toBe(401);
    const noApprover = await ac.post(`/approvals/${req.id}/approve`, {});
    expect(noApprover.status).toBe(403); // the attendant cannot approve themselves

    const ok = await ac.post(`/approvals/${req.id}/approve`, {
      approver: { identifier: ops.email, pin: '2580' },
      note: 'at the counter',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.decidedById).toBe(ops.id);
    const log = await t.prisma.auditLog.findFirstOrThrow({
      where: { entityId: req.id, action: 'APPROVAL_APPROVED' },
    });
    expect(log.actorId).toBe(ops.id);
    expect(JSON.stringify(log.after)).toContain('"viaPin":true');
  });

  it('PIN approval cannot be used by the requester to approve their own request', async () => {
    const ops = await t.createUser({ role: Role.OPS_MANAGER, pin: '2580' });
    const req = await ask(ops, { type: 'DISCOUNT', entityType: 'Sale' });
    const oc = await t.as(ops);
    const res = await oc.post(`/approvals/${req.id}/approve`, {
      approver: { identifier: ops.email, pin: '2580' },
    });
    expect(res.status).toBe(403);
  });

  it('a delegate can approve ADMIN-only requests and the decision records on whose behalf', async () => {
    const admin = await t.createUser({ role: Role.ADMIN });
    const delegate = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const requester = await t.createUser({
      role: Role.STORE_ATTENDANT,
      locationCodes: ['LOC-ODA'],
    });
    await (
      await t.as(admin)
    ).post('/delegations', {
      toUserId: delegate.id,
      startsAt: new Date(Date.now() - 1000).toISOString(),
      endsAt: new Date(Date.now() + 86_400_000).toISOString(),
      reason: 'cover',
    });
    const req = await ask(requester, { type: 'RESTRICTED_PRODUCT', entityType: 'Sale' });
    const res = await (await t.as(delegate)).post(`/approvals/${req.id}/approve`);
    expect(res.status).toBe(200);
    expect(res.body.onBehalfOfId).toBe(admin.id);
    const log = await t.prisma.auditLog.findFirstOrThrow({
      where: { entityId: req.id, action: 'APPROVAL_APPROVED' },
    });
    expect(log.onBehalfOfId).toBe(admin.id);
  });

  it('the requester can cancel a pending request; others cannot', async () => {
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    const req = await ask(att);
    expect((await ops.post(`/approvals/${req.id}/cancel`)).status).toBe(403);
    const res = await (await t.as(att)).post(`/approvals/${req.id}/cancel`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CANCELLED');
    expect(seen).toContain(`cancelled:${req.entityId}`);
    expect((await ops.post(`/approvals/${req.id}/approve`)).status).toBe(409);
  });

  it('pending requests expire after N days', async () => {
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const req = await ask(att);
    await t.prisma.approvalRequest.update({
      where: { id: req.id },
      data: { createdAt: new Date(Date.now() - 20 * 86_400_000) },
    });
    expect(await approvals.expireOlderThan(14)).toBeGreaterThanOrEqual(1);
    expect(
      (await t.prisma.approvalRequest.findUniqueOrThrow({ where: { id: req.id } })).status,
    ).toBe('EXPIRED');
  });

  it('pending-count reflects what the caller can act on', async () => {
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const ops = await t.createUser({ role: Role.OPS_MANAGER });
    await ask(att);
    const oc = await t.as(ops);
    expect((await oc.get('/approvals/pending-count')).body.count).toBeGreaterThanOrEqual(1);
    expect((await (await t.as(att)).get('/approvals/pending-count')).body.count).toBe(1);
  });

  it('the inbox counts each kind, lists waiting requests oldest first, and shows thresholds to approvers only', async () => {
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const ops = await t.createUser({ role: Role.OPS_MANAGER });
    const first = await ask(att);
    const second = await ask(att, { type: 'PO', entityType: 'PurchaseOrder', amount: '5000.00' });
    const oc = await t.as(ops);
    const all = (await oc.get('/approvals?status=PENDING&pageSize=200')).body;
    const ids = all.items.map((i: { id: string }) => i.id);
    expect(ids.indexOf(first.id)).toBeLessThan(ids.indexOf(second.id));
    expect(all.byType.TRANSFER).toBeGreaterThanOrEqual(1);
    expect(all.byType.PO).toBeGreaterThanOrEqual(1);
    expect(all.thresholds.po).toMatch(/^\d+(\.\d+)?$/);
    // The kind filter narrows the list but not the counts.
    const pos = (await oc.get('/approvals?status=PENDING&type=PO')).body;
    expect(pos.items.every((i: { type: string }) => i.type === 'PO')).toBe(true);
    expect(pos.byType.TRANSFER).toBe(all.byType.TRANSFER);
    // An attendant sees only their own requests, and no thresholds.
    const mine = (await (await t.as(att)).get('/approvals?status=PENDING')).body;
    expect(mine.byType).toEqual({ TRANSFER: 1, PO: 1 });
    expect(mine.thresholds).toBeUndefined();
  });

  describe('the amount is hidden from roles that may not see that kind of money, on their own requests too', () => {
    const asker = (role: Role) =>
      t.createUser({
        role,
        locationCodes: role === Role.STORE_ATTENDANT ? ['LOC-CAT'] : [],
        pin: '4821',
      });

    it.each([
      [Role.STORE_ATTENDANT, 'STOCK_ADJUSTMENT'],
      [Role.STORE_ATTENDANT, 'COUNT_VARIANCE'],
      [Role.STORE_ATTENDANT, 'PO'],
      [Role.STORE_ATTENDANT, 'EXPENSE'],
      [Role.FARM_MANAGER, 'WRITE_OFF'],
      [Role.FARM_MANAGER, 'EXPENSE'],
      [Role.SUPPLY_OFFICER, 'EXPENSE'],
    ] as const)('%s never gets the amount of a %s request', async (role, type) => {
      const user = await asker(role);
      const mine = await t.as(user);
      const manager = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
      const req = await ask(user, { type, entityType: 'Probe', amount: '1234.56' });

      const list = await mine.get('/approvals');
      expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([req.id]);
      expect(list.body.items[0]).not.toHaveProperty('amount');
      const one = await mine.get(`/approvals/${req.id}`);
      expect(one.status).toBe(200);
      expect(one.body).not.toHaveProperty('amount');
      const cancelled = await mine.post(`/approvals/${req.id}/cancel`);
      expect(cancelled.status).toBe(200);
      expect(cancelled.body).not.toHaveProperty('amount');

      // The manager who decides it still sees what it is worth.
      const again = await ask(user, { type, entityType: 'Probe', amount: '1234.56' });
      expect((await manager.get(`/approvals/${again.id}`)).body.amount).toBe('1234.56');
    });

    it("approving on the requester's own device does not show them the amount", async () => {
      approvals.register('STOCK_ADJUSTMENT', {});
      const att = await asker(Role.STORE_ATTENDANT);
      const ops = await t.createUser({ role: Role.OPS_MANAGER, pin: '7391' });
      const req = await ask(att, {
        type: 'STOCK_ADJUSTMENT',
        entityType: 'Probe',
        amount: '1234.56',
      });
      const res = await (
        await t.as(att)
      ).post(`/approvals/${req.id}/approve`, {
        approver: { identifier: ops.email, pin: '7391' },
      });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('APPROVED');
      expect(res.body).not.toHaveProperty('amount');
    });

    it('an attendant still sees selling-price amounts: discounts, refunds and cash differences', async () => {
      const att = await asker(Role.STORE_ATTENDANT);
      for (const type of ['DISCOUNT', 'REFUND', 'CASH_VARIANCE'] as const)
        await ask(att, { type, entityType: 'Probe', amount: '500.00' });
      const items = (await (await t.as(att)).get('/approvals')).body.items;
      expect(items.map((i: { amount: string }) => i.amount)).toEqual(['500', '500', '500']);
    });
  });
});
