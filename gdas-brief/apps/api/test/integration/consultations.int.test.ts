import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { startTestApp, type TestApp } from '../helpers/harness';
import { mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
type Body = Record<string, unknown>;
type Option = {
  protocolId: string;
  productName: string;
  rank: number;
  stageSpecific: boolean;
  dose: Body;
  stock: { status: string; onHand: string; otherLocations: { name: string; qtyOnHand: string }[] };
  substitutes: { name: string }[];
  warnings: { code: string; severity: string }[];
  packPrice?: string | null;
  treatmentPrice?: string | null;
};
const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Phase 4, slice 4: the consultation API (docs/modules/advisory.md §3 and §4). All content is made up for the tests. */
describe('advisory consultations', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let cathedral: Client; // store attendant, advisor
  let oda: Client;
  let nonAdvisor: Client;
  let supply: Client;
  let farm: Client; // farm manager, advisor, at Akure
  let loc: Record<string, string>;
  let customerId: string;
  const today = businessDate();

  // knowledge base
  let maize: string,
    cassava: string,
    vegetative: string,
    flowering: string,
    pig: string,
    grower: string;
  let armyworm: string, blight: string, worms: string, cassavaOnly: string;
  let holes: string, frass: string, wilting: string, spots: string, thin: string;
  let sprayA: { id: string },
    sprayB: { id: string },
    sprayC: { id: string },
    sprayD: { id: string },
    sprayE: { id: string };
  let restricted: { id: string }, drench: { id: string }, perHead: { id: string };
  let protoA: string, protoC: string, protoR: string, protoStage: string;

  const id = (r: { body: unknown }) => (r.body as { id: string }).id;

  async function product(name: string, packUnits: string, price: string | null, extra: Body = {}) {
    const p = await mkProduct(t, { name, baseUom: 'ML', kind: 'AGROCHEMICAL' });
    const pack = await t.prisma.productPack.create({
      data: {
        productId: p.id,
        name: `${packUnits} ml`,
        uom: 'BOTTLE',
        unitsPerPack: packUnits,
        isDefaultSale: true,
      },
    });
    if (price)
      await t.prisma.productPrice.create({
        data: {
          productId: p.id,
          packId: pack.id,
          sellingPrice: price,
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          setById: 'seed',
        },
      });
    if (Object.keys(extra).length)
      await t.prisma.product.update({ where: { id: p.id }, data: extra });
    return p;
  }
  const stock = (productId: string, code: string, qty: string) =>
    t.prisma.stockBalance.create({ data: { productId, locationId: loc[code]!, qtyOnHand: qty } });
  const protocol = (b: Body) =>
    admin.post('/advisory/protocols', { sourceRef: 'Made-up label', ...b });

  beforeAll(async () => {
    t = await startTestApp();
    admin = await t.as(await t.createUser({ role: Role.ADMIN }));
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    cathedral = await t.as(
      await t.createUser({
        role: Role.STORE_ATTENDANT,
        locationCodes: ['LOC-CAT'],
        isAdvisor: true,
      }),
    );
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
    supply = await t.as(
      await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
    );
    farm = await t.as(
      await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'], isAdvisor: true }),
    );
    loc = Object.fromEntries((await t.prisma.location.findMany()).map((l) => [l.code, l.id]));
    customerId = (
      await t.prisma.customer.create({ data: { name: 'Test Farmer', phone: '+2348030000001' } })
    ).id;

    maize = id(await admin.post('/advisory/crops', { name: 'Maize' }));
    cassava = id(await admin.post('/advisory/crops', { name: 'Cassava' }));
    vegetative = id(await admin.post(`/advisory/crops/${maize}/stages`, { name: 'Vegetative' }));
    flowering = id(await admin.post(`/advisory/crops/${maize}/stages`, { name: 'Flowering' }));
    await admin.post(`/advisory/crops/${cassava}/stages`, { name: 'Tuber filling' });
    pig = id(await admin.post('/advisory/species', { name: 'Pig' }));
    grower = id(await admin.post(`/advisory/species/${pig}/classes`, { name: 'Grower' }));
    const prob = async (name: string, kind: string, subject: string, hosts: Body[]) =>
      id(await admin.post('/advisory/problems', { name, kind, subject, hosts }));
    armyworm = await prob('Armyworm', 'PEST', 'CROP', [{ cropId: maize }]);
    blight = await prob('Blight', 'DISEASE', 'CROP', [{ cropId: maize }, { cropId: cassava }]);
    cassavaOnly = await prob('Mealybug', 'PEST', 'CROP', [{ cropId: cassava }]);
    worms = await prob('Worms', 'PARASITE', 'ANIMAL', [{ speciesId: pig }]);
    const sym = async (description: string, subject: string) =>
      id(await admin.post('/advisory/symptoms', { description, subject }));
    holes = await sym('Holes in leaves', 'CROP');
    frass = await sym('Frass in whorl', 'CROP');
    wilting = await sym('Wilting', 'CROP');
    spots = await sym('Brown spots', 'CROP');
    thin = await sym('Thin despite eating', 'ANIMAL');
    const weights = (problemId: string, symptoms: Body[]) =>
      admin.put(`/advisory/problems/${problemId}/symptoms`, { symptoms });
    await weights(armyworm, [
      { symptomId: holes, weight: 4 },
      { symptomId: frass, weight: 5 },
      { symptomId: wilting, weight: 1 },
    ]);
    await weights(blight, [
      { symptomId: spots, weight: 5 },
      { symptomId: wilting, weight: 2 },
    ]);
    await weights(cassavaOnly, [{ symptomId: holes, weight: 2 }]);
    await weights(worms, [{ symptomId: thin, weight: 4 }]);

    // products: A (first line, in stock here and at Oda), B (cheaper, partial stock), C (no stock; a substitute of A), D (same
    // ingredient as A, in stock: A's substitute), restricted
    sprayA = await product('Spray A', '250', '3600.00');
    sprayB = await product('Spray B', '250', '2000.00');
    sprayC = await product('Spray C', '250', null);
    sprayD = await product('Spray D', '250', '3000.00');
    sprayE = await product('Spray E', '250', '2500.00'); // same ingredient, no protocol: offered as a substitute
    restricted = await product('Restricted spray', '100', '9000.00', { isRestricted: true });
    drench = await product('Pig drench', '50', '2400.00', { withdrawalDaysMilk: null });
    perHead = await product('Pig tonic', '100', '1500.00');
    await stock(sprayA.id, 'LOC-CAT', '5000');
    await stock(sprayA.id, 'LOC-ODA', '800');
    await stock(sprayB.id, 'LOC-CAT', '400'); // 900 needed: partial
    await stock(sprayD.id, 'LOC-CAT', '2000');
    await stock(sprayE.id, 'LOC-CAT', '300');
    await stock(restricted.id, 'LOC-CAT', '1000');
    await stock(drench.id, 'LOC-CAT', '1000');
    await stock(perHead.id, 'LOC-CAT', '1000');
    const ing = async (name: string) =>
      id(await admin.post('/advisory/ingredients', { name, moaScheme: 'IRAC', moaGroup: '3A' }));
    const [ia, ib] = [await ing('Ingredient One'), await ing('Ingredient Two')];
    for (const [p, i] of [
      [sprayA, ia],
      [sprayC, ia],
      [sprayD, ia],
      [sprayE, ia],
      [sprayB, ib],
    ] as const)
      await t.prisma.productIngredient.create({ data: { productId: p.id, activeIngredientId: i } });

    const crop = {
      cropId: maize,
      dosePerKnapsack: '30',
      dosePerKnapsackUom: 'ML',
      knapsackLitres: '15',
      sprayVolumeLitresPerHa: '300',
      roundsRecommended: 3,
      intervalDays: 7,
    };
    protoA = id(
      await protocol({
        ...crop,
        problemId: armyworm,
        productId: sprayA.id,
        efficacyRating: 4,
        isFirstLine: true,
        phiDays: 14,
      }),
    );
    await protocol({ ...crop, problemId: armyworm, productId: sprayB.id, efficacyRating: 5 });
    protoC = id(
      await protocol({ ...crop, problemId: armyworm, productId: sprayC.id, efficacyRating: 3 }),
    );
    await protocol({ ...crop, problemId: armyworm, productId: sprayD.id, efficacyRating: 3 });
    protoR = id(
      await protocol({ ...crop, problemId: armyworm, productId: restricted.id, efficacyRating: 3 }),
    );
    // only for the flowering stage
    protoStage = id(
      await protocol({
        ...crop,
        problemId: blight,
        productId: sprayB.id,
        efficacyRating: 4,
        stageIds: [flowering],
      }),
    );
    await protocol({ ...crop, problemId: blight, productId: sprayD.id, efficacyRating: 2 });
    await protocol({
      problemId: worms,
      speciesId: pig,
      productId: drench.id,
      efficacyRating: 4,
      dosePerKgBw: '0.1',
      dosePerKgBwUom: 'ML',
      durationDays: 1,
      withdrawalDaysMeat: 28,
    });
    await protocol({
      problemId: worms,
      speciesId: pig,
      productId: perHead.id,
      efficacyRating: 3,
      dosePerHead: '2',
      dosePerHeadUom: 'ML',
    });
  });
  afterAll(async () => {
    await t?.close();
  });

  const cropBody = (over: Body = {}): Body => ({
    locationId: loc['LOC-CAT'],
    subject: 'CROP',
    customerId,
    cropId: maize,
    stageId: vegetative,
    farmSize: '0.5',
    farmSizeUom: 'HA',
    ...over,
  });
  const animalBody = (over: Body = {}): Body => ({
    locationId: loc['LOC-CAT'],
    subject: 'ANIMAL',
    customerId,
    speciesId: pig,
    animalClassId: grower,
    animalCount: 20,
    avgWeightKg: '40',
    ...over,
  });
  const start = async (c: Client, body: Body) => {
    const r = await c.post('/advisory/consultations', body);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as { id: string; number: string; version: number } & Body;
  };
  const optionsOf = async (c: Client, consultationId: string) => {
    const r = await c.post(`/advisory/consultations/${consultationId}/options`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as {
      options: Option[];
      skipped: { productName: string; reason: string }[];
      mode: string;
    };
  };
  const confirmed = async (c: Client, problemId: string, body: Body = cropBody()) => {
    const con = await start(c, body);
    expect(
      (await c.post(`/advisory/consultations/${con.id}/confirm-problem`, { problemId })).status,
    ).toBe(200);
    return con;
  };

  describe('who can start and see one', () => {
    it('advisors, at their own place; Admin and Operations Manager anywhere; nobody else', async () => {
      const mine = await start(cathedral, cropBody());
      expect(mine.number).toMatch(new RegExp(`^CON-${today.slice(0, 4)}-\\d{6}$`));
      expect(mine).toMatchObject({
        status: 'DRAFT',
        mode: 'STORE',
        advisorName: 'Test STORE_ATTENDANT',
        cropName: 'Maize',
        customerName: 'Test Farmer',
      });
      await start(admin, cropBody({ locationId: loc['LOC-ODA'] }));
      await start(ops, cropBody({ locationId: loc['LOC-ODA'] }));

      expect(
        (await cathedral.post('/advisory/consultations', cropBody({ locationId: loc['LOC-ODA'] })))
          .status,
      ).toBe(403);
      for (const c of [nonAdvisor, supply]) {
        expect((await c.post('/advisory/consultations', cropBody())).status).toBe(403);
        expect((await c.get('/advisory/consultations')).status).toBe(403);
      }
      expect((await t.http().get('/api/v1/advisory/consultations')).status).toBe(401);

      // Oda cannot see or change the Cathedral's
      expect((await oda.get(`/advisory/consultations/${mine.id}`)).status).toBe(404);
      expect(
        (await oda.patch(`/advisory/consultations/${mine.id}`, { version: 1, varietyText: 'x' }))
          .status,
      ).toBe(404);
      expect((await oda.post(`/advisory/consultations/${mine.id}/options`)).status).toBe(404);
      const odaList = (await oda.get('/advisory/consultations')).body as {
        items: { locationId: string }[];
      };
      expect(odaList.items.every((i) => i.locationId === loc['LOC-ODA'])).toBe(true);
      const widened = (await oda.get(`/advisory/consultations?locationId=${loc['LOC-CAT']}`))
        .body as { total: number };
      expect(widened.total).toBe(0);
      expect(
        ((await admin.get('/advisory/consultations')).body as { total: number }).total,
      ).toBeGreaterThanOrEqual(3);
      expect((await cathedral.get(`/advisory/consultations/${mine.id}`)).status).toBe(200);
    });

    it('numbers run on without gaps, and every start is audited', async () => {
      const a = await start(cathedral, cropBody());
      const b = await start(cathedral, cropBody());
      expect(Number(b.number.slice(-6)) - Number(a.number.slice(-6))).toBe(1);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'CONSULTATION_CREATED', entityId: a.id },
        }),
      ).toBe(1);
    });
  });

  describe('starting and editing', () => {
    it('refuses details that do not hang together', async () => {
      const bad = async (body: Body, status = 400) => {
        const r = await admin.post('/advisory/consultations', body);
        expect(r.status, JSON.stringify(body) + JSON.stringify(r.body)).toBe(status);
      };
      await bad(cropBody({ cropId: undefined }));
      await bad(cropBody({ speciesId: pig }));
      await bad(cropBody({ animalCount: 3 }));
      await bad(animalBody({ speciesId: undefined }));
      await bad(animalBody({ cropId: maize }));
      await bad(animalBody({ farmSize: '1', farmSizeUom: 'HA' }));
      await bad(cropBody({ farmSizeUom: undefined })); // a size needs its unit
      await bad(cropBody({ farmSize: undefined })); // and a unit needs its size
      await bad(cropBody({ farmSize: '4', farmSizeUom: 'PLOT' })); // a plot needs its size
      await bad(cropBody({ farmSize: '0' }));
      await bad(cropBody({ stageId: 'missing' })); // the stage is not this crop's
      const other = id(
        await admin.post(`/advisory/crops/${cassava}/stages`, { name: 'Other stage' }),
      );
      await bad(cropBody({ stageId: other }));
      await bad(animalBody({ animalClassId: 'nope' }));
      await bad(cropBody({ cropId: 'nope' }), 404);
      await bad(cropBody({ customerId: 'nope' }), 404);
      await bad(cropBody({ locationId: loc['LOC-SUP-HOLD'] })); // advice is given at a store or a farm
      await bad(cropBody({ photoFileIds: ['missing'] }));
      await bad(cropBody({ spreadPct: 120 }));
    });

    it('edits against a version; a stale edit is refused; a closed consultation is frozen', async () => {
      const c = await start(cathedral, cropBody());
      const ok = await cathedral.patch(`/advisory/consultations/${c.id}`, {
        version: 1,
        farmSize: '2',
        farmSizeUom: 'ACRE',
        varietyText: 'Local',
        plannedHarvestDate: addDays(today, 60),
      });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(ok.body).toMatchObject({
        version: 2,
        farmSize: '2',
        farmSizeUom: 'ACRE',
        plannedHarvestDate: addDays(today, 60),
      });
      const stale = await cathedral.patch(`/advisory/consultations/${c.id}`, {
        version: 1,
        varietyText: 'Other',
      });
      expect(stale.status).toBe(409);
      expect((stale.body as { error: { code: string } }).error.code).toBe('VERSION_CONFLICT');
      expect(
        (await cathedral.patch(`/advisory/consultations/${c.id}`, { version: 2 })).status,
      ).toBe(400); // nothing changed
      expect(
        (
          await cathedral.patch(`/advisory/consultations/${c.id}`, {
            version: 2,
            subject: 'ANIMAL',
          })
        ).status,
      ).toBe(400); // subject is fixed
      expect(
        (
          await cathedral.patch(`/advisory/consultations/${c.id}`, {
            version: 2,
            farmSizeUom: null,
          })
        ).status,
      ).toBe(400);
      expect(
        (await cathedral.patch(`/advisory/consultations/${c.id}`, { version: 2, speciesId: pig }))
          .status,
      ).toBe(400);

      expect((await cathedral.post(`/advisory/consultations/${c.id}/close`, {})).status).toBe(400); // a reason is needed
      const closed = await cathedral.post(`/advisory/consultations/${c.id}/close`, {
        reason: 'Referred to a vet',
      });
      expect(closed.body).toMatchObject({
        status: 'CLOSED_NO_PRESCRIPTION',
        closeReason: 'Referred to a vet',
      });
      expect(
        (await cathedral.patch(`/advisory/consultations/${c.id}`, { version: 3, varietyText: 'x' }))
          .status,
      ).toBe(409);
      expect(
        (await cathedral.post(`/advisory/consultations/${c.id}/match-problems`, {})).status,
      ).toBe(409);
      expect(
        (await cathedral.post(`/advisory/consultations/${c.id}/cancel`, { reason: 'again' }))
          .status,
      ).toBe(409);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'CONSULTATION_CLOSED', entityId: c.id } }),
      ).toBe(1);

      const d = await start(cathedral, cropBody());
      expect(
        (
          await cathedral.post(`/advisory/consultations/${d.id}/cancel`, {
            reason: 'Customer left',
          })
        ).body,
      ).toMatchObject({ status: 'CANCELLED' });
    });

    it('changing the crop starts the matching again', async () => {
      const c = await confirmed(cathedral, armyworm, cropBody({ stageId: undefined }));
      await cathedral.post(`/advisory/consultations/${c.id}/match-problems`, {
        symptomIds: [holes],
      });
      const moved = await cathedral.patch(`/advisory/consultations/${c.id}`, {
        version: 3,
        cropId: cassava,
      });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect(moved.body).toMatchObject({
        confirmedProblemId: null,
        symptomIds: [],
        suggestedProblems: [],
        stageId: null,
        cropName: 'Cassava',
      });
    });
  });

  describe('matching problems', () => {
    it('ranks problems for the crop by weighted match, saves what was suggested, and only offers this crop’s problems', async () => {
      const c = await start(cathedral, cropBody());
      const r = await cathedral.post(`/advisory/consultations/${c.id}/match-problems`, {
        symptomIds: [holes, frass, wilting],
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const { matches } = r.body as {
        matches: { problemId: string; percent: number; matched: number; kind: string }[];
      };
      // armyworm: all three of 10 weight = 100%; blight: wilting only = 2/7 = 29%; mealybug is a cassava problem and is not offered
      expect(matches.map((m) => [m.problemId, m.percent])).toEqual([
        [armyworm, 100],
        [blight, 29],
      ]);
      const saved = (await cathedral.get(`/advisory/consultations/${c.id}`)).body as {
        symptomIds: string[];
        suggestedProblems: { percent: number; isDemo: boolean }[];
      };
      expect(saved.symptomIds.sort()).toEqual([holes, frass, wilting].sort());
      expect(saved.suggestedProblems.map((s) => s.percent)).toEqual([100, 29]);
      // Each suggestion says whether it is a demo entry, so the screen can badge it (rule 8).
      expect(saved.suggestedProblems.every((s) => typeof s.isDemo === 'boolean')).toBe(true);

      // M1 from the spec: weights 3,1,1 with two of them selected is 80%. Here: holes and frass of 4,5,1 = 9/10 = 90%
      const partial = (
        await cathedral.post(`/advisory/consultations/${c.id}/match-problems`, {
          symptomIds: [holes, frass],
        })
      ).body as { matches: { percent: number }[] };
      expect(partial.matches[0]!.percent).toBe(90);
      // with no body, the saved symptoms are used again
      expect(
        (
          (await cathedral.post(`/advisory/consultations/${c.id}/match-problems`, {})).body as {
            matches: unknown[];
          }
        ).matches,
      ).toHaveLength(1);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'CONSULTATION_MATCHED', entityId: c.id },
        }),
      ).toBe(3);
    });

    it('no symptoms means no suggestions (the advisor picks by hand); a symptom for the wrong kind or an unknown one is refused', async () => {
      const c = await start(cathedral, cropBody());
      expect(
        (
          (
            await cathedral.post(`/advisory/consultations/${c.id}/match-problems`, {
              symptomIds: [],
            })
          ).body as { matches: unknown[] }
        ).matches,
      ).toEqual([]);
      expect(
        (
          await cathedral.post(`/advisory/consultations/${c.id}/match-problems`, {
            symptomIds: [thin],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await cathedral.post(`/advisory/consultations/${c.id}/match-problems`, {
            symptomIds: ['missing'],
          })
        ).status,
      ).toBe(404);
      // a cassava consultation is offered the cassava problem
      const k = await start(cathedral, cropBody({ cropId: cassava, stageId: undefined }));
      const m = (
        await cathedral.post(`/advisory/consultations/${k.id}/match-problems`, {
          symptomIds: [holes],
        })
      ).body as { matches: { problemId: string }[] };
      expect(m.matches.map((x) => x.problemId)).toEqual([cassavaOnly]);
    });

    it('the advisor can confirm a problem that was not suggested, but not one for another crop, nor a switched-off one', async () => {
      const c = await start(cathedral, cropBody());
      expect(
        (
          await cathedral.post(`/advisory/consultations/${c.id}/confirm-problem`, {
            problemId: cassavaOnly,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await cathedral.post(`/advisory/consultations/${c.id}/confirm-problem`, {
            problemId: worms,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await cathedral.post(`/advisory/consultations/${c.id}/confirm-problem`, {
            problemId: 'nope',
          })
        ).status,
      ).toBe(400);
      const ok = await cathedral.post(`/advisory/consultations/${c.id}/confirm-problem`, {
        problemId: blight,
      });
      expect(ok.body).toMatchObject({ confirmedProblemId: blight, confirmedProblemName: 'Blight' });
      await admin.patch(`/advisory/problems/${blight}`, { isActive: false });
      expect(
        (
          await cathedral.post(`/advisory/consultations/${c.id}/confirm-problem`, {
            problemId: blight,
          })
        ).status,
      ).toBe(400);
      await admin.patch(`/advisory/problems/${blight}`, { isActive: true });
    });
  });

  describe('options for a crop', () => {
    it('needs a confirmed problem and a farm size', async () => {
      const c = await start(cathedral, cropBody());
      expect((await cathedral.post(`/advisory/consultations/${c.id}/options`)).status).toBe(409);
      const noSize = await start(
        cathedral,
        cropBody({ farmSize: undefined, farmSizeUom: undefined }),
      );
      await cathedral.post(`/advisory/consultations/${noSize.id}/confirm-problem`, {
        problemId: armyworm,
      });
      expect((await cathedral.post(`/advisory/consultations/${noSize.id}/options`)).status).toBe(
        400,
      );
    });

    it('works out the dose (D-C1: 10 knapsacks, 900 ml, 4 bottles), the stock here and elsewhere, substitutes and the price, and ranks them (§11.4)', async () => {
      const c = await confirmed(cathedral, armyworm);
      const { options, mode } = await optionsOf(cathedral, c.id);
      expect(mode).toBe('STORE');
      expect(options.map((o) => o.productName)).toEqual([
        'Spray A',
        'Spray D',
        'Restricted spray',
        'Spray B',
        'Spray C',
      ]);
      expect(options.map((o) => o.rank)).toEqual([1, 2, 3, 4, 5]);

      const a = options[0]!;
      expect(a).toMatchObject({
        protocolId: protoA,
        dose: {
          knapsacksPerApplication: 10,
          qtyPerApplicationBase: '300.000',
          totalQtyBase: '900.000',
          packsToBuy: 4,
        },
        packPrice: '3600.00',
        treatmentPrice: '14400.00',
        stock: { status: 'FULL', onHand: '5000' },
      });
      expect(a.stock.otherLocations).toEqual([
        { locationId: loc['LOC-ODA'], name: expect.any(String), qtyOnHand: '800' },
      ]);
      expect(a.substitutes.map((s) => s.name)).toEqual(['Spray E']); // the same ingredient, in stock here, and not already an option
      expect(a.warnings.map((w) => w.code)).toEqual([]);

      const byName = (n: string) => options.find((o) => o.productName === n)!;
      expect(byName('Spray B').stock.status).toBe('PARTIAL');
      expect(byName('Spray C')).toMatchObject({
        stock: { status: 'NONE' },
        packPrice: null,
        treatmentPrice: null,
      });
      expect(byName('Spray C').warnings.map((w) => w.code)).toEqual(['OUT_OF_STOCK']);
      expect(byName('Restricted spray').warnings).toEqual([
        { code: 'RESTRICTED_PRODUCT', severity: 'CRITICAL', message: expect.any(String) },
      ]);
      expect(byName('Spray B').substitutes).toEqual([]); // its only ingredient is its own, and nothing else has it
    });

    it('stage: a protocol for named stages is offered only for those, and counts as stage-specific', async () => {
      const veg = await confirmed(cathedral, blight, cropBody({ stageId: vegetative }));
      expect((await optionsOf(cathedral, veg.id)).options.map((o) => o.productName)).toEqual([
        'Spray D',
      ]);
      const flower = await confirmed(cathedral, blight, cropBody({ stageId: flowering }));
      const o = (await optionsOf(cathedral, flower.id)).options;
      expect(o.map((x) => [x.productName, x.stageSpecific])).toEqual([
        ['Spray D', false],
        ['Spray B', true],
      ]); // D has stock for all of it; B only part
      expect(o.find((x) => x.protocolId === protoStage)?.stageSpecific).toBe(true);
      const unknown = await confirmed(cathedral, blight, cropBody({ stageId: undefined }));
      expect((await optionsOf(cathedral, unknown.id)).options).toHaveLength(2); // no stage chosen: nothing is ruled out
    });

    it('warns when spraying now would end after the planned harvest, and when stock is about to expire', async () => {
      const batch = await t.prisma.batch.create({
        data: {
          productId: sprayD.id,
          batchNo: 'NEAR-1',
          expiryDate: new Date(`${addDays(today, 10)}T00:00:00Z`),
          receivedAt: new Date(),
        },
      });
      await t.prisma.batchBalance.create({
        data: { batchId: batch.id, locationId: loc['LOC-CAT']!, qty: '2000' },
      });
      const c = await confirmed(
        cathedral,
        armyworm,
        cropBody({ plannedHarvestDate: addDays(today, 5) }),
      );
      const { options } = await optionsOf(cathedral, c.id);
      const a = options.find((o) => o.productName === 'Spray A')!;
      expect(a.warnings.map((w) => `${w.code}:${w.severity}`)).toEqual(['PHI_CONFLICT:WARNING']); // 14 days before harvest, harvest in 5
      expect(options.find((o) => o.productName === 'Spray D')!.warnings.map((w) => w.code)).toEqual(
        ['NEAR_EXPIRY'],
      );
    });

    it('a protocol past its review date is offered with an information warning, a switched-off one or a retired product is not', async () => {
      await t.prisma.protocol.update({
        where: { id: protoC },
        data: {
          reviewedAt: new Date('2025-01-01T00:00:00Z'),
          nextReviewDue: new Date('2026-01-01T00:00:00Z'),
        },
      });
      const c = await confirmed(cathedral, armyworm);
      expect(
        (await optionsOf(cathedral, c.id)).options
          .find((o) => o.productName === 'Spray C')!
          .warnings.map((w) => w.code),
      ).toContain('PROTOCOL_REVIEW_OVERDUE');
      await admin.patch(`/advisory/protocols/${protoR}`, { version: 1, isActive: false });
      await t.prisma.product.update({ where: { id: sprayC.id }, data: { isActive: false } });
      const names = (await optionsOf(cathedral, c.id)).options.map((o) => o.productName);
      expect(names).not.toContain('Restricted spray');
      expect(names).not.toContain('Spray C');
      await admin.patch(`/advisory/protocols/${protoR}`, { version: 2, isActive: true });
      await t.prisma.product.update({ where: { id: sprayC.id }, data: { isActive: true } });
    });

    it('stock is read at the consultation’s own place', async () => {
      const c = await confirmed(oda, armyworm, cropBody({ locationId: loc['LOC-ODA'] }));
      const { options } = await optionsOf(oda, c.id);
      expect(options.find((o) => o.productName === 'Spray A')!.stock).toMatchObject({
        status: 'PARTIAL',
        onHand: '800',
      }); // 800 ml here, 900 needed
    });
  });

  describe('options for animals', () => {
    it('D-A1: 20 pigs of 40 kg at 0.1 ml per kg for a day = 80 ml, 2 bottles, earliest sale 28 days on', async () => {
      const c = await confirmed(cathedral, worms, animalBody());
      const { options } = await optionsOf(cathedral, c.id);
      const o = options.find((x) => x.productName === 'Pig drench')!;
      expect(o.dose).toMatchObject({
        perDayBase: '80.000',
        totalQtyBase: '80.000',
        packsToBuy: 2,
        earliestSaleDates: { meat: addDays(today, 28), milk: null, eggs: null },
      });
      expect(o.warnings.map((w) => w.code)).toEqual(['WITHDRAWAL_PERIOD']);
      expect(options.find((x) => x.productName === 'Pig tonic')!.dose).toMatchObject({
        perDayBase: '40.000',
        packsToBuy: 1,
      }); // 20 head at 2 ml per head
    });
    it('without a weight, a dose per kilogram is skipped with the reason, and the dose per head is still offered', async () => {
      const c = await confirmed(cathedral, worms, animalBody({ avgWeightKg: undefined }));
      const r = await optionsOf(cathedral, c.id);
      expect(r.options.map((o) => o.productName)).toEqual(['Pig tonic']);
      expect(r.skipped).toEqual([
        {
          protocolId: expect.any(String),
          productName: 'Pig drench',
          reason: expect.stringMatching(/average weight/i),
        },
      ]);
    });
    it('needs the number of animals', async () => {
      const c = await confirmed(cathedral, worms, animalBody({ animalCount: undefined }));
      expect((await cathedral.post(`/advisory/consultations/${c.id}/options`)).status).toBe(400);
    });
  });

  describe('farm mode and who sees prices', () => {
    it('a farm manager consults at their farm, with no customer, and sees no selling prices; a store attendant does', async () => {
      expect(
        (await farm.post('/advisory/consultations', cropBody({ locationId: loc['LOC-AKR'] })))
          .status,
      ).toBe(400); // no customer on a farm
      const f = await start(farm, cropBody({ locationId: loc['LOC-AKR'], customerId: undefined }));
      expect(f).toMatchObject({ mode: 'FARM', customerId: null });
      await farm.post(`/advisory/consultations/${f.id}/confirm-problem`, { problemId: armyworm });
      const { options, mode } = await optionsOf(farm, f.id);
      expect(mode).toBe('FARM');
      expect(options.length).toBeGreaterThan(0);
      for (const o of options) {
        expect(o).not.toHaveProperty('packPrice');
        expect(o).not.toHaveProperty('treatmentPrice');
        expect(o.stock.status).toBe('NONE'); // nothing is held at the farm: stock is read there
      }
      const c = await confirmed(cathedral, armyworm);
      const priced = (await optionsOf(cathedral, c.id)).options[0]!;
      expect(priced.packPrice).toBe('3600.00');
      const opsView = await confirmed(ops, armyworm);
      expect((await optionsOf(ops, opsView.id)).options[0]!.treatmentPrice).toBe('14400.00');
    });

    it('the dose calculator is also at /advisory/calc/dose', async () => {
      const r = await cathedral.post('/advisory/calc/dose', {
        protocolId: protoA,
        crop: { size: '0.5', uom: 'HA', rounds: 3 },
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({ knapsacksPerApplication: 10, packsToBuy: 4 });
    });
  });
});
