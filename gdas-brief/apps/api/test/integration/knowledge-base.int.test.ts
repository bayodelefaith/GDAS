import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate, nextReviewDue, GDAS_ACTIVE_INGREDIENTS } from '@gdas/shared';
import { startTestApp, type TestApp } from '../helpers/harness';
import { mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
type Body = Record<string, unknown>;

/** Phase 4, slice 2: the knowledge base API (docs/modules/advisory.md §2). Content is made up here; production starts empty. */
describe('advisory knowledge base API', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let adminId: string;
  let advisor: Client; // store attendant who is an advisor
  let farmAdvisor: Client;
  let nonAdvisor: Client;
  let supply: Client;
  let sprayProduct: { id: string };
  let drenchProduct: { id: string };
  let cropId: string;
  let otherCropId: string;
  let stageId: string;
  let otherStageId: string;
  let speciesId: string;
  let classId: string;
  let cropProblemId: string;
  let animalProblemId: string;
  const today = businessDate();

  beforeAll(async () => {
    t = await startTestApp();
    // CLAUDE.md rule 8: the production (base) seed puts no advisory content in the database. The one exception is the
    // names of the active ingredients in GDAS's own products (from their inventory list): names only, no doses.
    for (const n of await Promise.all([
      t.prisma.crop.count(),
      t.prisma.animalSpecies.count(),
      t.prisma.problem.count(),
      t.prisma.symptom.count(),
      t.prisma.protocol.count(),
    ]))
      expect(n).toBe(0);
    expect(await t.prisma.activeIngredient.count()).toBe(GDAS_ACTIVE_INGREDIENTS.length);
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    advisor = await t.as(
      await t.createUser({
        role: Role.STORE_ATTENDANT,
        locationCodes: ['LOC-CAT'],
        isAdvisor: true,
      }),
    );
    farmAdvisor = await t.as(
      await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'], isAdvisor: true }),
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

    sprayProduct = await mkProduct(t, { name: 'Test spray 250ml', baseUom: 'ML' });
    await t.prisma.productPack.create({
      data: {
        productId: sprayProduct.id,
        name: 'bottle',
        uom: 'BOTTLE',
        unitsPerPack: '250',
        isDefaultSale: true,
      },
    });
    drenchProduct = await mkProduct(t, { name: 'Test drench 50ml', baseUom: 'ML' });
    await t.prisma.productPack.create({
      data: {
        productId: drenchProduct.id,
        name: 'bottle',
        uom: 'BOTTLE',
        unitsPerPack: '50',
        isDefaultSale: true,
      },
    });

    cropId = ((await admin.post('/advisory/crops', { name: 'Test maize' })).body as { id: string })
      .id;
    otherCropId = (
      (await admin.post('/advisory/crops', { name: 'Test cassava' })).body as { id: string }
    ).id;
    stageId = (
      (await admin.post(`/advisory/crops/${cropId}/stages`, { name: 'Vegetative' })).body as {
        id: string;
      }
    ).id;
    otherStageId = (
      (await admin.post(`/advisory/crops/${otherCropId}/stages`, { name: 'Tuber filling' }))
        .body as { id: string }
    ).id;
    speciesId = (
      (await admin.post('/advisory/species', { name: 'Test pig' })).body as { id: string }
    ).id;
    classId = (
      (
        await admin.post(`/advisory/species/${speciesId}/classes`, {
          name: 'Grower',
          minWeightKg: '20',
          maxWeightKg: '60',
        })
      ).body as { id: string }
    ).id;
    cropProblemId = (
      (
        await admin.post('/advisory/problems', {
          name: 'Test armyworm',
          kind: 'PEST',
          subject: 'CROP',
          hosts: [{ cropId }],
        })
      ).body as { id: string }
    ).id;
    animalProblemId = (
      (
        await admin.post('/advisory/problems', {
          name: 'Test worms',
          kind: 'PARASITE',
          subject: 'ANIMAL',
          hosts: [{ speciesId }],
        })
      ).body as { id: string }
    ).id;
  });
  afterAll(async () => {
    await t?.close();
  });

  const cropProtocol = (over: Body = {}): Body => ({
    problemId: cropProblemId,
    cropId,
    productId: sprayProduct.id,
    efficacyRating: 4,
    dosePerKnapsack: '30',
    dosePerKnapsackUom: 'ML',
    knapsackLitres: '15',
    sprayVolumeLitresPerHa: '300',
    roundsRecommended: 3,
    intervalDays: 7,
    phiDays: 14,
    sourceRef: 'Made-up label for tests',
    ...over,
  });
  const animalProtocol = (over: Body = {}): Body => ({
    problemId: animalProblemId,
    speciesId,
    productId: drenchProduct.id,
    efficacyRating: 3,
    dosePerKgBw: '0.1',
    dosePerKgBwUom: 'ML',
    durationDays: 1,
    withdrawalDaysMeat: 28,
    sourceRef: 'Made-up leaflet for tests',
    ...over,
  });
  const create = async (body: Body, c: Client = admin) => {
    const r = await c.post('/advisory/protocols', body);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as { id: string; version: number } & Body;
  };

  describe('who can read and who can change', () => {
    it('Admin and Operations Manager change it; advisors read; everyone else is refused', async () => {
      expect((await ops.post('/advisory/crops', { name: 'Test beans' })).status).toBe(201);
      for (const c of [admin, ops, advisor, farmAdvisor]) {
        for (const path of [
          'crops',
          'species',
          'symptoms',
          'problems',
          'ingredients',
          'do-not-mix',
          'protocols',
        ])
          expect((await c.get(`/advisory/${path}`)).status, path).toBe(200);
      }
      for (const c of [advisor, farmAdvisor]) {
        expect((await c.post('/advisory/crops', { name: 'Sneaky' })).status).toBe(403);
        expect((await c.post('/advisory/protocols', cropProtocol())).status).toBe(403);
        expect((await c.get('/advisory/review-queue')).status).toBe(403);
        expect((await c.get('/advisory/flags')).status).toBe(403);
      }
      for (const c of [nonAdvisor, supply]) {
        expect((await c.get('/advisory/protocols')).status).toBe(403);
        expect(
          (await c.post('/advisory/flags', { problemId: cropProblemId, message: 'x' })).status,
        ).toBe(403);
      }
      expect((await t.http().get('/api/v1/advisory/protocols')).status).toBe(401);
    });
  });

  describe('crops, animals and the lists around them', () => {
    it('refuses a duplicate crop name and a duplicate stage', async () => {
      expect((await admin.post('/advisory/crops', { name: 'Test maize' })).status).toBe(409);
      expect(
        (await admin.post(`/advisory/crops/${cropId}/stages`, { name: 'Vegetative' })).status,
      ).toBe(409);
    });
    it('keeps animal class ranges in order, including after an edit', async () => {
      expect(
        (
          await admin.post(`/advisory/species/${speciesId}/classes`, {
            name: 'Bad',
            minWeightKg: '50',
            maxWeightKg: '10',
          })
        ).status,
      ).toBe(400);
      expect(
        (await admin.patch(`/advisory/animal-classes/${classId}`, { minWeightKg: '70' })).status,
      ).toBe(400);
      expect(
        (await admin.patch(`/advisory/animal-classes/${classId}`, { maxWeightKg: '80' })).status,
      ).toBe(200);
    });
    it('stores an ingredient with its mechanism of action and keeps a do-not-mix pair once, in either order', async () => {
      const a = (
        await admin.post('/advisory/ingredients', {
          name: 'Test ingredient A',
          moaScheme: 'IRAC',
          moaGroup: '3A',
        })
      ).body as { id: string; moaGroup: string };
      const b = (await admin.post('/advisory/ingredients', { name: 'Test ingredient B' })).body as {
        id: string;
        moaScheme: string;
      };
      expect(a.moaGroup).toBe('3A');
      expect(b.moaScheme).toBe('OTHER');
      expect(
        (await admin.post('/advisory/ingredients', { name: 'Test ingredient A' })).status,
      ).toBe(409);
      const pair = await admin.post('/advisory/do-not-mix', {
        ingredientAId: b.id,
        ingredientBId: a.id,
        note: 'precipitates',
      });
      expect(pair.status, JSON.stringify(pair.body)).toBe(201);
      expect(
        (await admin.post('/advisory/do-not-mix', { ingredientAId: a.id, ingredientBId: b.id }))
          .status,
      ).toBe(409);
      expect(
        (await admin.post('/advisory/do-not-mix', { ingredientAId: a.id, ingredientBId: a.id }))
          .status,
      ).toBe(400);
      const list = (await advisor.get('/advisory/do-not-mix')).body as { items: Body[] };
      expect(list.items.filter((i) => i.note === 'precipitates')).toHaveLength(1);
      expect(
        (await admin.delete(`/advisory/do-not-mix/${(pair.body as { id: string }).id}`)).status,
      ).toBe(200);
    });
  });

  describe('problems and symptoms', () => {
    it('needs at least one host, and only the right kind of host', async () => {
      const base = { name: 'Test blight', kind: 'DISEASE', subject: 'CROP' };
      expect((await admin.post('/advisory/problems', { ...base, hosts: [] })).status).toBe(400);
      expect(
        (await admin.post('/advisory/problems', { ...base, hosts: [{ speciesId }] })).status,
      ).toBe(400);
      expect(
        (await admin.post('/advisory/problems', { ...base, hosts: [{ cropId, speciesId }] }))
          .status,
      ).toBe(400);
      expect(
        (await admin.post('/advisory/problems', { ...base, hosts: [{ cropId: 'nope' }] })).status,
      ).toBe(404);
      expect(
        (
          await admin.post('/advisory/problems', {
            name: 'Test armyworm',
            kind: 'PEST',
            subject: 'CROP',
            hosts: [{ cropId }],
          })
        ).status,
      ).toBe(409);
    });
    it('weights symptoms 1 to 5, replaces the list, and keeps crop and animal symptoms apart', async () => {
      const s1 = (
        await admin.post('/advisory/symptoms', { description: 'Holes in leaves', subject: 'CROP' })
      ).body as { id: string };
      const s2 = (
        await admin.post('/advisory/symptoms', { description: 'Frass in whorl', subject: 'CROP' })
      ).body as { id: string };
      const sa = (
        await admin.post('/advisory/symptoms', { description: 'Pale gums', subject: 'ANIMAL' })
      ).body as { id: string };
      const put = (weights: Body[]) =>
        admin.put(`/advisory/problems/${cropProblemId}/symptoms`, { symptoms: weights });
      expect((await put([{ symptomId: s1.id, weight: 6 }])).status).toBe(400);
      expect(
        (
          await put([
            { symptomId: s1.id, weight: 2 },
            { symptomId: s1.id, weight: 3 },
          ])
        ).status,
      ).toBe(400);
      expect((await put([{ symptomId: sa.id, weight: 3 }])).status).toBe(400);
      const ok = await put([
        { symptomId: s1.id, weight: 2 },
        { symptomId: s2.id, weight: 5 },
      ]);
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect((ok.body as { symptoms: { weight: number }[] }).symptoms.map((s) => s.weight)).toEqual(
        [5, 2],
      );
      const replaced = await put([{ symptomId: s2.id, weight: 4 }]);
      expect((replaced.body as { symptoms: unknown[] }).symptoms).toHaveLength(1);
      const found = await advisor.get(`/advisory/problems?cropId=${cropId}`);
      expect((found.body as { items: { id: string }[] }).items.map((p) => p.id)).toContain(
        cropProblemId,
      );
    });
  });

  describe('protocols', () => {
    it('creates a protocol at version 1, reviewed today, due for review in twelve months, and audits it', async () => {
      const p = await create(cropProtocol());
      expect(p).toMatchObject({
        version: 1,
        subject: 'CROP',
        reviewedAt: today,
        nextReviewDue: nextReviewDue(today, 12),
        reviewOverdue: false,
        problemName: 'Test armyworm',
        hostName: 'Test maize',
        productName: 'Test spray 250ml',
      });
      const audit = await t.prisma.auditLog.findFirst({
        where: { action: 'PROTOCOL_CREATED', entityId: p.id },
      });
      expect(audit?.actorId).toBe(adminId);
    });

    it('refuses what does not hang together', async () => {
      const bad = async (over: Body, status = 400) => {
        const r = await admin.post(
          '/advisory/protocols',
          cropProtocol({ productId: sprayProduct.id, ...over }),
        );
        expect(r.status, JSON.stringify(over) + JSON.stringify(r.body)).toBe(status);
        return r.body as { error?: { message?: string } };
      };
      await bad({ dosePerKnapsack: undefined, dosePerKnapsackUom: undefined }); // a crop protocol needs a crop dose
      await bad({ dosePerKnapsackUom: undefined }); // a dose needs its unit
      await bad({ dosePerKgBw: '0.1', dosePerKgBwUom: 'ML' }); // an animal dose on a crop protocol
      await bad({ cropId: undefined, speciesId }); // an animal host for a crop dose
      await bad({ cropId: undefined }); // no host at all
      await bad({ sourceRef: undefined }); // every dose is traceable
      await bad({ efficacyRating: 6 });
      await bad({ dosePerKnapsack: '0' });
      await bad({ cropId: otherCropId }); // the problem is not listed for that crop
      await bad({ stageIds: [otherStageId] }); // a stage of another crop
      await bad({ dosePerKnapsackUom: 'KG' }); // kilograms cannot be turned into a liquid product's millilitres
      await bad({ problemId: animalProblemId }); // an animal problem for a crop
      const notInput = await mkProduct(t, { name: 'Test produce', type: 'PRODUCE', baseUom: 'KG' });
      await bad({ productId: notInput.id, dosePerKnapsackUom: 'KG' });
      await bad({ productId: 'missing' }, 404);
    });

    it('refuses a second protocol for the same problem, crop, product and stages, but allows another stage', async () => {
      await create(cropProtocol({ stageIds: [stageId] }));
      const again = await admin.post('/advisory/protocols', cropProtocol({ stageIds: [stageId] }));
      expect(again.status).toBe(409);
      expect(
        (again.body as { error: { details?: { existingProtocolId?: string } } }).error.details
          ?.existingProtocolId,
      ).toBeTruthy();
    });

    it('creates an animal protocol, with classes of its own species only', async () => {
      const otherSpecies = (await admin.post('/advisory/species', { name: 'Test goat' })).body as {
        id: string;
      };
      const goatClass = (
        await admin.post(`/advisory/species/${otherSpecies.id}/classes`, { name: 'Kid' })
      ).body as { id: string };
      expect(
        (
          await admin.post(
            '/advisory/protocols',
            animalProtocol({ animalClassIds: [goatClass.id] }),
          )
        ).status,
      ).toBe(400);
      expect(
        (await admin.post('/advisory/protocols', animalProtocol({ stageIds: [stageId] }))).status,
      ).toBe(400);
      const p = await create(animalProtocol({ animalClassIds: [classId] }));
      expect(p).toMatchObject({ subject: 'ANIMAL', hostName: 'Test pig' });
    });

    it('edits against a version, keeps what it was as a revision, and refuses a stale edit', async () => {
      const fresh = (
        await admin.post('/advisory/problems', {
          name: 'Test stem borer',
          kind: 'PEST',
          subject: 'CROP',
          hosts: [{ cropId }],
        })
      ).body as { id: string };
      const q = await create(cropProtocol({ problemId: fresh.id }));

      const edited = await admin.patch(`/advisory/protocols/${q.id}`, {
        version: 1,
        dosePerKnapsack: '40',
        changeNote: 'label updated',
      });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(edited.body).toMatchObject({ version: 2, dosePerKnapsack: '40' });

      const stale = await admin.patch(`/advisory/protocols/${q.id}`, {
        version: 1,
        dosePerKnapsack: '50',
      });
      expect(stale.status).toBe(409);
      expect((stale.body as { error: { code: string } }).error.code).toBe('VERSION_CONFLICT');

      const revs = (await admin.get(`/advisory/protocols/${q.id}/revisions`)).body as {
        items: {
          version: number;
          snapshot: { dosePerKnapsack: string };
          changeNote: string | null;
        }[];
      };
      expect(revs.items).toHaveLength(1);
      expect(revs.items[0]).toMatchObject({ version: 1, changeNote: 'label updated' });
      expect(Number(revs.items[0]!.snapshot.dosePerKnapsack)).toBe(30);

      expect((await admin.patch(`/advisory/protocols/${q.id}`, { version: 2 })).status).toBe(400); // nothing changed
      expect(
        (await admin.patch(`/advisory/protocols/${q.id}`, { version: 2, dosePerKnapsack: null }))
          .status,
      ).toBe(400); // would leave no crop dose
      expect(
        (await advisor.patch(`/advisory/protocols/${q.id}`, { version: 2, dosePerKnapsack: '45' }))
          .status,
      ).toBe(403);
      expect((await advisor.get(`/advisory/protocols/${q.id}/revisions`)).status).toBe(403);
      const logged = await t.prisma.auditLog.findFirst({
        where: { action: 'PROTOCOL_UPDATED', entityId: q.id },
      });
      expect(logged?.reason).toBe('label updated');
    });

    it('switches a protocol off and on again, and says so in the audit log', async () => {
      const fresh = (
        await admin.post('/advisory/problems', {
          name: 'Test aphid',
          kind: 'PEST',
          subject: 'CROP',
          hosts: [{ cropId }],
        })
      ).body as { id: string };
      const q = await create(cropProtocol({ problemId: fresh.id }));
      const off = await admin.patch(`/advisory/protocols/${q.id}`, { version: 1, isActive: false });
      expect(off.body).toMatchObject({ isActive: false, version: 2 });
      expect((await admin.get(`/advisory/protocols?problemId=${fresh.id}`)).body).toMatchObject({
        total: 0,
      });
      expect(
        (await admin.get(`/advisory/protocols?problemId=${fresh.id}&active=all`)).body,
      ).toMatchObject({ total: 1 });
      const on = await admin.patch(`/advisory/protocols/${q.id}`, { version: 2, isActive: true });
      expect(on.body).toMatchObject({ isActive: true, version: 3 });
      for (const action of ['PROTOCOL_DEACTIVATED', 'PROTOCOL_REACTIVATED'])
        expect(await t.prisma.auditLog.count({ where: { action, entityId: q.id } })).toBe(1);
    });

    it('a review moves the next review date without changing the version, and the queue lists overdue protocols', async () => {
      const fresh = (
        await admin.post('/advisory/problems', {
          name: 'Test mite',
          kind: 'PEST',
          subject: 'CROP',
          hosts: [{ cropId }],
        })
      ).body as { id: string };
      const q = await create(cropProtocol({ problemId: fresh.id }));
      await t.prisma.protocol.update({
        where: { id: q.id },
        data: {
          reviewedAt: new Date('2025-01-01T00:00:00Z'),
          nextReviewDue: new Date('2026-01-01T00:00:00Z'),
        },
      });

      const queue = (await ops.get('/advisory/review-queue')).body as {
        overdueProtocols: { id: string; reviewOverdue: boolean }[];
        counts: { overdueProtocols: number };
      };
      expect(queue.overdueProtocols.find((p) => p.id === q.id)?.reviewOverdue).toBe(true);
      expect(
        (await admin.get(`/advisory/protocols?reviewOverdue=true&problemId=${fresh.id}`)).body,
      ).toMatchObject({ total: 1 });

      const reviewed = await admin.post(`/advisory/protocols/${q.id}/review`, {
        note: 'checked the label',
      });
      expect(reviewed.body).toMatchObject({
        version: 1,
        reviewedAt: today,
        nextReviewDue: nextReviewDue(today, 12),
        reviewOverdue: false,
      });
      const after = (await admin.get('/advisory/review-queue')).body as {
        overdueProtocols: { id: string }[];
      };
      expect(after.overdueProtocols.map((p) => p.id)).not.toContain(q.id);
      expect(await t.prisma.protocolRevision.count({ where: { protocolId: q.id } })).toBe(0);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'PROTOCOL_REVIEWED', entityId: q.id } }),
      ).toBe(1);
    });

    it('will not drop a host or a stage that a protocol relies on', async () => {
      const fresh = (
        await admin.post('/advisory/problems', {
          name: 'Test cutworm',
          kind: 'PEST',
          subject: 'CROP',
          hosts: [{ cropId }, { cropId: otherCropId }],
        })
      ).body as { id: string };
      await create(cropProtocol({ problemId: fresh.id, stageIds: [stageId] }));
      expect(
        (await admin.patch(`/advisory/problems/${fresh.id}`, { hosts: [{ cropId: otherCropId }] }))
          .status,
      ).toBe(409);
      expect(
        (await admin.patch(`/advisory/problems/${fresh.id}`, { hosts: [{ cropId }] })).status,
      ).toBe(200);
      expect((await admin.delete(`/advisory/crop-stages/${stageId}`)).status).toBe(409);
      expect((await admin.delete(`/advisory/crop-stages/${otherStageId}`)).status).toBe(200);
      expect((await admin.delete(`/advisory/animal-classes/${classId}`)).status).toBe(409);
    });
  });

  describe('dose preview', () => {
    it('crop: 0.5 ha, 30 ml per 15 L knapsack, 300 L/ha, 3 rounds, 250 ml bottles = 10 knapsacks, 900 ml, 4 bottles (docs/05 D-C1)', async () => {
      const p = await t.prisma.protocol.findFirstOrThrow({
        where: { cropId, productId: sprayProduct.id },
      });
      const r = await advisor.post('/advisory/protocols/dose-preview', {
        protocolId: p.id,
        crop: { size: '0.5', uom: 'HA', rounds: 3 },
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({
        kind: 'CROP',
        knapsacksPerApplication: 10,
        qtyPerApplicationBase: '300.000',
        totalQtyBase: '900.000',
        packsToBuy: 4,
        baseUom: 'ML',
        packName: 'bottle',
      });
    });
    it('crop, not saved yet: 2 acres, with the knapsack and spray volume taken from the settings', async () => {
      const r = await admin.post('/advisory/protocols/dose-preview', {
        protocol: cropProtocol({
          knapsackLitres: undefined,
          sprayVolumeLitresPerHa: undefined,
          roundsRecommended: undefined,
        }),
        crop: { size: '2', uom: 'ACRE' },
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({
        areaHa: '0.8093712',
        assumed: { knapsackLitres: '15', sprayVolumeLPerHa: '300', rounds: 1 },
      });
    });
    it('animals: 20 pigs of 40 kg at 0.1 ml per kg for a day = 80 ml, 2 bottles, earliest sale 28 days after the last dose (docs/05 D-A1)', async () => {
      const p = await t.prisma.protocol.findFirstOrThrow({
        where: { speciesId, productId: drenchProduct.id },
      });
      const r = await admin.post('/advisory/protocols/dose-preview', {
        protocolId: p.id,
        animal: { count: 20, avgWeightKg: '40', lastDoseDate: '2026-12-01' },
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({
        kind: 'ANIMAL',
        perDayBase: '80.000',
        totalQtyBase: '80.000',
        packsToBuy: 2,
        earliestSaleDates: { meat: '2026-12-29', milk: null, eggs: null },
      });
      // body weight is needed for a dose per kilogram
      expect(
        (
          await admin.post('/advisory/protocols/dose-preview', {
            protocolId: p.id,
            animal: { count: 20 },
          })
        ).status,
      ).toBe(400);
    });
    it('needs a saved protocol or the fields, and a farm size or animals, but not both', async () => {
      const p = await t.prisma.protocol.findFirstOrThrow({ where: { cropId } });
      const crop = { size: '1', uom: 'HA' };
      expect((await admin.post('/advisory/protocols/dose-preview', { crop })).status).toBe(400);
      expect(
        (
          await admin.post('/advisory/protocols/dose-preview', {
            protocolId: p.id,
            protocol: cropProtocol(),
            crop,
          })
        ).status,
      ).toBe(400);
      expect(
        (await admin.post('/advisory/protocols/dose-preview', { protocolId: p.id })).status,
      ).toBe(400);
      expect(
        (
          await admin.post('/advisory/protocols/dose-preview', {
            protocolId: p.id,
            crop,
            animal: { count: 1 },
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await admin.post('/advisory/protocols/dose-preview', {
            protocolId: p.id,
            crop: { size: '1', uom: 'PLOT' },
          })
        ).status,
      ).toBe(400); // a plot needs its size
    });
  });

  describe('flags', () => {
    it('an advisor raises one; an editor lists, answers and closes it, once', async () => {
      const p = await t.prisma.protocol.findFirstOrThrow({ where: { cropId } });
      const raised = await advisor.post('/advisory/flags', {
        protocolId: p.id,
        message: 'Dose looks high for young plants',
      });
      expect(raised.status, JSON.stringify(raised.body)).toBe(201);
      const flag = raised.body as { id: string; problemId: string; status: string };
      expect(flag).toMatchObject({ status: 'OPEN', problemId: p.problemId });
      expect((await advisor.post('/advisory/flags', { message: 'no subject' })).status).toBe(400);
      expect(
        (await advisor.post('/advisory/flags', { protocolId: 'missing', message: 'x' })).status,
      ).toBe(404);

      const queue = (await admin.get('/advisory/review-queue')).body as {
        openFlags: { id: string; raisedByName: string }[];
        counts: { openFlags: number };
      };
      expect(queue.openFlags.map((f) => f.id)).toContain(flag.id);

      expect(
        (
          await advisor.post(`/advisory/flags/${flag.id}/resolve`, {
            status: 'RESOLVED',
            note: 'ok',
          })
        ).status,
      ).toBe(403);
      expect(
        (await admin.post(`/advisory/flags/${flag.id}/resolve`, { status: 'RESOLVED' })).status,
      ).toBe(400); // a note is required
      const done = await admin.post(`/advisory/flags/${flag.id}/resolve`, {
        status: 'DISMISSED',
        note: 'Matches the label',
      });
      expect(done.body).toMatchObject({
        status: 'DISMISSED',
        resolutionNote: 'Matches the label',
        resolvedById: adminId,
      });
      expect(
        (
          await admin.post(`/advisory/flags/${flag.id}/resolve`, {
            status: 'RESOLVED',
            note: 'again',
          })
        ).status,
      ).toBe(409);
      expect((await admin.get('/advisory/flags?status=OPEN')).body).not.toMatchObject({
        items: [{ id: flag.id }],
      });
      for (const action of ['PROTOCOL_FLAG_RAISED', 'PROTOCOL_FLAG_DISMISSED'])
        expect(await t.prisma.auditLog.count({ where: { action, entityId: flag.id } })).toBe(1);
    });
  });

  describe('audit', () => {
    it('every change to the knowledge base leaves an audit row', async () => {
      for (const action of [
        'CROP_CREATED',
        'CROP_STAGE_CREATED',
        'SPECIES_CREATED',
        'ANIMAL_CLASS_CREATED',
        'PROBLEM_CREATED',
        'SYMPTOM_CREATED',
        'PROBLEM_SYMPTOMS_SET',
        'INGREDIENT_CREATED',
        'DO_NOT_MIX_CREATED',
        'DO_NOT_MIX_DELETED',
        'CROP_STAGE_DELETED',
      ])
        expect(await t.prisma.auditLog.count({ where: { action } }), action).toBeGreaterThan(0);
    });
  });
});
