import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { PriorUseService } from '../../src/advisory/prior-use.service';
import { FarmDigestService } from '../../src/farms/farm-digest.service';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { ledgerSum, mkBatch, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
type Body = Record<string, unknown>;
const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const MONEY = /cost|price|amount|profit|margin|revenue|income|fee/i;
const moneyKeys = (v: unknown, path = ''): string[] =>
  Array.isArray(v)
    ? v.flatMap((x, i) => moneyKeys(x, `${path}[${i}]`))
    : v && typeof v === 'object'
      ? Object.entries(v).flatMap(([k, x]) =>
          MONEY.test(k) ? [`${path}.${k}`] : moneyKeys(x, `${path}.${k}`),
        )
      : [];

interface Warn {
  code: string;
  severity: string;
  needsTick: boolean;
}

/**
 * Phase 5, slice 3: treatments (planned, done, cancelled, voided) with the Advisory safety checks, farm-mode advice,
 * equipment and its logs, tasks that repeat, the calendar, and the morning digest. Made-up content.
 */
describe('farm treatments, equipment, tasks and the calendar', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let akure: Client;
  let ibadan: Client;
  let attendant: Client;
  let supply: Client;
  let akureFarm: string;
  let ibadanFarm: string;
  let akureStore: string;
  let adminId: string;
  let akureUserId: string;
  let ibadanUserId: string;
  const tag = randomBytes(2).toString('hex');
  const today = businessDate();
  let seq = 0;
  const code = () => `T${tag}-${(seq += 1)}`.toUpperCase();
  let maize: string;

  // products
  let plain: { id: string }; // no ingredients, litres
  let prodA: { id: string; name: string }; // ingredient X, protocol: PHI 14 days, at most 2 applications
  let prodB: { id: string }; // ingredient Y, same mechanism as X
  let prodC: { id: string; name: string }; // ingredient Z, must not be mixed with X
  let restricted: { id: string };
  let pellets: { id: string };
  let lotLate: { id: string };
  let lotEarly: { id: string };
  let produce: { id: string };

  const id = (r: { body: unknown }) => (r.body as { id: string }).id;
  const stock = (productId: string, qty: string, batchId?: string) =>
    t.prisma.$transaction((tx) =>
      t.app.get(InventoryService).post(tx, {
        type: 'OPENING',
        productId,
        locationId: akureStore,
        ...(batchId ? { batchId } : {}),
        qty,
        unitCost: '10',
        refType: 'OpeningStock',
        refId: 'test',
        createdById: adminId,
      }),
    );
  const cycle = async (over: Body = {}) => {
    const p = await ops.post(`/farms/${akureFarm}/plots`, { code: code(), areaM2: '5000' });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    const c = await akure.post('/crop-cycles', {
      plotId: id(p),
      cropId: maize,
      startDate: today,
      ...over,
    });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    return { cycle: id(c), plot: id(p) };
  };
  /** Dose: 10 knapsacks of 30 ml = 300 ml = 0.300 litres. */
  const dose = (productId: string, over: Body = {}): Body => ({
    kind: 'INSECTICIDE',
    productId,
    dosePerKnapsack: '30',
    dosePerKnapsackUom: 'ML',
    knapsacks: '10',
    appliedDate: today,
    ...over,
  });
  const codesOf = (r: { body: unknown }) =>
    ((r.body as { warnings: Warn[] }).warnings ?? []).map((w) => w.code);
  /** Checks, ticks every warning that needs a tick, and records. */
  const treat = async (c: string, body: Body, who: Client = akure) => {
    const chk = await who.post(`/crop-cycles/${c}/treatments/check`, body);
    expect(chk.status, JSON.stringify(chk.body)).toBe(200);
    const ticks = (chk.body as { warnings: Warn[] }).warnings
      .filter((w) => w.needsTick)
      .map((w) => w.code);
    return who.post(`/crop-cycles/${c}/treatments`, { ...body, acknowledgements: ticks });
  };
  const treatmentCount = (c: string) => t.prisma.treatment.count({ where: { cropCycleId: c } });

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    const au = await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] });
    akureUserId = au.id;
    akure = await t.as(au);
    const iu = await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-IBD'] });
    ibadanUserId = iu.id;
    ibadan = await t.as(iu);
    attendant = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    supply = await t.as(
      await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
    );
    const farms = (await admin.get('/farms')).body as {
      items: { id: string; name: string; locationId: string }[];
    };
    akureFarm = farms.items.find((f) => f.name === 'Akure farm')!.id;
    ibadanFarm = farms.items.find((f) => f.name === 'Ibadan farm')!.id;
    akureStore = farms.items.find((f) => f.name === 'Akure farm')!.locationId;
    maize = id(await admin.post('/advisory/crops', { name: `Maize ${tag}` }));

    const ing = (name: string, moaScheme: 'IRAC' | 'FRAC', moaGroup: string) =>
      t.prisma.activeIngredient.create({ data: { name: `${name} ${tag}`, moaScheme, moaGroup } });
    const [x, y, z] = [
      await ing('Ingredient X', 'IRAC', '3A'),
      await ing('Ingredient Y', 'IRAC', '3A'),
      await ing('Ingredient Z', 'IRAC', '1B'),
    ];
    const [lo, hi] = [x.id, z.id].sort() as [string, string];
    await t.prisma.doNotMix.create({ data: { ingredientAId: lo, ingredientBId: hi } });

    const chem = (name: string) =>
      mkProduct(t, {
        name: `${name} ${tag}`,
        kind: 'AGROCHEMICAL',
        baseUom: 'L',
        allowDecimalQty: true,
      });
    plain = await chem('Plain spray');
    prodA = await chem('Spray A');
    prodB = await chem('Spray B');
    prodC = await chem('Spray C');
    restricted = await chem('Restricted spray');
    await t.prisma.product.update({ where: { id: restricted.id }, data: { isRestricted: true } });
    for (const [p, i] of [
      [prodA, x],
      [prodB, y],
      [prodC, z],
    ] as const)
      await t.prisma.productIngredient.create({
        data: { productId: p.id, activeIngredientId: i.id },
      });
    const problem = await t.prisma.problem.create({
      data: { name: `Aphids ${tag}`, kind: 'PEST', subject: 'CROP' },
    });
    await t.prisma.protocol.create({
      data: {
        problemId: problem.id,
        subject: 'CROP',
        cropId: maize,
        productId: prodA.id,
        efficacyRating: 4,
        dosePerKnapsack: '30',
        dosePerKnapsackUom: 'ML',
        phiDays: 14,
        maxApplicationsPerSeason: 2,
        stageIds: [],
        animalClassIds: [],
        isDemo: true,
      },
    });
    pellets = await mkProduct(t, {
      name: `Pellets ${tag}`,
      kind: 'FERTILIZER',
      baseUom: 'KG',
      allowDecimalQty: true,
      tracksBatch: true,
    });
    lotLate = await mkBatch(t, pellets.id, `LATE-${tag}`, { expiry: addDays(today, 200) });
    lotEarly = await mkBatch(t, pellets.id, `EARLY-${tag}`, { expiry: addDays(today, 60) });
    produce = await mkProduct(t, { name: `Tomatoes ${tag}`, type: 'PRODUCE', baseUom: 'KG' });
    for (const p of [plain, prodA, prodB, prodC]) await stock(p.id, '100');
    await stock(restricted.id, '10');
    await stock(pellets.id, '20', lotLate.id);
    await stock(pellets.id, '20', lotEarly.id);
    await stock(produce.id, '5');
  });
  afterAll(async () => {
    await t?.close();
  });

  // ================================================================================================ treatments

  describe('recording a treatment that was done', () => {
    it('works out the quantity from knapsacks and dose, takes it from the farm’s stock, and is audited', async () => {
      const { cycle: c, plot } = await cycle();
      const before = await ledgerSum(t, plain.id, akureStore);
      const r = await akure.post(
        `/crop-cycles/${c}/treatments`,
        dose(plain.id, { notes: 'Morning' }),
      );
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        status: 'DONE',
        kind: 'INSECTICIDE',
        qtyUsedBase: '0.3',
        baseUom: 'L',
        appliedDate: today,
        plotIds: [plot],
        isPlanned: false,
        cropName: `Maize ${tag}`,
        farmName: 'Akure farm',
      });
      expect((r.body as { number: string }).number).toMatch(
        new RegExp(`^TRT-${today.slice(0, 4)}-\\d{6}$`),
      );
      expect((r.body as { stockMovementId: string }).stockMovementId).toBeTruthy();
      expect(Number(await ledgerSum(t, plain.id, akureStore))).toBeCloseTo(Number(before) - 0.3, 6);
      const move = await t.prisma.stockMovement.findFirstOrThrow({
        where: { refType: 'Treatment', refId: id(r) },
      });
      expect(move).toMatchObject({ type: 'FARM_USE', locationId: akureStore });
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'TREATMENT_RECORDED', entityId: id(r) },
        }),
      ).toBe(1);
      expect(moneyKeys(r.body)).toEqual([]);
      expect(((await akure.get(`/treatments/${id(r)}`)).body as { id: string }).id).toBe(id(r));
    });

    it('takes the quantity as given when there is no dose, and uses the lot that expires first', async () => {
      const { cycle: c } = await cycle();
      const r = await akure.post(`/crop-cycles/${c}/treatments`, {
        kind: 'FERTILIZER_PELLET',
        productId: pellets.id,
        qtyUsedBase: '5',
        appliedDate: today,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({ qtyUsedBase: '5', batchId: lotEarly.id });
      expect(await ledgerSum(t, pellets.id, akureStore)).toBe('35');
      const bal = await t.prisma.batchBalance.findFirstOrThrow({
        where: { batchId: lotEarly.id, locationId: akureStore },
      });
      expect(bal.qty.toString()).toBe('15');
    });

    it('checking first shows the quantity and warnings and saves nothing', async () => {
      const { cycle: c } = await cycle();
      const before = await ledgerSum(t, plain.id, akureStore);
      const r = await akure.post(`/crop-cycles/${c}/treatments/check`, dose(plain.id));
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ qtyUsedBase: '0.3', baseUom: 'L', requiresAdmin: false });
      expect(await treatmentCount(c)).toBe(0);
      expect(await ledgerSum(t, plain.id, akureStore)).toBe(before);
    });

    it('is refused when it is not possible, and nothing is saved', async () => {
      const { cycle: c } = await cycle();
      const other = await ops.post(`/farms/${ibadanFarm}/plots`, { code: code(), areaM2: '100' });
      const ledger = await ledgerSum(t, plain.id, akureStore);
      const cases: [string, Body, number][] = [
        ['in the future', dose(plain.id, { appliedDate: addDays(today, 1) }), 400],
        [
          'no dose and no quantity',
          { kind: 'FOLIAR', productId: plain.id, appliedDate: today },
          400,
        ],
        ['neither day', dose(plain.id, { appliedDate: undefined }), 400],
        ['both days', dose(plain.id, { plannedFor: addDays(today, 2) }), 400],
        [
          'a unit that cannot be turned into the product’s',
          dose(pellets.id, { dosePerKnapsackUom: 'ML' }),
          400,
        ],
        ['not a farm input', dose(produce.id), 400],
        ['a plot at another farm', dose(plain.id, { plotIds: [id(other)] }), 400],
        ['a lot of another product', dose(plain.id, { batchId: lotEarly.id }), 400],
        ['a money field', dose(plain.id, { cost: '5' }), 400],
      ];
      for (const [why, body, status] of cases) {
        const r = await akure.post(`/crop-cycles/${c}/treatments`, body);
        expect(r.status, `${why}: ${JSON.stringify(r.body)}`).toBe(status);
      }
      // more than the farm holds
      const big = await akure.post(`/crop-cycles/${c}/treatments`, {
        kind: 'FOLIAR',
        productId: plain.id,
        qtyUsedBase: '5000',
        appliedDate: today,
      });
      expect(big.status).toBeGreaterThanOrEqual(400);
      expect(await treatmentCount(c)).toBe(0);
      expect(await ledgerSum(t, plain.id, akureStore)).toBe(ledger);
    });

    it('is refused on a closed cycle, at another farm, and for the wrong roles', async () => {
      const { cycle: c } = await cycle();
      expect((await ibadan.post(`/crop-cycles/${c}/treatments`, dose(plain.id))).status).toBe(404);
      expect((await ibadan.post(`/crop-cycles/${c}/treatments/check`, dose(plain.id))).status).toBe(
        404,
      );
      for (const who of [attendant, supply])
        expect((await who.post(`/crop-cycles/${c}/treatments`, dose(plain.id))).status).toBe(403);
      expect((await t.http().get('/api/v1/treatments')).status).toBe(401);
      const closed = await akure.post(`/crop-cycles/${c}/status`, {
        version: 1,
        status: 'ABANDONED',
        reason: 'Flooded',
      });
      expect(closed.status).toBe(200);
      expect((await akure.post(`/crop-cycles/${c}/treatments`, dose(plain.id))).status).toBe(409);
    });
  });

  describe('the safety checks', () => {
    it('a spray that would still be inside its waiting period at harvest needs a tick', async () => {
      const { cycle: c } = await cycle({ expectedHarvestDate: addDays(today, 5) });
      const chk = await akure.post(`/crop-cycles/${c}/treatments/check`, dose(prodA.id));
      expect(codesOf(chk)).toContain('PHI_CONFLICT');
      const bare = await akure.post(`/crop-cycles/${c}/treatments`, dose(prodA.id));
      expect(bare.status).toBe(400);
      expect(JSON.stringify(bare.body)).toContain('PHI_CONFLICT');
      expect(await treatmentCount(c)).toBe(0);
      const ok = await akure.post(`/crop-cycles/${c}/treatments`, {
        ...dose(prodA.id),
        acknowledgements: ['PHI_CONFLICT'],
      });
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      const stored = (ok.body as { warnings: { code: string; acknowledgedById?: string }[] })
        .warnings;
      expect(stored.find((w) => w.code === 'PHI_CONFLICT')?.acknowledgedById).toBe(akureUserId);
    });

    it('the most applications in a season is checked against what was done on the cycle', async () => {
      const { cycle: c } = await cycle();
      for (let n = 0; n < 2; n++) {
        const chk = await akure.post(`/crop-cycles/${c}/treatments/check`, dose(prodA.id));
        expect(codesOf(chk)).not.toContain('MAX_APPLICATIONS');
        expect((await treat(c, dose(prodA.id))).status).toBe(201);
      }
      const third = await akure.post(`/crop-cycles/${c}/treatments/check`, dose(prodA.id));
      expect(codesOf(third)).toContain('MAX_APPLICATIONS');
      expect(codesOf(third)).toContain('ROTATION_SAME_MOA'); // the same product works the same way
      expect((await akure.post(`/crop-cycles/${c}/treatments`, dose(prodA.id))).status).toBe(400);
      expect(await treatmentCount(c)).toBe(2);
    });

    it('a product that works the same way as one used lately must be ticked; a different one need not', async () => {
      const { cycle: c } = await cycle();
      expect((await treat(c, dose(prodA.id))).status).toBe(201);
      expect(
        codesOf(await akure.post(`/crop-cycles/${c}/treatments/check`, dose(prodB.id))),
      ).toContain('ROTATION_SAME_MOA');
      for (const other of [prodC.id, plain.id])
        expect(
          codesOf(await akure.post(`/crop-cycles/${c}/treatments/check`, dose(other))),
        ).not.toContain('ROTATION_SAME_MOA');
    });

    it('products that must not be mixed are flagged when they go on the same day', async () => {
      const { cycle: c } = await cycle();
      const planned = await akure.post(
        `/crop-cycles/${c}/treatments`,
        dose(prodC.id, { appliedDate: undefined, plannedFor: addDays(today, 2) }),
      );
      expect(planned.status, JSON.stringify(planned.body)).toBe(201);
      const same = await akure.post(
        `/crop-cycles/${c}/treatments/check`,
        dose(prodA.id, { appliedDate: undefined, plannedFor: addDays(today, 2) }),
      );
      expect(codesOf(same)).toContain('DO_NOT_MIX');
      const mix = (same.body as { warnings: { code: string; message: string }[] }).warnings.find(
        (w) => w.code === 'DO_NOT_MIX',
      );
      expect(mix?.message).toContain(prodC.name);
      const otherDay = await akure.post(
        `/crop-cycles/${c}/treatments/check`,
        dose(prodA.id, { appliedDate: undefined, plannedFor: addDays(today, 3) }),
      );
      expect(codesOf(otherDay)).not.toContain('DO_NOT_MIX');
    });

    it('a restricted product can be planned by a farm manager but only an Admin records it as done', async () => {
      const { cycle: c } = await cycle();
      const chk = await akure.post(`/crop-cycles/${c}/treatments/check`, dose(restricted.id));
      expect(chk.body).toMatchObject({ requiresAdmin: true });
      expect(codesOf(chk)).toContain('RESTRICTED_PRODUCT');
      const before = await ledgerSum(t, restricted.id, akureStore);
      expect((await akure.post(`/crop-cycles/${c}/treatments`, dose(restricted.id))).status).toBe(
        403,
      );
      expect((await ops.post(`/crop-cycles/${c}/treatments`, dose(restricted.id))).status).toBe(
        403,
      );
      const plan = await akure.post(
        `/crop-cycles/${c}/treatments`,
        dose(restricted.id, { appliedDate: undefined, plannedFor: today }),
      );
      expect(plan.status, JSON.stringify(plan.body)).toBe(201);
      expect(plan.body).toMatchObject({ status: 'PLANNED' });
      expect(
        (await akure.post(`/treatments/${id(plan)}/complete`, { appliedDate: today })).status,
      ).toBe(403);
      expect(await ledgerSum(t, restricted.id, akureStore)).toBe(before);
      const done = await admin.post(`/treatments/${id(plan)}/complete`, { appliedDate: today });
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      expect(done.body).toMatchObject({ status: 'DONE' });
      expect(Number(await ledgerSum(t, restricted.id, akureStore))).toBeCloseTo(
        Number(before) - 0.3,
        6,
      );
    });
  });

  describe('planning, completing, cancelling and voiding', () => {
    it('a plan moves no stock and appears as a task; doing it posts the stock and finishes the task', async () => {
      const { cycle: c } = await cycle();
      const ledger = await ledgerSum(t, plain.id, akureStore);
      const day = addDays(today, 3);
      const r = await akure.post(
        `/crop-cycles/${c}/treatments`,
        dose(plain.id, { appliedDate: undefined, plannedFor: day }),
      );
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        status: 'PLANNED',
        isPlanned: true,
        plannedFor: day,
        stockMovementId: null,
      });
      expect(await ledgerSum(t, plain.id, akureStore)).toBe(ledger);
      const tasks = (
        (await akure.get(`/farm-tasks?farmId=${akureFarm}&from=${day}&to=${day}`)).body as {
          items: {
            id: string;
            sourceType: string;
            sourceId: string;
            type: string;
            status: string;
          }[];
        }
      ).items.filter((x) => x.sourceId === id(r));
      expect(tasks).toHaveLength(1);
      expect(tasks[0]).toMatchObject({ sourceType: 'Treatment', type: 'SPRAY', status: 'OPEN' });
      // the task is finished by finishing the treatment, not on its own
      expect((await akure.post(`/farm-tasks/${tasks[0]!.id}/complete`)).status).toBe(409);
      expect((await akure.post(`/farm-tasks/${tasks[0]!.id}/cancel`, {})).status).toBe(409);
      expect((await akure.patch(`/farm-tasks/${tasks[0]!.id}`, { title: 'Changed' })).status).toBe(
        409,
      );
      // what was really used replaces the plan
      const done = await akure.post(`/treatments/${id(r)}/complete`, {
        appliedDate: today,
        knapsacks: '4',
        dosePerKnapsack: '50',
        dosePerKnapsackUom: 'ML',
      });
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      expect(done.body).toMatchObject({
        status: 'DONE',
        appliedDate: today,
        qtyUsedBase: '0.2',
        knapsacks: '4',
      });
      expect(Number(await ledgerSum(t, plain.id, akureStore))).toBeCloseTo(Number(ledger) - 0.2, 6);
      expect(
        ((await akure.get(`/farm-tasks/${tasks[0]!.id}`)).body as { status: string }).status,
      ).toBe('DONE');
      expect(
        (await akure.post(`/treatments/${id(r)}/complete`, { appliedDate: today })).status,
      ).toBe(409);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'TREATMENT_COMPLETED', entityId: id(r) },
        }),
      ).toBe(1);
    });

    it('a plan that will not happen is cancelled with a reason; nothing moves; its task is cancelled', async () => {
      const { cycle: c } = await cycle();
      const ledger = await ledgerSum(t, plain.id, akureStore);
      const r = await akure.post(
        `/crop-cycles/${c}/treatments`,
        dose(plain.id, { appliedDate: undefined, plannedFor: addDays(today, 2) }),
      );
      expect((await akure.post(`/treatments/${id(r)}/cancel`, {})).status).toBe(400);
      const x = await akure.post(`/treatments/${id(r)}/cancel`, { reason: 'Rain forecast' });
      expect(x.status, JSON.stringify(x.body)).toBe(200);
      expect(x.body).toMatchObject({ status: 'CANCELLED' });
      expect(await ledgerSum(t, plain.id, akureStore)).toBe(ledger);
      const task = await t.prisma.farmTask.findFirstOrThrow({
        where: { sourceType: 'Treatment', sourceId: id(r) },
      });
      expect(task.status).toBe('CANCELLED');
      expect((await akure.post(`/treatments/${id(r)}/cancel`, { reason: 'Again' })).status).toBe(
        409,
      );
      expect(
        (await akure.post(`/treatments/${id(r)}/complete`, { appliedDate: today })).status,
      ).toBe(409);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'TREATMENT_CANCELLED', entityId: id(r) },
        }),
      ).toBe(1);
      // a past plan, or one on another farm
      expect(
        (
          await akure.post(
            `/crop-cycles/${c}/treatments`,
            dose(plain.id, { appliedDate: undefined, plannedFor: addDays(today, -1) }),
          )
        ).status,
      ).toBe(400);
      expect((await ibadan.post(`/treatments/${id(r)}/cancel`, { reason: 'x' })).status).toBe(404);
    });

    it('one recorded in error is voided by the Admin or Operations Manager: the stock goes back by a reversal', async () => {
      const { cycle: c } = await cycle();
      const ledger = await ledgerSum(t, plain.id, akureStore);
      const r = await akure.post(`/crop-cycles/${c}/treatments`, {
        kind: 'FOLIAR',
        productId: plain.id,
        qtyUsedBase: '2',
        appliedDate: today,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(Number(await ledgerSum(t, plain.id, akureStore))).toBeCloseTo(Number(ledger) - 2, 6);
      expect((await akure.post(`/treatments/${id(r)}/void`, { reason: 'Wrong plot' })).status).toBe(
        403,
      );
      expect((await ops.post(`/treatments/${id(r)}/void`, {})).status).toBe(400);
      const v = await ops.post(`/treatments/${id(r)}/void`, { reason: 'Wrong plot' });
      expect(v.status, JSON.stringify(v.body)).toBe(200);
      expect(v.body).toMatchObject({ status: 'CANCELLED' });
      expect(await ledgerSum(t, plain.id, akureStore)).toBe(ledger);
      const moves = await t.prisma.stockMovement.findMany({
        where: { refType: 'Treatment', refId: id(r) },
        orderBy: { at: 'asc' },
      });
      expect(moves.map((m) => m.type)).toEqual(['FARM_USE', 'REVERSAL']);
      expect(moves[1]!.reversalOfId).toBe(moves[0]!.id);
      expect((await ops.post(`/treatments/${id(r)}/void`, { reason: 'Again' })).status).toBe(409);
      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'TREATMENT_VOIDED', entityId: id(r) },
      });
      expect(audit.reason).toBe('Wrong plot');
      // it no longer counts toward the season
      const prior = await t.app.get(PriorUseService).forCycle(c);
      expect(prior.applicationsByProduct.size).toBe(0);
    });

    it('lists are scoped to the farm and can be filtered', async () => {
      const { cycle: c } = await cycle();
      await akure.post(`/crop-cycles/${c}/treatments`, dose(plain.id));
      await akure.post(
        `/crop-cycles/${c}/treatments`,
        dose(plain.id, { appliedDate: undefined, plannedFor: addDays(today, 1) }),
      );
      const all = (await akure.get(`/treatments?cropCycleId=${c}`)).body as {
        items: { status: string }[];
        total: number;
      };
      expect(all.total).toBe(2);
      expect(
        ((await akure.get(`/treatments?cropCycleId=${c}&status=PLANNED`)).body as { total: number })
          .total,
      ).toBe(1);
      expect(
        ((await ibadan.get(`/treatments?cropCycleId=${c}`)).body as { total: number }).total,
      ).toBe(0);
      expect((await ibadan.get(`/treatments/${id({ body: all.items[0] })}`)).status).toBe(404);
      expect(moneyKeys(all)).toEqual([]);
    });
  });

  describe('advice from a crop cycle', () => {
    it('starts a farm consultation prefilled from the cycle, and only for people at that farm', async () => {
      const { cycle: c } = await cycle({
        expectedHarvestDate: addDays(today, 60),
        varietyText: 'Local',
      });
      const r = await akure.post(`/crop-cycles/${c}/advice`, {});
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        mode: 'FARM',
        subject: 'CROP',
        cropCycleId: c,
        farmId: akureFarm,
        cropName: `Maize ${tag}`,
        locationId: akureStore,
        plannedHarvestDate: addDays(today, 60),
        varietyText: 'Local',
        farmSizeUom: 'M2',
      });
      expect((await ibadan.post(`/crop-cycles/${c}/advice`, {})).status).toBe(404);
      expect((await attendant.post(`/crop-cycles/${c}/advice`, {})).status).toBe(404); // not their farm
    });

    it('a consultation cannot name a cycle from another farm or another crop', async () => {
      const { cycle: c } = await cycle();
      const ibadanStore = ((await admin.get(`/farms/${ibadanFarm}`)).body as { locationId: string })
        .locationId;
      const wrongFarm = await admin.post('/advisory/consultations', {
        locationId: ibadanStore,
        subject: 'CROP',
        cropId: maize,
        cropCycleId: c,
      });
      expect(wrongFarm.status).toBe(400);
      const other = id(await admin.post('/advisory/crops', { name: `Okra ${tag}` }));
      const wrongCrop = await admin.post('/advisory/consultations', {
        locationId: akureStore,
        subject: 'CROP',
        cropId: other,
        cropCycleId: c,
      });
      expect(wrongCrop.status).toBe(400);
    });

    it('what has been done on the cycle feeds the rotation and the count, and a plan does not', async () => {
      const { cycle: c } = await cycle();
      expect((await treat(c, dose(prodA.id))).status).toBe(201);
      expect(
        (await treat(c, dose(prodB.id, { appliedDate: undefined, plannedFor: addDays(today, 4) })))
          .status,
      ).toBe(201);
      const prior = await t.app.get(PriorUseService).forCycle(c);
      expect(prior.applicationsByProduct.get(prodA.id)).toBe(1);
      expect(prior.applicationsByProduct.has(prodB.id)).toBe(false);
      expect(prior.used).toHaveLength(1);
      expect(prior.used[0]).toMatchObject({
        scheme: 'IRAC',
        group: '3A',
        on: today,
        productId: prodA.id,
      });
      // a farm consultation has no customer: its history is the cycle's
      const viaConsultation = await t.app.get(PriorUseService).forConsultation({
        id: 'x',
        customerId: null,
        subject: 'CROP',
        cropId: maize,
        speciesId: null,
        cropCycleId: c,
      });
      expect(viaConsultation.applicationsByProduct.get(prodA.id)).toBe(1);
    });
  });

  // ================================================================================================ equipment

  describe('equipment', () => {
    let sprayer: string;
    it('is registered at a farm by its manager, with service due worked out', async () => {
      const r = await akure.post('/equipment', {
        farmId: akureFarm,
        name: `Sprayer ${tag}`,
        type: 'Knapsack sprayer',
        serialNo: 'KS-1',
        serviceIntervalDays: 30,
        lastServicedAt: addDays(today, -40),
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      sprayer = id(r);
      expect(r.body).toMatchObject({
        status: 'ACTIVE',
        farmName: 'Akure farm',
        lastServicedAt: addDays(today, -40),
        nextServiceDue: addDays(today, -10),
        serviceOverdue: true,
        daysToService: -10,
      });
      expect(moneyKeys(r.body)).toEqual([]);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'EQUIPMENT_CREATED', entityId: sprayer },
        }),
      ).toBe(1);
      expect(
        (await ibadan.post('/equipment', { farmId: akureFarm, name: 'X', type: 'Y' })).status,
      ).toBe(404);
      for (const who of [attendant, supply])
        expect(
          (await who.post('/equipment', { farmId: akureFarm, name: 'X', type: 'Y' })).status,
        ).toBe(403);
      expect(
        (
          await akure.post('/equipment', {
            farmId: akureFarm,
            name: 'X',
            type: 'Y',
            lastServicedAt: addDays(today, 1),
          })
        ).status,
      ).toBe(400);
    });

    it('is listed for the farm only, and can be filtered to what is due for service', async () => {
      const mine = (await akure.get(`/equipment?farmId=${akureFarm}`)).body as {
        items: { id: string }[];
      };
      expect(mine.items.map((e) => e.id)).toContain(sprayer);
      expect(
        ((await ibadan.get('/equipment')).body as { items: { id: string }[] }).items.map(
          (e) => e.id,
        ),
      ).not.toContain(sprayer);
      expect((await ibadan.get(`/equipment/${sprayer}`)).status).toBe(404);
      const due = (await akure.get('/equipment?dueForService=true')).body as {
        items: { id: string }[];
      };
      expect(due.items.map((e) => e.id)).toContain(sprayer);
    });

    it('a service moves the last service day forward only; a breakdown and a repair change its state', async () => {
      const svc = await akure.post(`/equipment/${sprayer}/logs`, {
        date: today,
        kind: 'SERVICE',
        notes: 'New nozzle',
      });
      expect(svc.status, JSON.stringify(svc.body)).toBe(201);
      let e = (await akure.get(`/equipment/${sprayer}`)).body as Body;
      expect(e).toMatchObject({
        lastServicedAt: today,
        nextServiceDue: addDays(today, 30),
        serviceOverdue: false,
      });
      await akure.post(`/equipment/${sprayer}/logs`, { date: addDays(today, -5), kind: 'SERVICE' });
      e = (await akure.get(`/equipment/${sprayer}`)).body as Body;
      expect(e.lastServicedAt).toBe(today);
      const due = (await akure.get('/equipment?dueForService=true')).body as {
        items: { id: string }[];
      };
      expect(due.items.map((x) => x.id)).not.toContain(sprayer);

      expect(
        (await akure.post(`/equipment/${sprayer}/logs`, { date: today, kind: 'BREAKDOWN' })).status,
      ).toBe(201);
      expect(((await akure.get(`/equipment/${sprayer}`)).body as Body).status).toBe('UNDER_REPAIR');
      expect(
        (await akure.post(`/equipment/${sprayer}/logs`, { date: today, kind: 'REPAIR' })).status,
      ).toBe(201);
      e = (await akure.get(`/equipment/${sprayer}`)).body as Body;
      expect(e.status).toBe('ACTIVE');
      expect((e.logs as unknown[]).length).toBe(4);
      expect(moneyKeys(e)).toEqual([]);
      expect(
        (
          await akure.post(`/equipment/${sprayer}/logs`, {
            date: addDays(today, 1),
            kind: 'CLEANING',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await akure.post(`/equipment/${sprayer}/logs`, {
            date: today,
            kind: 'REPAIR',
            cost: '5000',
          })
        ).status,
      ).toBe(400); // a repair’s cost is an expense report, never a field here
      expect(
        await t.prisma.auditLog.count({ where: { action: 'EQUIPMENT_LOGGED', entityId: sprayer } }),
      ).toBe(4);
    });

    it('retired equipment takes no more logs until it is set back to active', async () => {
      const r = await akure.post('/equipment', {
        farmId: akureFarm,
        name: `Old pump ${tag}`,
        type: 'Pump',
      });
      const eq = id(r);
      expect((await akure.patch(`/equipment/${eq}`, { status: 'RETIRED' })).status).toBe(200);
      expect(
        (await akure.post(`/equipment/${eq}/logs`, { date: today, kind: 'CLEANING' })).status,
      ).toBe(409);
      expect((await akure.patch(`/equipment/${eq}`, { name: 'Renamed' })).status).toBe(409);
      expect(
        (await akure.patch(`/equipment/${eq}`, { status: 'ACTIVE', name: 'Renamed' })).status,
      ).toBe(200);
      expect((await ibadan.patch(`/equipment/${eq}`, { name: 'Mine now' })).status).toBe(404);
    });
  });

  // ================================================================================================ tasks

  describe('tasks', () => {
    it('are created for a farm, with an assignee who works there, and cannot be due in the past', async () => {
      const r = await akure.post('/farm-tasks', {
        farmId: akureFarm,
        title: `Weed block ${tag}`,
        type: 'WEED',
        dueDate: addDays(today, 2),
        assignedToUserId: akureUserId,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        status: 'OPEN',
        type: 'WEED',
        farmName: 'Akure farm',
        overdue: false,
        assignedToUserId: akureUserId,
      });
      expect(moneyKeys(r.body)).toEqual([]);
      const body = { farmId: akureFarm, title: 'X', dueDate: addDays(today, 1) };
      expect(
        (await akure.post('/farm-tasks', { ...body, dueDate: addDays(today, -1) })).status,
      ).toBe(400);
      expect(
        (await akure.post('/farm-tasks', { ...body, assignedToUserId: ibadanUserId })).status,
      ).toBe(400);
      expect((await akure.post('/farm-tasks', { ...body, assignedToName: 'Mr Ade' })).status).toBe(
        201,
      );
      expect((await ibadan.post('/farm-tasks', body)).status).toBe(404);
      for (const who of [attendant, supply])
        expect((await who.post('/farm-tasks', body)).status).toBe(403);
      expect((await akure.post('/farm-tasks', { ...body, plotId: 'nope' })).status).toBe(400);
    });

    it('a repeating task makes its next when done, until its last day', async () => {
      const r = await akure.post('/farm-tasks', {
        farmId: akureFarm,
        title: `Scout for pests ${tag}`,
        type: 'OTHER',
        dueDate: today,
        recurrence: { everyDays: 7, until: addDays(today, 10) },
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const first = await akure.post(`/farm-tasks/${id(r)}/complete`);
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      const f = first.body as { task: Body; next: Body | null };
      expect(f.task).toMatchObject({ status: 'DONE' });
      expect(f.next).toMatchObject({
        status: 'OPEN',
        dueDate: addDays(today, 7),
        recurrence: { everyDays: 7, until: addDays(today, 10) },
        title: `Scout for pests ${tag}`,
      });
      const second = await akure.post(`/farm-tasks/${(f.next as { id: string }).id}/complete`);
      expect((second.body as { next: unknown }).next).toBeNull(); // the 14th is past the last day
      expect((await akure.post(`/farm-tasks/${id(r)}/complete`)).status).toBe(409);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'FARM_TASK_COMPLETED', entityId: id(r) },
        }),
      ).toBe(1);
    });

    it('an open task can be changed or cancelled; one that is dealt with cannot', async () => {
      const r = await akure.post('/farm-tasks', {
        farmId: akureFarm,
        title: 'Fix fence',
        dueDate: addDays(today, 3),
      });
      const up = await akure.patch(`/farm-tasks/${id(r)}`, {
        title: 'Fix the fence',
        dueDate: addDays(today, 4),
        recurrence: { everyDays: 30 },
      });
      expect(up.status, JSON.stringify(up.body)).toBe(200);
      expect(up.body).toMatchObject({
        title: 'Fix the fence',
        dueDate: addDays(today, 4),
        recurrence: { everyDays: 30 },
      });
      expect(
        (await akure.patch(`/farm-tasks/${id(r)}`, { dueDate: addDays(today, -2) })).status,
      ).toBe(400);
      const x = await akure.post(`/farm-tasks/${id(r)}/cancel`, {
        reason: 'Done by the contractor',
      });
      expect(x.status).toBe(200);
      expect(x.body).toMatchObject({ status: 'CANCELLED' });
      expect((await akure.post(`/farm-tasks/${id(r)}/complete`)).status).toBe(409);
      expect((await akure.patch(`/farm-tasks/${id(r)}`, { title: 'Again' })).status).toBe(409);
      expect((await ibadan.get(`/farm-tasks/${id(r)}`)).status).toBe(404);
    });

    it('open tasks whose day has passed are listed as overdue; “mine” shows only mine', async () => {
      const late = await t.prisma.farmTask.create({
        data: {
          farmId: akureFarm,
          title: `Overdue job ${tag}`,
          type: 'CLEAN',
          dueDate: new Date(`${addDays(today, -3)}T00:00:00Z`),
          assignedToUserId: akureUserId,
          createdById: adminId,
        },
      });
      const od = (await akure.get(`/farm-tasks?overdue=true&farmId=${akureFarm}`)).body as {
        items: { id: string; overdue: boolean; status: string }[];
      };
      const row = od.items.find((x) => x.id === late.id);
      expect(row).toMatchObject({ overdue: true, status: 'OPEN' });
      expect(od.items.every((x) => x.status === 'OPEN' && x.overdue)).toBe(true);
      const mine = (await akure.get('/farm-tasks?mine=true')).body as {
        items: { assignedToUserId: string }[];
      };
      expect(mine.items.length).toBeGreaterThan(0);
      expect(mine.items.every((x) => x.assignedToUserId === akureUserId)).toBe(true);
      expect(
        ((await ibadan.get(`/farm-tasks?farmId=${akureFarm}`)).body as { items: unknown[] }).items,
      ).toHaveLength(0);
    });
  });

  // ================================================================================================ calendar

  describe('the calendar', () => {
    it('lists tasks, planned treatments, nursery transplants, harvests and service due, oldest first, without duplicates', async () => {
      const from = today;
      const to = addDays(today, 10);
      const { cycle: c } = await cycle({ expectedHarvestDate: addDays(today, 5) });
      const task = await akure.post('/farm-tasks', {
        farmId: akureFarm,
        title: `Calendar task ${tag}`,
        dueDate: addDays(today, 2),
      });
      const cancelled = await akure.post('/farm-tasks', {
        farmId: akureFarm,
        title: `Calendar cancelled ${tag}`,
        dueDate: addDays(today, 2),
      });
      await akure.post(`/farm-tasks/${id(cancelled)}/cancel`, {});
      const plan = await akure.post(
        `/crop-cycles/${c}/treatments`,
        dose(plain.id, { appliedDate: undefined, plannedFor: addDays(today, 3) }),
      );
      const nursery = await akure.post('/nursery-batches', {
        farmId: akureFarm,
        cropId: maize,
        sowDate: today,
        qtySown: 100,
        expectedTransplantDate: addDays(today, 4),
      });
      expect(nursery.status, JSON.stringify(nursery.body)).toBe(201);
      const eq = await akure.post('/equipment', {
        farmId: akureFarm,
        name: `Calendar mower ${tag}`,
        type: 'Mower',
        serviceIntervalDays: 30,
        lastServicedAt: addDays(today, -24),
      });
      const r = await akure.get(`/farm-calendar?farmId=${akureFarm}&from=${from}&to=${to}`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const items = (
        r.body as { items: { kind: string; date: string; refId: string; title: string }[] }
      ).items;
      const has = (kind: string, refId: string) =>
        items.some((i) => i.kind === kind && i.refId === refId);
      expect(has('TASK', id(task))).toBe(true);
      expect(has('TASK', id(cancelled))).toBe(false);
      expect(has('TREATMENT', id(plan))).toBe(true);
      expect(has('TRANSPLANT', id(nursery))).toBe(true);
      expect(has('HARVEST', c)).toBe(true);
      expect(has('SERVICE', id(eq))).toBe(true);
      expect(items.find((i) => i.refId === id(eq))?.date).toBe(addDays(today, 6));
      // the plan appears once, as the treatment, and not again as its task
      const sourceTask = await t.prisma.farmTask.findFirstOrThrow({
        where: { sourceType: 'Treatment', sourceId: id(plan) },
      });
      expect(items.some((i) => i.refId === sourceTask.id)).toBe(false);
      expect([...items].map((i) => i.date)).toEqual([...items].map((i) => i.date).sort());
      expect(moneyKeys(r.body)).toEqual([]);
      // outside the range: nothing
      const later = (
        (
          await akure.get(
            `/farm-calendar?farmId=${akureFarm}&from=${addDays(today, 200)}&to=${addDays(today, 210)}`,
          )
        ).body as { items: { refId: string }[] }
      ).items;
      expect(later.some((i) => i.refId === id(task))).toBe(false);
    });

    it('a farm manager sees their own farm only; the range is limited; nobody else may look', async () => {
      const q = `from=${today}&to=${addDays(today, 10)}`;
      expect(
        ((await ibadan.get(`/farm-calendar?farmId=${akureFarm}&${q}`)).body as { items: unknown[] })
          .items,
      ).toHaveLength(0);
      const own = (await akure.get(`/farm-calendar?${q}`)).body as { items: { farmId: string }[] };
      expect(own.items.length).toBeGreaterThan(0);
      expect(own.items.every((i) => i.farmId === akureFarm)).toBe(true);
      const both = (await admin.get(`/farm-calendar?${q}`)).body as { items: { farmId: string }[] };
      expect(both.items.length).toBeGreaterThanOrEqual(own.items.length);
      expect(
        (await akure.get(`/farm-calendar?from=${today}&to=${addDays(today, 200)}`)).status,
      ).toBe(400);
      expect(
        (await akure.get(`/farm-calendar?from=${today}&to=${addDays(today, -1)}`)).status,
      ).toBe(400);
      expect((await akure.get('/farm-calendar')).status).toBe(400);
      for (const who of [attendant, supply])
        expect((await who.get(`/farm-calendar?${q}`)).status).toBe(403);
      expect((await t.http().get(`/api/v1/farm-calendar?${q}`)).status).toBe(401);
    });
  });

  // ================================================================================================ digest

  describe('the morning digest', () => {
    it('emails each farm’s manager what is due or late, once a day, and nobody else', async () => {
      await t.prisma.farmTask.create({
        data: {
          farmId: akureFarm,
          title: `Weed the lower field ${tag}`,
          type: 'WEED',
          dueDate: new Date(`${addDays(today, -2)}T00:00:00Z`),
          createdById: adminId,
        },
      });
      const svc = t.app.get(FarmDigestService);
      const mails = (userId: string) =>
        t.prisma.outboundMessage.findMany({
          where: { userId, templateKey: 'task.farm_digest' },
          orderBy: { createdAt: 'asc' },
        });
      const before = (await mails(akureUserId)).length;
      const first = await svc.run(today);
      expect(first.told).toBeGreaterThanOrEqual(1);
      const sent = await mails(akureUserId);
      expect(sent).toHaveLength(before + 1);
      const last = sent[sent.length - 1]!;
      expect(last.body).toContain(`Weed the lower field ${tag}`);
      expect(last.body).toMatch(/2 days late/);
      expect(last.subject).toContain('Akure farm');
      // nothing is due at Ibadan, so its manager hears nothing
      expect(await mails(ibadanUserId)).toHaveLength(0);
      // the same day again, or from a second worker: nothing more
      expect((await svc.run(today)).told).toBe(0);
      expect(await mails(akureUserId)).toHaveLength(before + 1);
      // the next day it speaks again
      expect((await svc.run(addDays(today, 1))).told).toBeGreaterThanOrEqual(1);
      expect(await mails(akureUserId)).toHaveLength(before + 2);
    });
  });
});
