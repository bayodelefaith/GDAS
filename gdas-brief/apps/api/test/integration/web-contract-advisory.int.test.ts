import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
type Body = Record<string, unknown>;

/** `'string?'` means string or null. */
type Kind =
  'string' | 'string?' | 'number' | 'number?' | 'boolean' | 'array' | 'object' | 'object?';
function shape(value: unknown, spec: Record<string, Kind>, where: string) {
  expect(value, `${where} is an object`).toBeTypeOf('object');
  const o = value as Record<string, unknown>;
  for (const [k, kind] of Object.entries(spec)) {
    const v = o[k];
    const at = `${where}.${k}`;
    switch (kind) {
      case 'string?':
        expect(
          v === null || typeof v === 'string',
          `${at} is a string or null (got ${typeof v})`,
        ).toBe(true);
        break;
      case 'number?':
        expect(v === null || typeof v === 'number', `${at} is a number or null`).toBe(true);
        break;
      case 'object?':
        expect(
          v === null || (typeof v === 'object' && !Array.isArray(v)),
          `${at} is an object or null`,
        ).toBe(true);
        break;
      case 'array':
        expect(Array.isArray(v), `${at} is an array`).toBe(true);
        break;
      default:
        expect(typeof v, `${at} is a ${kind}`).toBe(kind);
    }
  }
}
const absent = (o: object, keys: string[], where: string) => {
  for (const k of keys) expect(o, `${where} must not carry ${k}`).not.toHaveProperty(k);
};

/**
 * The Phase 4 screens read these fields. The component tests fake the API, so they cannot notice if the real API names a
 * field differently, or sends a price to someone who must not have it. This replays the advisory journey against the real API
 * as the people who do it, and checks every field the screens depend on.
 */
describe('advisory screens ↔ API contract', () => {
  let t: TestApp;
  let admin: Client;
  let attendant: Client;
  let farm: Client;
  let loc: Record<string, string>;
  const tag = randomBytes(2).toString('hex');
  const id = (r: { body: unknown }) => (r.body as { id: string }).id;
  let cropId = '',
    stageId = '',
    problemId = '',
    protocolId = '',
    productId = '',
    consultationId = '',
    rxId = '',
    followUpId = '',
    symptomId = '';

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    admin = await t.as(a);
    attendant = await t.as(
      await t.createUser({
        role: Role.STORE_ATTENDANT,
        locationCodes: ['LOC-CAT'],
        isAdvisor: true,
      }),
    );
    farm = await t.as(
      await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'], isAdvisor: true }),
    );
    loc = Object.fromEntries((await t.prisma.location.findMany()).map((l) => [l.code, l.id]));
    expect(
      (await attendant.post('/shifts/open', { locationId: loc['LOC-CAT'], openingFloat: '5000' }))
        .status,
    ).toBe(201);

    cropId = id(
      await admin.post('/advisory/crops', { name: `Maize ${tag}`, botanicalName: 'Zea mays' }),
    );
    stageId = id(await admin.post(`/advisory/crops/${cropId}/stages`, { name: 'Vegetative' }));
    problemId = id(
      await admin.post('/advisory/problems', {
        name: `Armyworm ${tag}`,
        kind: 'PEST',
        subject: 'CROP',
        hosts: [{ cropId }],
      }),
    );
    symptomId = id(
      await admin.post('/advisory/symptoms', { description: `Holes ${tag}`, subject: 'CROP' }),
    );
    await admin.put(`/advisory/problems/${problemId}/symptoms`, {
      symptoms: [{ symptomId, weight: 4 }],
    });
    const p = await mkProduct(t, { name: `Spray ${tag}`, baseUom: 'ML', kind: 'AGROCHEMICAL' });
    productId = p.id;
    const pack = await t.prisma.productPack.create({
      data: { productId, name: '250 ml', uom: 'BOTTLE', unitsPerPack: '250', isDefaultSale: true },
    });
    await t.prisma.productPrice.create({
      data: {
        productId,
        packId: pack.id,
        sellingPrice: '3600.00',
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        setById: 'seed',
      },
    });
    await t.prisma.$transaction((tx) =>
      t.app.get(InventoryService).post(tx, {
        type: 'OPENING',
        productId,
        locationId: loc['LOC-CAT']!,
        qty: '5000',
        unitCost: '5',
        refType: 'OpeningStock',
        refId: 'test',
        createdById: a.id,
      }),
    );
    protocolId = id(
      await admin.post('/advisory/protocols', {
        problemId,
        cropId,
        productId,
        efficacyRating: 4,
        isFirstLine: true,
        dosePerKnapsack: '30',
        dosePerKnapsackUom: 'ML',
        knapsackLitres: '15',
        sprayVolumeLitresPerHa: '300',
        roundsRecommended: 3,
        intervalDays: 7,
        phiDays: 14,
        method: 'Spray in the evening',
        ppe: 'gloves',
        sourceRef: 'Made-up label',
      }),
    );
  });
  afterAll(async () => {
    await t?.close();
  });

  it('the knowledge base lists', async () => {
    const crops = (await attendant.get('/advisory/crops')).body as { items: Body[]; total: number };
    shape(crops, { items: 'array', total: 'number', page: 'number' }, 'crops');
    shape(
      crops.items.find((c) => c.id === cropId),
      {
        id: 'string',
        name: 'string',
        botanicalName: 'string?',
        isActive: 'boolean',
        stages: 'array',
      },
      'crop',
    );
    shape(
      (crops.items.find((c) => c.id === cropId)!.stages as Body[])[0],
      { id: 'string', name: 'string', sortOrder: 'number' },
      'stage',
    );

    const species = id(await admin.post('/advisory/species', { name: `Pig ${tag}` }));
    await admin.post(`/advisory/species/${species}/classes`, {
      name: 'Grower',
      minWeightKg: '15',
      maxWeightKg: '60',
    });
    const sp = ((await attendant.get('/advisory/species')).body as { items: Body[] }).items.find(
      (s) => s.id === species,
    )!;
    shape(sp, { id: 'string', name: 'string', isActive: 'boolean', classes: 'array' }, 'species');
    shape(
      (sp.classes as Body[])[0],
      {
        id: 'string',
        name: 'string',
        minWeightKg: 'string?',
        maxWeightKg: 'string?',
        minAgeDays: 'number?',
        maxAgeDays: 'number?',
      },
      'class',
    );

    const symptoms = (await attendant.get('/advisory/symptoms')).body as { items: Body[] };
    shape(
      symptoms.items[0],
      { id: 'string', description: 'string', subject: 'string', isActive: 'boolean' },
      'symptom',
    );

    const problems = (await attendant.get('/advisory/problems')).body as { items: Body[] };
    const pb = problems.items.find((x) => x.id === problemId)!;
    shape(
      pb,
      {
        id: 'string',
        name: 'string',
        kind: 'string',
        subject: 'string',
        description: 'string?',
        isActive: 'boolean',
        isDemo: 'boolean',
        hosts: 'array',
        symptoms: 'array',
        protocolCount: 'number',
      },
      'problem',
    );
    shape(
      (pb.hosts as Body[])[0],
      { id: 'string', cropId: 'string?', speciesId: 'string?', name: 'string' },
      'host',
    );
    shape(
      (pb.symptoms as Body[])[0],
      { symptomId: 'string', description: 'string', weight: 'number' },
      'problem symptom',
    );

    const ing = id(
      await admin.post('/advisory/ingredients', {
        name: `Ing ${tag}`,
        moaScheme: 'IRAC',
        moaGroup: '3A',
      }),
    );
    const ings = (await attendant.get('/advisory/ingredients')).body as { items: Body[] };
    shape(
      ings.items.find((i) => i.id === ing),
      {
        id: 'string',
        name: 'string',
        moaScheme: 'string',
        moaGroup: 'string?',
        notes: 'string?',
        productCount: 'number',
      },
      'ingredient',
    );
    const other = id(
      await admin.post('/advisory/ingredients', { name: `Other ${tag}`, moaScheme: 'FRAC' }),
    );
    await admin.post('/advisory/do-not-mix', {
      ingredientAId: ing,
      ingredientBId: other,
      note: 'x',
    });
    shape(
      ((await attendant.get('/advisory/do-not-mix')).body as { items: Body[] }).items[0],
      { id: 'string', ingredientAName: 'string', ingredientBName: 'string', note: 'string?' },
      'pair',
    );
  });

  it('a protocol, as an advisor reads it and as an editor works with it', async () => {
    const spec: Record<string, Kind> = {
      id: 'string',
      problemId: 'string',
      problemName: 'string',
      subject: 'string',
      cropId: 'string?',
      speciesId: 'string?',
      hostName: 'string',
      stageIds: 'array',
      animalClassIds: 'array',
      productId: 'string',
      productName: 'string',
      productSku: 'string',
      productBaseUom: 'string',
      productIsRestricted: 'boolean',
      efficacyRating: 'number',
      isFirstLine: 'boolean',
      dosePerKnapsack: 'string?',
      dosePerKnapsackUom: 'string?',
      knapsackLitres: 'string?',
      sprayVolumeLitresPerHa: 'string?',
      dosePerHa: 'string?',
      dosePerHaUom: 'string?',
      dosePerKgBw: 'string?',
      dosePerKgBwUom: 'string?',
      dosePerHead: 'string?',
      dosePerHeadUom: 'string?',
      route: 'string?',
      durationDays: 'number?',
      intervalDays: 'number?',
      roundsRecommended: 'number?',
      maxApplicationsPerSeason: 'number?',
      phiDays: 'number?',
      reiHours: 'number?',
      withdrawalDaysMeat: 'number?',
      withdrawalDaysMilk: 'number?',
      withdrawalDaysEggs: 'number?',
      method: 'string?',
      ppe: 'string?',
      warnings: 'string?',
      notes: 'string?',
      sourceRef: 'string?',
      isActive: 'boolean',
      isDemo: 'boolean',
      reviewedAt: 'string?',
      nextReviewDue: 'string?',
      reviewOverdue: 'boolean',
      version: 'number',
    };
    const list = (await attendant.get('/advisory/protocols')).body as { items: Body[] };
    shape(
      list.items.find((p) => p.id === protocolId),
      spec,
      'protocol (list)',
    );
    const one = (await attendant.get(`/advisory/protocols/${protocolId}`)).body as Body;
    shape(one, { ...spec, openFlags: 'number', outcomes: 'object' }, 'protocol');
    shape(
      one.outcomes,
      {
        prescribed: 'number',
        resolved: 'number',
        improved: 'number',
        noChange: 'number',
        worse: 'number',
        skipped: 'number',
        recorded: 'number',
        percentGood: 'number?',
      },
      'outcomes',
    );
    expect(one.dosePerKnapsack).toBe('30'); // the screens turn strings into what a person would type
    // only editors read the history
    expect((await attendant.get(`/advisory/protocols/${protocolId}/revisions`)).status).toBe(403);
    await admin.patch(`/advisory/protocols/${protocolId}`, {
      version: 1,
      dosePerKnapsack: '31',
      changeNote: 'x',
    });
    await admin.patch(`/advisory/protocols/${protocolId}`, { version: 2, dosePerKnapsack: '30' });
    shape(
      ((await admin.get(`/advisory/protocols/${protocolId}/revisions`)).body as { items: Body[] })
        .items[0],
      {
        id: 'string',
        version: 'number',
        changedAt: 'string',
        changedById: 'string',
        changeNote: 'string?',
      },
      'revision',
    );

    const preview = (
      await attendant.post('/advisory/protocols/dose-preview', {
        protocolId,
        crop: { size: '0.5', uom: 'HA' },
      })
    ).body as Body;
    shape(
      preview,
      {
        kind: 'string',
        assumed: 'object',
        knapsacksPerApplication: 'number?',
        qtyPerApplicationBase: 'string',
        totalQtyBase: 'string',
        packsToBuy: 'number',
        baseUom: 'string',
        packName: 'string?',
        unitsPerPack: 'string',
      },
      'dose preview',
    );

    const flag = await attendant.post('/advisory/flags', {
      protocolId,
      message: 'Dose looks high',
    });
    expect(flag.status).toBe(201);
    await t.prisma.protocol.update({
      where: { id: protocolId },
      data: {
        reviewedAt: new Date('2025-01-01T00:00:00Z'),
        nextReviewDue: new Date('2026-01-01T00:00:00Z'),
      },
    });
    const queue = (await admin.get('/advisory/review-queue')).body as {
      overdueProtocols: Body[];
      openFlags: Body[];
      counts: Body;
    };
    shape(
      queue,
      { overdueProtocols: 'array', openFlags: 'array', counts: 'object' },
      'review queue',
    );
    shape(
      queue.openFlags[0],
      {
        id: 'string',
        message: 'string',
        status: 'string',
        protocolId: 'string?',
        problemName: 'string?',
        productName: 'string?',
        raisedByName: 'string?',
        createdAt: 'string',
      },
      'flag',
    );
    shape(queue.counts, { overdueProtocols: 'number', openFlags: 'number' }, 'counts');
    await admin.post(`/advisory/protocols/${protocolId}/review`, {});
  });

  it('the consultation journey: details, symptoms, problem, options, prescription', async () => {
    const created = await attendant.post('/advisory/consultations', {
      locationId: loc['LOC-CAT'],
      subject: 'CROP',
      cropId,
      stageId,
      farmSize: '0.5',
      farmSizeUom: 'HA',
      customerId: (
        await t.prisma.customer.create({
          data: { name: 'Ada Farmer', phone: '+2348039990001', email: 'ada@example.com' },
        })
      ).id,
    });
    expect(created.status).toBe(201);
    consultationId = id(created);
    const c = (await attendant.get(`/advisory/consultations/${consultationId}`)).body as Body;
    shape(
      c,
      {
        id: 'string',
        number: 'string',
        status: 'string',
        subject: 'string',
        mode: 'string',
        locationId: 'string',
        locationName: 'string',
        advisorName: 'string?',
        customerId: 'string?',
        customerName: 'string?',
        customerPhone: 'string?',
        cropId: 'string?',
        cropName: 'string?',
        stageId: 'string?',
        stageName: 'string?',
        varietyText: 'string?',
        farmSize: 'string?',
        farmSizeUom: 'string?',
        plotSizeM2: 'string?',
        speciesId: 'string?',
        speciesName: 'string?',
        animalClassId: 'string?',
        animalClassName: 'string?',
        animalCount: 'number?',
        avgWeightKg: 'string?',
        ageText: 'string?',
        symptomIds: 'array',
        extraSymptomsText: 'string?',
        severity: 'string?',
        spreadPct: 'number?',
        previousTreatmentsText: 'string?',
        plannedHarvestDate: 'string?',
        suggestedProblems: 'array',
        confirmedProblemId: 'string?',
        confirmedProblemName: 'string?',
        closeReason: 'string?',
        notes: 'string?',
        version: 'number',
        createdAt: 'string',
        repeatProblem: 'object?',
      },
      'consultation',
    );
    expect(c.farmSize).toBe('0.5');

    const match = (
      await attendant.post(`/advisory/consultations/${consultationId}/match-problems`, {
        symptomIds: [symptomId],
      })
    ).body as { matches: Body[]; version: number };
    shape(
      match.matches[0],
      {
        problemId: 'string',
        name: 'string',
        percent: 'number',
        matched: 'number',
        kind: 'string',
        description: 'string?',
      },
      'match',
    );
    expect(match.matches[0]!.percent).toBe(100);
    const confirmed = (
      await attendant.post(`/advisory/consultations/${consultationId}/confirm-problem`, {
        problemId,
      })
    ).body as Body;
    expect(confirmed.confirmedProblemName).toContain('Armyworm');

    const options = (await attendant.post(`/advisory/consultations/${consultationId}/options`))
      .body as { options: Body[]; skipped: unknown[] };
    shape(options, { options: 'array', skipped: 'array' }, 'options');
    const o = options.options[0]!;
    shape(
      o,
      {
        protocolId: 'string',
        productName: 'string',
        productSku: 'string',
        packName: 'string?',
        isDemo: 'boolean',
        efficacyRating: 'number',
        isFirstLine: 'boolean',
        stageSpecific: 'boolean',
        dose: 'object',
        stock: 'object',
        substitutes: 'array',
        packPrice: 'string?',
        treatmentPrice: 'string?',
        warnings: 'array',
        safety: 'object',
        rank: 'number',
      },
      'option',
    );
    shape(
      o.dose,
      {
        kind: 'string',
        assumed: 'object',
        knapsacksPerApplication: 'number?',
        qtyPerApplicationBase: 'string',
        totalQtyBase: 'string',
        packsToBuy: 'number',
        baseUom: 'string',
      },
      'option dose',
    );
    shape(
      o.stock,
      { status: 'string', onHand: 'string', baseUom: 'string', otherLocations: 'array' },
      'option stock',
    );
    expect((o.stock as { status: string }).status).toBe('FULL');

    const lines = [{ protocolId }];
    const preview = (
      await attendant.post(`/advisory/consultations/${consultationId}/prescription-preview`, {
        lines,
      })
    ).body as { lines: Body[]; followUpDate: string; requiresAdminConfirmation: boolean };
    shape(
      preview,
      { followUpDate: 'string', requiresAdminConfirmation: 'boolean', lines: 'array' },
      'preview',
    );
    shape(
      preview.lines[0],
      {
        protocolId: 'string',
        productName: 'string',
        packName: 'string?',
        rounds: 'number',
        packsToBuy: 'number',
        dose: 'object',
        warnings: 'array',
        doseText: 'array',
      },
      'preview line',
    );

    const rx = await attendant.post(`/advisory/consultations/${consultationId}/prescription`, {
      lines,
      acknowledgements: [],
    });
    expect(rx.status, JSON.stringify(rx.body)).toBe(201);
    rxId = id(rx);
    expect((await attendant.post(`/advisory/prescriptions/${rxId}/issue`)).status).toBe(200);
  });

  it('the prescription, its follow-up and what was bought', async () => {
    const rx = (await attendant.get(`/advisory/prescriptions/${rxId}`)).body as Body;
    shape(
      rx,
      {
        id: 'string',
        number: 'string?',
        status: 'string',
        consultationId: 'string',
        consultationNumber: 'string',
        locationName: 'string',
        customerName: 'string?',
        customerEmail: 'string?',
        problemName: 'string?',
        hostName: 'string?',
        advisorName: 'string?',
        requiresAdminConfirmation: 'boolean',
        confirmedAt: 'string?',
        issuedAt: 'string?',
        followUpDate: 'string?',
        followUp: 'object?',
        safetyStatement: 'string',
        animalSafetyStatement: 'string?',
        notes: 'string?',
        emailedAt: 'string?',
        cancelReason: 'string?',
        lines: 'array',
        sales: 'array',
        purchase: 'object',
        createdAt: 'string',
      },
      'prescription',
    );
    shape(
      rx.followUp,
      { id: 'string', status: 'string', outcome: 'string', dueDate: 'string' },
      'prescription follow-up',
    );
    shape(
      rx.purchase,
      { status: 'string', packsPrescribed: 'number', packsPurchased: 'number' },
      'purchase',
    );
    shape(
      (rx.lines as Body[])[0],
      {
        id: 'string',
        protocolId: 'string',
        productId: 'string',
        productName: 'string',
        packName: 'string?',
        rounds: 'number',
        packsToBuy: 'number',
        instructions: 'string',
        warnings: 'array',
        doseText: 'array',
        isDemo: 'boolean',
        packsPurchased: 'string',
        packsRemaining: 'string',
      },
      'prescription line',
    );
    expect(((rx.lines as Body[])[0]!.doseText as string[])[0]).toBe(
      'Mix 30 ml in each 15 litre knapsack.',
    );
    // a prescription carries no prices
    absent(rx, ['sellingPrice', 'packPrice', 'treatmentPrice', 'unitCost'], 'prescription');
    absent(
      (rx.lines as Body[])[0]!,
      ['sellingPrice', 'packPrice', 'treatmentPrice'],
      'prescription line',
    );

    const rxList = (await attendant.get('/advisory/prescriptions')).body as {
      items: Body[];
      total: number;
    };
    shape(rxList, { items: 'array', total: 'number' }, 'prescriptions');
    const doc = (await attendant.get(`/advisory/prescriptions/${rxId}/pdf`)).body as Body;
    shape(
      doc,
      { id: 'string', kind: 'string', status: 'string', url: 'string?', error: 'string?' },
      'document',
    );
    expect(
      (await attendant.post(`/advisory/prescriptions/${rxId}/email`, { email: 'ada@example.com' }))
        .body,
    ).toMatchObject({ queued: true, to: 'ada@example.com' });
    expect((await attendant.post(`/advisory/prescriptions/${rxId}/to-cart`)).status).toBe(200);

    const fus = (await attendant.get('/advisory/follow-ups?status=DUE')).body as { items: Body[] };
    const fu = fus.items[0]!;
    followUpId = fu.id as string;
    shape(
      fu,
      {
        id: 'string',
        status: 'string',
        outcome: 'string',
        dueDate: 'string',
        overdue: 'boolean',
        daysOverdue: 'number',
        notes: 'string?',
        prescriptionId: 'string',
        prescriptionNumber: 'string?',
        customerName: 'string?',
        customerPhone: 'string?',
        problemName: 'string?',
        hostName: 'string?',
        products: 'array',
      },
      'follow-up',
    );
    const done = (
      await attendant.post(`/advisory/follow-ups/${followUpId}/record`, { outcome: 'IMPROVED' })
    ).body as Body;
    expect(done).toMatchObject({ status: 'DONE', outcome: 'IMPROVED' });
  });

  it('a farm manager gets options with no selling prices, and the dashboard and reports carry what the screens read', async () => {
    const f = await farm.post('/advisory/consultations', {
      locationId: loc['LOC-AKR'],
      subject: 'CROP',
      cropId,
      farmSize: '1',
      farmSizeUom: 'HA',
    });
    await farm.post(`/advisory/consultations/${id(f)}/confirm-problem`, { problemId });
    const options = (await farm.post(`/advisory/consultations/${id(f)}/options`)).body as {
      options: Body[];
      mode: string;
    };
    expect(options.mode).toBe('FARM');
    absent(options.options[0]!, ['packPrice', 'treatmentPrice'], 'farm option');

    const dash = (await admin.get('/dashboards/me')).body as { sections: { advisory: Body } };
    shape(
      dash.sections.advisory,
      {
        consultations: 'number',
        prescriptions: 'number',
        followUpsDueThisWeek: 'number',
        followUpsOverdue: 'number',
        protocolsOverdueReview: 'number',
        openFlags: 'number',
        topProblems: 'array',
      },
      'manager card',
    );
    shape(
      (dash.sections.advisory.topProblems as Body[])[0],
      { problem: 'string', host: 'string', consultations: 'number', trend: 'string' },
      'top problem',
    );
    const mine = (await attendant.get('/dashboards/me')).body as { sections: { advisory: Body } };
    shape(
      mine.sections.advisory,
      {
        followUpsDueThisWeek: 'number',
        followUpsOverdue: 'number',
        consultations: 'number',
        ledToSale: 'number',
        recentPrescriptions: 'array',
      },
      'advisor card',
    );
    shape(
      (mine.sections.advisory.recentPrescriptions as Body[])[0],
      { id: 'string', number: 'string?', issuedOn: 'string', customerName: 'string?' },
      'recent prescription',
    );

    const cat = (await admin.get('/reports')).body as {
      items: { key: string; filters: string[] }[];
    };
    for (const k of [
      'advisory.problems',
      'advisory.products',
      'advisory.conversion',
      'advisory.outcomes',
      'advisory.review',
    ]) {
      expect(
        cat.items.map((i) => i.key),
        k,
      ).toContain(k);
      const r = (await admin.get(`/reports/${k}`)).body as Body;
      shape(r, { key: 'string', title: 'string', columns: 'array', rows: 'array' }, k);
    }
  });
});
