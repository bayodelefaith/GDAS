import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate, previousKpiMonth, kpiMonthOf } from '@gdas/shared';
import { startTestApp, type TestApp } from '../helpers/harness';

type Client = Awaited<ReturnType<TestApp['as']>>;

/**
 * Staff scorecards (owner's KPI proposal): worked out by the Admin from records, seen by the person, the people who
 * rate them and the Admin and Operations Manager only; rated by the supervisor; appealed once, decided by the Admin.
 * Every view, rating and change is audited.
 */
describe('Staff scorecards (KPI)', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let sm: Client;
  let att: Client;
  let other: Client;
  let attId: string;
  let otherId: string;
  let adminId: string;
  let workerId: string;
  const month = previousKpiMonth(kpiMonthOf(businessDate()));

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    sm = await t.as(
      await t.createUser({ role: Role.SALES_MANAGER, locationCodes: ['LOC-CAT', 'LOC-ODA'] }),
    );
    const at = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    attId = at.id;
    att = await t.as(at);
    const o = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] });
    otherId = o.id;
    other = await t.as(o);
    const unit = await t.prisma.unit.findFirstOrThrow({ where: { code: 'CATHEDRAL' } });
    const w = await t.prisma.employee.create({
      data: {
        staffCode: 'KPI-W1',
        fullName: 'Store helper without the app',
        designation: 'Store helper',
        unitId: unit.id,
        startDate: new Date('2025-01-01T00:00:00Z'),
        payFrequency: 'MONTHLY',
      },
    });
    workerId = w.id;
  });
  afterAll(async () => {
    await t?.close();
  });

  const cardOf = async (userId: string | null, employeeId?: string) =>
    t.prisma.kpiScorecard.findFirstOrThrow({
      where: { month, ...(employeeId ? { employeeId } : { userId }) },
    });

  it('only the Admin works out scorecards, and the Admin is not scored', async () => {
    expect((await att.post('/kpi/scorecards/calculate', { month })).status).toBe(403);
    expect((await ops.post('/kpi/scorecards/calculate', { month })).status).toBe(403);
    const r = await admin.post('/kpi/scorecards/calculate', { month });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const cards = await t.prisma.kpiScorecard.findMany({ where: { month } });
    expect(cards.some((c) => c.userId === adminId)).toBe(false);
    expect(cards.some((c) => c.employeeId === workerId && c.kpiRole === 'NO_APP')).toBe(true);
    expect(cards.every((c) => c.status === 'FINAL')).toBe(true);
    expect(
      await t.prisma.auditLog.count({ where: { action: 'KPI_SCORECARDS_CALCULATED' } }),
    ).toBeGreaterThan(0);
  });

  it('refuses a month that has not started', async () => {
    const r = await admin.post('/kpi/scorecards/calculate', { month: '2099-01' });
    expect(r.status).toBeGreaterThanOrEqual(400);
  });

  it('shows each person only their own card and the people they rate', async () => {
    const names = async (c: Client) =>
      ((await c.get(`/kpi/scorecards?month=${month}`)).body.items as { id: string }[]).map(
        (i) => i.id,
      );
    const mine = await cardOf(attId);
    const theirs = await cardOf(otherId);
    const worker = await cardOf(null, workerId);

    expect(await names(att)).toEqual([mine.id]);
    expect((await att.get(`/kpi/scorecards/${theirs.id}`)).status).toBe(403);
    expect((await att.get(`/kpi/scorecards/${mine.id}`)).status).toBe(200);

    const smSees = await names(sm);
    expect(smSees).toEqual(expect.arrayContaining([mine.id, theirs.id, worker.id]));

    const opsSees = await names(ops);
    expect(opsSees.length).toBe(await t.prisma.kpiScorecard.count({ where: { month } }));
    expect(
      await t.prisma.auditLog.count({ where: { action: 'KPI_SCORECARD_VIEWED' } }),
    ).toBeGreaterThan(0);
  });

  it('the supervisor rates; the person and others cannot', async () => {
    const mine = await cardOf(attId);
    const body = {
      points: { punctuality: 4, conduct: 5, customerCare: 4, teamwork: 3 },
      comment: 'Steady month, good with customers.',
    };
    expect((await att.put(`/kpi/scorecards/${mine.id}/rating`, body)).status).toBe(403);
    expect((await ops.put(`/kpi/scorecards/${mine.id}/rating`, body)).status).toBe(403);
    const r = await sm.put(`/kpi/scorecards/${mine.id}/rating`, body);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const after = await t.prisma.kpiScorecard.findUniqueOrThrow({
      where: { id: mine.id },
      include: { supervisorRating: true },
    });
    expect(after.complete).toBe(true);
    expect(after.supervisorRating?.quality ?? null).toBeNull();
    expect(await t.prisma.auditLog.count({ where: { action: 'KPI_RATED' } })).toBe(1);
    expect(
      await t.prisma.inAppNotification.count({ where: { userId: attId, type: 'kpi.scorecard' } }),
    ).toBeGreaterThan(0);
  });

  it('a recalculation keeps the rating', async () => {
    const r = await admin.post('/kpi/scorecards/calculate', { month });
    expect(r.status).toBe(200);
    const card = await t.prisma.kpiScorecard.findFirstOrThrow({
      where: { month, userId: attId },
      include: { supervisorRating: true },
    });
    expect(card.supervisorRating).not.toBeNull();
    expect(card.complete).toBe(true);
  });

  it('appeal: once, by the person; the supervisor comments; only the Admin decides', async () => {
    const mine = await cardOf(attId);
    const theirs = await cardOf(otherId);
    const reason = { reason: 'Two of my sales were recorded under the other till.' };
    expect((await att.post(`/kpi/scorecards/${theirs.id}/appeal`, reason)).status).toBe(403);
    const a = await att.post(`/kpi/scorecards/${mine.id}/appeal`, reason);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect((await att.post(`/kpi/scorecards/${mine.id}/appeal`, reason)).status).toBe(409);

    const comment = { comment: 'The till records confirm this.' };
    expect((await other.post(`/kpi/scorecards/${mine.id}/appeal/comment`, comment)).status).toBe(
      403,
    );
    expect((await sm.post(`/kpi/scorecards/${mine.id}/appeal/comment`, comment)).status).toBe(200);

    const decision = { decision: 'CHANGE', total: 88, reason: 'Sales moved to the right till.' };
    expect((await sm.post(`/kpi/scorecards/${mine.id}/appeal/decision`, decision)).status).toBe(
      403,
    );
    expect((await ops.post(`/kpi/scorecards/${mine.id}/appeal/decision`, decision)).status).toBe(
      403,
    );
    const d = await admin.post(`/kpi/scorecards/${mine.id}/appeal/decision`, decision);
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    const shown = await att.get(`/kpi/scorecards/${mine.id}`);
    expect(shown.body.total).toBe(88);
    expect(shown.body.adjusted).toBe(true);
    expect(shown.body.appeal.status).toBe('CHANGED');
    expect(await t.prisma.auditLog.count({ where: { action: 'KPI_APPEALED' } })).toBe(1);
    expect(await t.prisma.auditLog.count({ where: { action: 'KPI_APPEAL_DECIDED' } })).toBe(1);
  });

  it('targets and rules are set by the Admin only, from a month not in the past', async () => {
    const store = await t.prisma.location.findFirstOrThrow({ where: { code: 'LOC-CAT' } });
    const next = kpiMonthOf(businessDate());
    const target = { kind: 'STORE_SALES', subjectId: store.id, fromMonth: next, value: '1500000' };
    expect((await ops.put('/kpi/targets', target)).status).toBe(403);
    expect((await sm.put('/kpi/targets', target)).status).toBe(403);
    const r = await admin.put('/kpi/targets', target);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await t.prisma.auditLog.count({ where: { action: 'KPI_TARGET_SET' } })).toBe(1);

    expect((await ops.get(`/kpi/rules?month=${next}`)).status).toBe(403);
    expect((await admin.get(`/kpi/rules?month=${next}`)).status).toBe(200);
    const rules = {
      fromMonth: next,
      partWeights: { COMPLIANCE: 50, PERFORMANCE: 30, SUPERVISOR: 20 },
    };
    expect((await ops.put('/kpi/rules', rules)).status).toBe(403);
    expect((await admin.put('/kpi/rules', rules)).status).toBe(200);
    expect(
      (await admin.put('/kpi/rules', { ...rules, fromMonth: '2020-01' })).status,
    ).toBeGreaterThanOrEqual(400);
    expect(
      (
        await admin.put('/kpi/rules', {
          fromMonth: next,
          partWeights: { COMPLIANCE: 50, PERFORMANCE: 30, SUPERVISOR: 30 },
        })
      ).status,
    ).toBe(400);
  });
});
