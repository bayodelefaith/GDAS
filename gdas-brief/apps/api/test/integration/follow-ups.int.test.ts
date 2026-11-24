import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { FollowUpsService } from '../../src/advisory/follow-ups.service';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
type Body = Record<string, unknown>;
type Rx = {
  id: string;
  number: string;
  followUp: { id: string; status: string; dueDate: string } | null;
};
type Item = {
  id: string;
  status: string;
  outcome: string;
  dueDate: string;
  overdue: boolean;
  daysOverdue: number;
  customerName: string;
  products: string[];
  locationId: string;
};
const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Phase 4, slice 6: follow-ups, outcomes, repeat problems, advisory reports and dashboard numbers. Made-up content. */
describe('advisory follow-ups, outcomes and reports', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let cathedral: Client;
  let oda: Client;
  let nonAdvisor: Client;
  let farm: Client;
  let loc: Record<string, string>;
  let adminId: string;
  let cathedralId: string;
  const today = businessDate();
  const tag = randomBytes(2).toString('hex');
  let seq = 0;

  let maize: string, armyworm: string, blight: string;
  let A: { id: string; name: string }, B: { id: string; name: string };
  let protoA: string, protoB: string, protoBlight: string;

  const id = (r: { body: unknown }) => (r.body as { id: string }).id;
  async function product(name: string, price: string) {
    const p = await mkProduct(t, { name, baseUom: 'ML', kind: 'AGROCHEMICAL' });
    const pack = await t.prisma.productPack.create({
      data: {
        productId: p.id,
        name: '250 ml',
        uom: 'BOTTLE',
        unitsPerPack: '250',
        isDefaultSale: true,
      },
    });
    await t.prisma.productPrice.create({
      data: {
        productId: p.id,
        packId: pack.id,
        sellingPrice: price,
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        setById: 'seed',
      },
    });
    await t.prisma.$transaction((tx) =>
      t.app.get(InventoryService).post(tx, {
        type: 'OPENING',
        productId: p.id,
        locationId: loc['LOC-CAT']!,
        qty: '5000',
        unitCost: '5',
        refType: 'OpeningStock',
        refId: 'test',
        createdById: adminId,
      }),
    );
    return p;
  }
  const customer = async (name = 'Test Farmer') =>
    (
      await t.prisma.customer.create({
        data: { name, phone: `+234804${String((seq += 1)).padStart(7, '0')}` },
      })
    ).id;
  const cropBody = (customerId: string, over: Body = {}): Body => ({
    locationId: loc['LOC-CAT'],
    subject: 'CROP',
    customerId,
    cropId: maize,
    farmSize: '0.5',
    farmSizeUom: 'HA',
    ...over,
  });
  /** Consult, confirm the problem, prescribe, issue. */
  async function prescribed(
    c: Client,
    customerId: string,
    protocolId: string,
    problemId = armyworm,
    over: Body = {},
  ) {
    const r = await c.post('/advisory/consultations', cropBody(customerId, over));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    await c.post(`/advisory/consultations/${id(r)}/confirm-problem`, { problemId });
    const w = await c.post(`/advisory/consultations/${id(r)}/prescription`, {
      lines: [{ protocolId }],
      acknowledgements: [],
    });
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    const issued = await c.post(`/advisory/prescriptions/${id(w)}/issue`);
    expect(issued.status, JSON.stringify(issued.body)).toBe(200);
    return issued.body as Rx;
  }
  const dueOn = (followUpId: string, bd: string) =>
    t.prisma.followUp.update({
      where: { id: followUpId },
      data: { dueDate: new Date(`${bd}T00:00:00Z`) },
    });
  const list = async (c: Client, query: string) => {
    const r = await c.get(`/advisory/follow-ups${query}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as { items: Item[]; total: number };
  };

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    const att = await t.createUser({
      role: Role.STORE_ATTENDANT,
      locationCodes: ['LOC-CAT'],
      isAdvisor: true,
    });
    cathedralId = att.id;
    cathedral = await t.as(att);
    oda = await t.as(
      await t.createUser({
        role: Role.STORE_ATTENDANT,
        locationCodes: ['LOC-ODA'],
        isAdvisor: true,
      }),
    );
    nonAdvisor = await t.as(
      await t.createUser({
        role: Role.STORE_ATTENDANT,
        locationCodes: ['LOC-CAT'],
        isAdvisor: false,
      }),
    );
    farm = await t.as(
      await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'], isAdvisor: true }),
    );
    loc = Object.fromEntries((await t.prisma.location.findMany()).map((l) => [l.code, l.id]));
    expect(
      (await cathedral.post('/shifts/open', { locationId: loc['LOC-CAT'], openingFloat: '10000' }))
        .status,
    ).toBe(201);

    maize = id(await admin.post('/advisory/crops', { name: `Maize ${tag}` }));
    armyworm = id(
      await admin.post('/advisory/problems', {
        name: `Armyworm ${tag}`,
        kind: 'PEST',
        subject: 'CROP',
        hosts: [{ cropId: maize }],
      }),
    );
    blight = id(
      await admin.post('/advisory/problems', {
        name: `Blight ${tag}`,
        kind: 'DISEASE',
        subject: 'CROP',
        hosts: [{ cropId: maize }],
      }),
    );
    A = { ...(await product(`Spray A ${tag}`, '3600.00')), name: `Spray A ${tag}` };
    B = { ...(await product(`Spray B ${tag}`, '2000.00')), name: `Spray B ${tag}` };
    const crop = {
      cropId: maize,
      dosePerKnapsack: '30',
      dosePerKnapsackUom: 'ML',
      roundsRecommended: 3,
      intervalDays: 7,
      sourceRef: 'Made-up label',
    };
    protoA = id(
      await admin.post('/advisory/protocols', {
        ...crop,
        problemId: armyworm,
        productId: A.id,
        efficacyRating: 4,
      }),
    );
    protoB = id(
      await admin.post('/advisory/protocols', {
        ...crop,
        problemId: armyworm,
        productId: B.id,
        efficacyRating: 3,
      }),
    );
    protoBlight = id(
      await admin.post('/advisory/protocols', {
        ...crop,
        problemId: blight,
        productId: A.id,
        efficacyRating: 3,
      }),
    );
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('making and listing them', () => {
    it('issuing a prescription creates its follow-up, due on the date asked for', async () => {
      const farmer = await customer('Ada Farmer');
      const rx = await prescribed(cathedral, farmer, protoA);
      expect(rx.followUp).toMatchObject({ status: 'DUE', dueDate: addDays(today, 7) });
      const row = await t.prisma.followUp.findUniqueOrThrow({ where: { prescriptionId: rx.id } });
      expect(row).toMatchObject({ status: 'DUE', outcome: 'NOT_RECORDED', recordedById: null });
      // a cancelled prescription never had a draft follow-up
      expect(await t.prisma.followUp.count({ where: { prescription: { status: 'DRAFT' } } })).toBe(
        0,
      );
    });

    it('lists due, late and finished ones at the advisor’s own place, with the customer and products', async () => {
      const [late, onTime, soon, later] = await Promise.all(
        [1, 2, 3, 4].map(async (n) =>
          prescribed(cathedral, await customer(`Farmer ${n}`), protoA, armyworm),
        ),
      );
      await dueOn(late!.followUp!.id, addDays(today, -3));
      await dueOn(onTime!.followUp!.id, today);
      await dueOn(soon!.followUp!.id, addDays(today, 5));
      await dueOn(later!.followUp!.id, addDays(today, 20));

      const names = (r: { items: Item[] }) => r.items.map((i) => i.customerName);
      const overdue = await list(cathedral, '?due=overdue');
      expect(names(overdue)).toEqual(expect.arrayContaining(['Farmer 1']));
      expect(names(overdue)).not.toContain('Farmer 2');
      expect(overdue.items.find((i) => i.customerName === 'Farmer 1')).toMatchObject({
        overdue: true,
        daysOverdue: 3,
        status: 'DUE',
        products: [A.name],
      });
      const todayList = names(await list(cathedral, '?due=today'));
      expect(todayList).toEqual(expect.arrayContaining(['Farmer 1', 'Farmer 2']));
      expect(todayList).not.toContain('Farmer 3');
      const week = names(await list(cathedral, '?due=week'));
      expect(week).toEqual(expect.arrayContaining(['Farmer 1', 'Farmer 2', 'Farmer 3']));
      expect(week).not.toContain('Farmer 4');
      expect(names(await list(cathedral, ''))).toContain('Farmer 4');
      // one customer's open follow-ups, for when they come back to the till
      const farmerThree = (
        await t.prisma.customer.findFirstOrThrow({ where: { name: 'Farmer 3' } })
      ).id;
      expect(names(await list(cathedral, `?customerId=${farmerThree}&status=DUE`))).toEqual([
        'Farmer 3',
      ]);

      // other places and other people
      expect((await list(oda, '')).items.every((i) => i.locationId === loc['LOC-ODA'])).toBe(true);
      expect((await list(oda, `?locationId=${loc['LOC-CAT']}`)).total).toBe(0);
      expect((await list(ops, '')).total).toBeGreaterThanOrEqual(4);
      expect((await nonAdvisor.get('/advisory/follow-ups')).status).toBe(403);
      expect((await farm.get('/advisory/follow-ups')).status).toBe(200);
      expect((await t.http().get('/api/v1/advisory/follow-ups')).status).toBe(401);
      expect((await oda.get(`/advisory/follow-ups/${late!.followUp!.id}`)).status).toBe(404);
      expect((await cathedral.get(`/advisory/follow-ups/${late!.followUp!.id}`)).status).toBe(200);
    });
  });

  describe('recording what happened', () => {
    it('records an outcome once, with who and when, and audits it', async () => {
      const rx = await prescribed(cathedral, await customer(), protoA);
      const fu = rx.followUp!.id;
      expect((await cathedral.post(`/advisory/follow-ups/${fu}/record`, {})).status).toBe(400);
      expect(
        (await cathedral.post(`/advisory/follow-ups/${fu}/record`, { outcome: 'NOT_RECORDED' }))
          .status,
      ).toBe(400);
      expect(
        (await cathedral.post(`/advisory/follow-ups/${fu}/record`, { outcome: 'GONE' })).status,
      ).toBe(400);
      expect(
        (await oda.post(`/advisory/follow-ups/${fu}/record`, { outcome: 'RESOLVED' })).status,
      ).toBe(404);
      expect(
        (await nonAdvisor.post(`/advisory/follow-ups/${fu}/record`, { outcome: 'RESOLVED' }))
          .status,
      ).toBe(403);

      const done = await cathedral.post(`/advisory/follow-ups/${fu}/record`, {
        outcome: 'IMPROVED',
        notes: 'Fewer holes after the second spray',
      });
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      expect(done.body).toMatchObject({
        status: 'DONE',
        outcome: 'IMPROVED',
        notes: 'Fewer holes after the second spray',
        recordedById: cathedralId,
      });
      expect((done.body as { recordedAt: string }).recordedAt).toBeTruthy();
      expect(
        (await cathedral.post(`/advisory/follow-ups/${fu}/record`, { outcome: 'RESOLVED' })).status,
      ).toBe(409);
      expect(
        (await cathedral.post(`/advisory/follow-ups/${fu}/skip`, { reason: 'x' })).status,
      ).toBe(409);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'FOLLOW_UP_RECORDED', entityId: fu } }),
      ).toBe(1);
      expect((await list(cathedral, '?due=week')).items.map((i) => i.id)).not.toContain(fu);
      expect((await list(cathedral, '?status=DONE')).items.map((i) => i.id)).toContain(fu);
      // the database holds the same rule
      await expect(
        t.prisma.followUp.update({ where: { id: fu }, data: { status: 'DUE' } }),
      ).rejects.toThrow(/follow_ups_state/);
    });

    it('skipping needs a reason; cancelling the prescription skips it too', async () => {
      const rx = await prescribed(cathedral, await customer(), protoA);
      const fu = rx.followUp!.id;
      expect((await cathedral.post(`/advisory/follow-ups/${fu}/skip`, {})).status).toBe(400);
      const skipped = await cathedral.post(`/advisory/follow-ups/${fu}/skip`, {
        reason: 'Customer could not be reached',
      });
      expect(skipped.body).toMatchObject({
        status: 'SKIPPED',
        outcome: 'NOT_RECORDED',
        notes: 'Customer could not be reached',
      });

      const other = await prescribed(cathedral, await customer(), protoA);
      expect(
        (
          await cathedral.post(`/advisory/prescriptions/${other.id}/cancel`, {
            reason: 'Wrong crop',
          })
        ).status,
      ).toBe(200);
      const after = await t.prisma.followUp.findUniqueOrThrow({
        where: { prescriptionId: other.id },
      });
      expect(after).toMatchObject({ status: 'SKIPPED', notes: 'The prescription was cancelled.' });
    });
  });

  describe('outcomes per protocol', () => {
    it('shows how many were prescribed and what share got better, counting only the outcomes recorded', async () => {
      const rxs: Rx[] = [];
      for (let i = 0; i < 6; i++) rxs.push(await prescribed(cathedral, await customer(), protoB));
      const record = (i: number, outcome: string) =>
        cathedral.post(`/advisory/follow-ups/${rxs[i]!.followUp!.id}/record`, { outcome });
      await record(0, 'RESOLVED');
      await record(1, 'IMPROVED');
      await record(2, 'NO_CHANGE');
      await record(3, 'WORSE');
      await cathedral.post(`/advisory/follow-ups/${rxs[4]!.followUp!.id}/skip`, {
        reason: 'No answer',
      });
      // the sixth is still due

      const p = (await cathedral.get(`/advisory/protocols/${protoB}`)).body as { outcomes: Body };
      expect(p.outcomes).toEqual({
        prescribed: 6,
        resolved: 1,
        improved: 1,
        noChange: 1,
        worse: 1,
        skipped: 1,
        recorded: 4,
        percentResolved: 25,
        percentImproved: 25,
        percentGood: 50,
      });
      const fresh = (await cathedral.get(`/advisory/protocols/${protoBlight}`)).body as {
        outcomes: Body;
      };
      expect(fresh.outcomes).toMatchObject({ prescribed: 0, recorded: 0, percentGood: null });
    });
  });

  describe('the same problem again', () => {
    it('tells the advisor when this customer was treated for it recently, and with what', async () => {
      const farmer = await customer('Returning Farmer');
      const rx = await prescribed(cathedral, farmer, protoBlight, blight);
      const again = await cathedral.post('/advisory/consultations', cropBody(farmer));
      expect(
        (
          (await cathedral.get(`/advisory/consultations/${id(again)}`)).body as {
            repeatProblem: unknown;
          }
        ).repeatProblem,
      ).toBeNull(); // no problem confirmed yet
      const confirmed = await cathedral.post(
        `/advisory/consultations/${id(again)}/confirm-problem`,
        { problemId: blight },
      );
      const repeat = (confirmed.body as { repeatProblem: Body }).repeatProblem;
      expect(repeat).toMatchObject({
        prescriptionId: rx.id,
        prescriptionNumber: rx.number,
        treatedOn: today,
        products: [A.name],
      });
      expect(repeat.message).toMatch(new RegExp(`^Same problem treated on .* with ${A.name}\\.$`));
      expect(
        (
          (await cathedral.get(`/advisory/consultations/${id(again)}`)).body as {
            repeatProblem: Body;
          }
        ).repeatProblem.prescriptionId,
      ).toBe(rx.id);

      // another customer, or another problem, is not a repeat
      const stranger = await cathedral.post('/advisory/consultations', cropBody(await customer()));
      const s = await cathedral.post(`/advisory/consultations/${id(stranger)}/confirm-problem`, {
        problemId: blight,
      });
      expect((s.body as { repeatProblem: unknown }).repeatProblem).toBeNull();
      const other = await cathedral.post('/advisory/consultations', cropBody(farmer));
      const o = await cathedral.post(`/advisory/consultations/${id(other)}/confirm-problem`, {
        problemId: armyworm,
      });
      expect((o.body as { repeatProblem: unknown }).repeatProblem).toBeNull();
    });
  });

  describe('the daily reminder', () => {
    it('tells the advisors at a store once a day how many are due, and nobody else', async () => {
      const svc = t.app.get(FollowUpsService);
      const count = (userId: string) =>
        t.prisma.inAppNotification.count({ where: { userId, type: 'advisory.follow_ups_due' } });
      const before = await count(cathedralId);
      const first = await svc.dueScan(today);
      expect(first.stores).toBeGreaterThanOrEqual(1);
      expect(await count(cathedralId)).toBe(before + 1);
      const note = await t.prisma.inAppNotification.findFirstOrThrow({
        where: { userId: cathedralId, type: 'advisory.follow_ups_due' },
        orderBy: { createdAt: 'desc' },
      });
      expect(note.body).toMatch(/follow-ups? (is|are) due/);
      expect(note.link).toBe('/advisory/follow-ups');
      // the same day again, or on a second worker: nothing more
      expect((await svc.dueScan(today)).told).toBe(0);
      expect(await count(cathedralId)).toBe(before + 1);
      // the next day it speaks again; people who are not advisors at that store are never told
      expect((await svc.dueScan(addDays(today, 1))).told).toBeGreaterThanOrEqual(1);
      const outsiders = await t.prisma.user.findMany({
        where: {
          OR: [{ isAdvisor: false }, { locations: { some: { locationId: loc['LOC-ODA'] } } }],
        },
        select: { id: true },
      });
      expect(
        await t.prisma.inAppNotification.count({
          where: { type: 'advisory.follow_ups_due', userId: { in: outsiders.map((u) => u.id) } },
        }),
      ).toBe(0);
    });
  });

  describe('reports', () => {
    const run = async (c: Client, key: string, query = '') => {
      const r = await c.get(`/reports/${key}${query}`);
      expect(r.status, `${key} ${JSON.stringify(r.body)}`).toBe(200);
      return r.body as {
        rows: Record<string, unknown>[];
        totals?: Record<string, unknown>;
        columns: { key: string }[];
      };
    };

    it('who may run which', async () => {
      const keys = (c: Client) =>
        c
          .get('/reports')
          .then((r) =>
            (r.body as { items: { key: string }[] }).items
              .map((i) => i.key)
              .filter((k) => k.startsWith('advisory.')),
          );
      expect(await keys(admin)).toEqual([
        'advisory.problems',
        'advisory.products',
        'advisory.conversion',
        'advisory.outcomes',
        'advisory.review',
      ]);
      expect(await keys(ops)).toHaveLength(5);
      expect(await keys(cathedral)).toEqual([
        'advisory.problems',
        'advisory.products',
        'advisory.conversion',
      ]);
      expect((await cathedral.get('/reports/advisory.outcomes')).status).toBe(404);
      expect((await cathedral.get('/reports/advisory.review')).status).toBe(404);
      expect((await farm.get('/reports/advisory.problems')).status).toBe(404);
    });

    it('problems: the most common first, with the weekly demand signal', async () => {
      const r = await run(admin, 'advisory.problems');
      const worms = r.rows.find((x) => String(x.problem).startsWith('Armyworm'))!;
      expect(worms).toMatchObject({ host: `Maize ${tag}`, trend: 'Up' }); // plenty this week, nothing in the four weeks before
      expect(Number(worms.consultations)).toBeGreaterThanOrEqual(10);
      expect(Number(worms.thisWeek)).toBe(Number(worms.consultations));
      expect(r.rows.map((x) => Number(x.consultations))).toEqual(
        [...r.rows.map((x) => Number(x.consultations))].sort((a, b) => b - a),
      );
      expect((await run(admin, 'advisory.problems', '?limit=1')).rows).toHaveLength(1);
      // a store sees only its own: Oda made no consultations
      expect((await run(oda, 'advisory.problems')).rows).toEqual([]);
      expect(
        (await oda.get(`/reports/advisory.problems?locationId=${loc['LOC-CAT']}`)).status,
      ).toBe(403);
    });

    it('products and conversion: what was prescribed, bought, and the sales that followed', async () => {
      const farmer = await customer();
      const rx = await prescribed(cathedral, farmer, protoA, armyworm); // 4 bottles at 3600
      const cart = await cathedral.post(`/advisory/prescriptions/${rx.id}/to-cart`);
      const saleId = id(cart);
      await cathedral.put(`/sales/${saleId}/lines`, { lines: [{ productId: A.id, qty: '2' }] });
      const total = ((await cathedral.get(`/sales/${saleId}`)).body as { total: string }).total;
      expect(
        (
          await cathedral
            .post(`/sales/${saleId}/complete`, { payments: [{ method: 'CASH', amount: total }] })
            .set('Idempotency-Key', `k-${tag}-fu`)
        ).status,
      ).toBe(201);

      const products = await run(admin, 'advisory.products');
      const a = products.rows.find((x) => x.product === A.name)!;
      expect(Number(a.prescriptions)).toBeGreaterThanOrEqual(5);
      expect(Number(a.packsBought)).toBeCloseTo(2, 3);
      const conv = await run(admin, 'advisory.conversion');
      const cat = conv.rows.find((x) => x.store !== undefined && Number(x.withSale) >= 1)!;
      expect(Number(cat.withSale)).toBe(1);
      expect(cat.salesValue).toBe(Number(total).toFixed(2));
      expect(Number(cat.conversionPct)).toBeGreaterThan(0);
      expect(conv.totals).toMatchObject({ store: 'Total', withSale: 1 });
      // the one place that made them
      expect((await run(cathedral, 'advisory.conversion')).rows).toHaveLength(1);
      expect((await run(oda, 'advisory.conversion')).rows).toEqual([]);
    });

    it('outcomes and review (managers): per protocol rates, and what is overdue', async () => {
      const out = await run(ops, 'advisory.outcomes');
      const b = out.rows.find((x) => String(x.product) === B.name)!;
      expect(b).toMatchObject({
        prescribed: 6,
        recorded: 4,
        resolved: 1,
        improved: 1,
        noChange: 1,
        worse: 1,
        percentGood: '50',
        skipped: 1,
        waiting: 1,
      });

      await t.prisma.protocol.update({
        where: { id: protoBlight },
        data: {
          reviewedAt: new Date('2025-01-01T00:00:00Z'),
          nextReviewDue: new Date('2026-01-01T00:00:00Z'),
        },
      });
      await cathedral.post('/advisory/flags', {
        protocolId: protoBlight,
        message: 'Dose looks high',
      });
      const review = await run(admin, 'advisory.review');
      expect(review.rows.find((x) => String(x.problem).startsWith('Blight'))).toMatchObject({
        nextReviewDue: '2026-01-01',
        openFlags: 1,
      });
      expect(Number(review.rows[0]!.daysOverdue)).toBeGreaterThan(0);
    });

    it('exports to Excel like the other reports', async () => {
      const r = await admin.get('/reports/advisory.conversion/export.xlsx');
      expect(r.status).toBe(200);
      expect(r.headers['content-type']).toContain('spreadsheetml');
    });
  });

  describe('dashboards', () => {
    it('an Admin sees the advisory card and what needs attention; an advisor sees their follow-ups; others see none', async () => {
      const a = (await admin.get('/dashboards/me')).body as {
        sections: { advisory: Body };
        attention: { key: string }[];
      };
      expect(a.sections.advisory).toMatchObject({
        consultations: expect.any(Number),
        followUpsOverdue: expect.any(Number),
        protocolsOverdueReview: 1,
        openFlags: 1,
      });
      expect((a.sections.advisory.topProblems as Body[])[0]).toMatchObject({
        trend: expect.any(String),
      });
      expect(a.attention.map((x) => x.key)).toEqual(
        expect.arrayContaining(['followUpsOverdue', 'protocolsOverdueReview', 'openFlags']),
      );

      const c = (await cathedral.get('/dashboards/me')).body as { sections: { advisory: Body } };
      expect(c.sections.advisory.followUpsOverdue).toBeGreaterThanOrEqual(1);
      expect((c.sections.advisory.recentPrescriptions as Body[]).length).toBeGreaterThan(0);
      expect(c.sections.advisory).not.toHaveProperty('openFlags');
      expect(c.sections.advisory).not.toHaveProperty('protocolsOverdueReview');

      expect(
        ((await nonAdvisor.get('/dashboards/me')).body as { sections: Body }).sections,
      ).not.toHaveProperty('advisory');
      expect(
        ((await oda.get('/dashboards/me')).body as { sections: { advisory: Body } }).sections
          .advisory.followUpsOverdue,
      ).toBe(0);
    });
  });
});
