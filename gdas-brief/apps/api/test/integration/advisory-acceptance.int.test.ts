import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { startTestApp, type TestApp } from '../helpers/harness';
import { mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
const id = (r: { body: unknown }) => (r.body as { id: string }).id;

/**
 * Phase 4 acceptance (docs/09): the four worked examples of docs/05 §11, run through the real API exactly as written there.
 * M1 symptom matching, D-C1 and D-C2 crop doses, D-A1 animal dose. The rest of the Phase 4 list has its own suites; the
 * mapping is in docs/PROGRESS.md.
 */
describe('Phase 4 acceptance: the worked examples', () => {
  let t: TestApp;
  let admin: Client;
  let attendant: Client;
  let loc: Record<string, string>;

  beforeAll(async () => {
    t = await startTestApp();
    admin = await t.as(await t.createUser({ role: Role.ADMIN }));
    attendant = await t.as(
      await t.createUser({
        role: Role.STORE_ATTENDANT,
        locationCodes: ['LOC-CAT'],
        isAdvisor: true,
      }),
    );
    loc = Object.fromEntries((await t.prisma.location.findMany()).map((l) => [l.code, l.id]));
  });
  afterAll(async () => {
    await t?.close();
  });

  async function product(name: string, baseUom: string, packUnits: string) {
    const p = await mkProduct(t, { name, baseUom, kind: 'AGROCHEMICAL' });
    await t.prisma.productPack.create({
      data: {
        productId: p.id,
        name: 'pack',
        uom: 'BOTTLE',
        unitsPerPack: packUnits,
        isDefaultSale: true,
      },
    });
    return p;
  }

  it('M1: a problem with symptoms a (3), b (1) and c (1); a and c ticked, is an 80% match', async () => {
    const crop = id(await admin.post('/advisory/crops', { name: 'M1 maize' }));
    const problem = id(
      await admin.post('/advisory/problems', {
        name: 'M1 problem',
        kind: 'PEST',
        subject: 'CROP',
        hosts: [{ cropId: crop }],
      }),
    );
    const sym = async (d: string) =>
      id(await admin.post('/advisory/symptoms', { description: d, subject: 'CROP' }));
    const [a, b, c] = [await sym('M1 a'), await sym('M1 b'), await sym('M1 c')];
    await admin.put(`/advisory/problems/${problem}/symptoms`, {
      symptoms: [
        { symptomId: a, weight: 3 },
        { symptomId: b, weight: 1 },
        { symptomId: c, weight: 1 },
      ],
    });
    const con = id(
      await attendant.post('/advisory/consultations', {
        locationId: loc['LOC-CAT'],
        subject: 'CROP',
        cropId: crop,
      }),
    );
    const r = await attendant.post(`/advisory/consultations/${con}/match-problems`, {
      symptomIds: [a, c],
    });
    expect((r.body as { matches: { percent: number; score: string }[] }).matches[0]).toMatchObject({
      percent: 80,
      score: '0.8000',
    });
  });

  it('D-C1: 0.5 ha, 30 ml per 15 L knapsack, 300 L/ha, 3 rounds, 250 ml bottle: 10 knapsacks, 300 ml each time, 900 ml, 4 bottles', async () => {
    const crop = id(await admin.post('/advisory/crops', { name: 'DC1 maize' }));
    const problem = id(
      await admin.post('/advisory/problems', {
        name: 'DC1 problem',
        kind: 'PEST',
        subject: 'CROP',
        hosts: [{ cropId: crop }],
      }),
    );
    const p = await product('DC1 spray', 'ML', '250');
    const proto = id(
      await admin.post('/advisory/protocols', {
        problemId: problem,
        cropId: crop,
        productId: p.id,
        efficacyRating: 4,
        dosePerKnapsack: '30',
        dosePerKnapsackUom: 'ML',
        knapsackLitres: '15',
        sprayVolumeLitresPerHa: '300',
        roundsRecommended: 3,
        sourceRef: 'Worked example D-C1',
      }),
    );
    const r = await attendant.post('/advisory/calc/dose', {
      protocolId: proto,
      crop: { size: '0.5', uom: 'HA' },
    });
    expect(r.body).toMatchObject({
      waterLitresPerApplication: '150',
      knapsacksPerApplication: 10,
      qtyPerApplicationBase: '300.000',
      totalQtyBase: '900.000',
      packsToBuy: 4,
    });
  });

  it('D-C2: 2 acres (0.8093712 ha), 1 L per hectare, 2 rounds, 1 L pack: 1.619 L in all, 2 packs', async () => {
    const crop = id(await admin.post('/advisory/crops', { name: 'DC2 cassava' }));
    const problem = id(
      await admin.post('/advisory/problems', {
        name: 'DC2 problem',
        kind: 'WEED',
        subject: 'CROP',
        hosts: [{ cropId: crop }],
      }),
    );
    const p = await product('DC2 herbicide', 'L', '1');
    const proto = id(
      await admin.post('/advisory/protocols', {
        problemId: problem,
        cropId: crop,
        productId: p.id,
        efficacyRating: 3,
        dosePerHa: '1',
        dosePerHaUom: 'L',
        roundsRecommended: 2,
        sourceRef: 'Worked example D-C2',
      }),
    );
    const r = await attendant.post('/advisory/calc/dose', {
      protocolId: proto,
      crop: { size: '2', uom: 'ACRE' },
    });
    expect(r.body).toMatchObject({
      areaHa: '0.8093712',
      qtyPerApplicationBase: '0.809',
      totalQtyBase: '1.619',
      packsToBuy: 2,
    });
  });

  it('D-A1: 20 pigs of 40 kg, 0.1 ml per kg, one day, 50 ml bottle: 80 ml, 2 bottles; last dose 1 Dec and 28 days withdrawal is 29 Dec', async () => {
    const species = id(await admin.post('/advisory/species', { name: 'DA1 pig' }));
    const problem = id(
      await admin.post('/advisory/problems', {
        name: 'DA1 worms',
        kind: 'PARASITE',
        subject: 'ANIMAL',
        hosts: [{ speciesId: species }],
      }),
    );
    const p = await product('DA1 drench', 'ML', '50');
    const proto = id(
      await admin.post('/advisory/protocols', {
        problemId: problem,
        speciesId: species,
        productId: p.id,
        efficacyRating: 4,
        dosePerKgBw: '0.1',
        dosePerKgBwUom: 'ML',
        durationDays: 1,
        withdrawalDaysMeat: 28,
        sourceRef: 'Worked example D-A1',
      }),
    );
    const r = await attendant.post('/advisory/calc/dose', {
      protocolId: proto,
      animal: { count: 20, avgWeightKg: '40', lastDoseDate: '2026-12-01' },
    });
    expect(r.body).toMatchObject({
      perDayBase: '80.000',
      totalQtyBase: '80.000',
      packsToBuy: 2,
      earliestSaleDates: { meat: '2026-12-29' },
    });
  });
});
