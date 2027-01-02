import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { MemoryFileStorage } from '../../src/files/file-storage';
import { startTestApp, type TestApp } from '../helpers/harness';
import { mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;

/** Phase 4, slice 3: the eight knowledge base import templates (docs/08). All content here is made up for the tests. */
describe('knowledge base imports', () => {
  let t: TestApp;
  const storage = new MemoryFileStorage();
  let admin: Client;
  let ops: Client;
  let attendant: Client;
  let sku: string;
  let adminId: string;
  const today = businessDate();

  beforeAll(async () => {
    t = await startTestApp({ fileStorage: storage });
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    attendant = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    const p = await mkProduct(t, { name: 'Import test spray', baseUom: 'ML' });
    sku = p.sku;
  });
  afterAll(async () => {
    await t?.close();
  });

  const csv = (headers: string[], rows: string[][]) =>
    Buffer.from(
      [headers, ...rows]
        .map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(','))
        .join('\n'),
    );
  async function upload(c: Client, bytes: Buffer) {
    const presign = await c.post('/files/presign', {
      purpose: 'import-file',
      mimeType: 'text/csv',
      sizeBytes: bytes.length,
      originalName: 'data.csv',
    });
    expect(presign.status).toBe(200);
    await storage.put(presign.body.key, bytes, 'text/csv');
    const confirm = await c.post('/files/confirm', { key: presign.body.key });
    return confirm.body.id as string;
  }
  const validate = async (type: string, headers: string[], rows: string[][], c: Client = admin) =>
    c.post('/imports', { type, fileId: await upload(c, csv(headers, rows)) });
  const commit = async (type: string, headers: string[], rows: string[][]) => {
    const job = await validate(type, headers, rows);
    expect(job.body.status, JSON.stringify(job.body.errors)).toBe('VALID');
    const done = await admin.post(`/imports/${job.body.id}/commit`);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    return done.body as { summary: { create: number; update: number; skip: number } };
  };

  const CROPS = ['name', 'botanicalName', 'stages'];
  const SPECIES = ['name', 'classes'];
  const INGR = ['name', 'moaScheme', 'moaGroup'];
  const PROBLEMS = ['name', 'kind', 'subject', 'hosts', 'description'];
  const SYMPTOMS = ['description', 'subject', 'problems'];
  const PROTO = [
    'problem',
    'subject',
    'host',
    'stages',
    'animalClasses',
    'sku',
    'efficacyRating',
    'isFirstLine',
    'dosePerKnapsack',
    'dosePerKnapsackUom',
    'dosePerKgBw',
    'dosePerKgBwUom',
    'phiDays',
    'sourceRef',
    'reviewedAt',
  ];
  const cropRow = (over: Partial<Record<string, string>> = {}) => {
    const base: Record<string, string> = {
      problem: 'Import armyworm',
      subject: 'CROP',
      host: 'Import maize',
      stages: 'Vegetative',
      animalClasses: '',
      sku,
      efficacyRating: '4',
      isFirstLine: 'yes',
      dosePerKnapsack: '30',
      dosePerKnapsackUom: 'ML',
      dosePerKgBw: '',
      dosePerKgBwUom: '',
      phiDays: '14',
      sourceRef: 'Made-up label',
      reviewedAt: today,
      ...over,
    };
    return PROTO.map((h) => base[h] ?? '');
  };

  it('only Admin and Operations Manager may run them; the templates download', async () => {
    const types = [
      'kb-crops',
      'kb-species',
      'kb-active-ingredients',
      'kb-product-ingredients',
      'kb-problems',
      'kb-symptoms',
      'kb-protocols',
      'kb-do-not-mix',
    ];
    const list = (await ops.get('/imports/types')).body.items.map((x: { key: string }) => x.key);
    expect(list).toEqual(expect.arrayContaining(types));
    for (const k of types) {
      expect((await admin.get(`/imports/templates/${k}.xlsx`)).status, k).toBe(200);
      expect((await attendant.get(`/imports/templates/${k}.xlsx`)).status, k).toBe(403);
    }
    expect((await validate('kb-crops', CROPS, [['X', '', '']], attendant)).status).toBe(403);
  });

  it('crops and species: creates, keeps what is there, adds new stages and classes, never removes', async () => {
    const first = await commit('kb-crops', CROPS, [
      ['Import maize', 'Zea mays', 'Seedling | Vegetative | Tasselling'],
    ]);
    expect(first.summary).toMatchObject({ create: 1, update: 0 });
    const crop = await t.prisma.crop.findFirstOrThrow({
      where: { name: 'Import maize' },
      include: { stages: { orderBy: { sortOrder: 'asc' } } },
    });
    expect(crop.stages.map((s) => s.name)).toEqual(['Seedling', 'Vegetative', 'Tasselling']);
    expect(crop.isDemo).toBe(false);

    expect(
      (
        await commit('kb-crops', CROPS, [
          ['Import maize', 'Zea mays', 'Seedling | Vegetative | Tasselling'],
        ])
      ).summary,
    ).toMatchObject({ create: 0, update: 0, skip: 1 });
    const more = await commit('kb-crops', CROPS, [
      ['Import maize', '', 'Vegetative | Grain filling'],
    ]);
    expect(more.summary).toMatchObject({ update: 1 });
    expect(await t.prisma.cropStage.count({ where: { cropId: crop.id } })).toBe(4);

    await commit('kb-species', SPECIES, [
      ['Import pig', 'Piglet:1-15 | Grower:15-60 | Sow:150- | Boar'],
    ]);
    const sp = await t.prisma.animalSpecies.findFirstOrThrow({
      where: { name: 'Import pig' },
      include: { classes: true },
    });
    expect(sp.classes).toHaveLength(4);
    expect(Number(sp.classes.find((c) => c.name === 'Sow')?.minWeightKg)).toBe(150);
    expect(sp.classes.find((c) => c.name === 'Sow')?.maxWeightKg).toBeNull();
    const again = await commit('kb-species', SPECIES, [['Import pig', 'Grower:20-60']]);
    expect(again.summary.update).toBe(1);
    expect(
      Number(
        (
          await t.prisma.animalClass.findFirstOrThrow({
            where: { speciesId: sp.id, name: 'Grower' },
          })
        ).minWeightKg,
      ),
    ).toBe(20);

    const bad = await validate('kb-species', SPECIES, [
      ['Bad pig', 'Grower:60-20'],
      ['Other pig', 'Grower | Grower'],
    ]);
    expect(bad.body.status).not.toBe('VALID');
    expect(bad.body.errors.map((e: { row: number }) => e.row)).toEqual([2, 3]);
  });

  it('ingredients, problems, symptoms, product ingredients and do-not-mix', async () => {
    expect(
      (
        await commit('kb-active-ingredients', INGR, [
          ['Import ingredient A', 'IRAC', '3A'],
          ['Import ingredient B', 'other', ''],
        ])
      ).summary.create,
    ).toBe(2);
    expect(
      (await validate('kb-active-ingredients', INGR, [['Import ingredient C', 'NONSENSE', '']]))
        .body.errors[0],
    ).toMatchObject({ row: 2, column: 'moaScheme' });
    expect(
      (await commit('kb-active-ingredients', INGR, [['Import ingredient B', 'FRAC', '7']])).summary
        .update,
    ).toBe(1);

    expect(
      (
        await commit('kb-problems', PROBLEMS, [
          ['Import armyworm', 'pest', 'crop', 'Import maize', 'Eats leaves'],
          ['Import worms', 'parasite', 'animal', 'Import pig', ''],
        ])
      ).summary.create,
    ).toBe(2);
    const missingHost = await validate('kb-problems', PROBLEMS, [
      ['Import blight', 'DISEASE', 'CROP', 'Import pig', ''],
    ]);
    expect(missingHost.body.errors[0]).toMatchObject({ column: 'hosts' });
    // a host is added, never removed
    await commit('kb-crops', CROPS, [['Import cassava', '', 'Tuber filling']]);
    await commit('kb-problems', PROBLEMS, [
      ['Import armyworm', 'PEST', 'CROP', 'Import cassava', ''],
    ]);
    const hosts = await t.prisma.problemHost.count({
      where: { problem: { name: 'Import armyworm' } },
    });
    expect(hosts).toBe(2);

    const s = await commit('kb-symptoms', SYMPTOMS, [
      ['Import holes in leaves', 'CROP', 'Import armyworm:5'],
      ['Import pale gums', 'ANIMAL', 'Import worms:3'],
    ]);
    expect(s.summary.create).toBe(2);
    expect(
      (await validate('kb-symptoms', SYMPTOMS, [['x', 'CROP', 'Import armyworm:9']])).body
        .errors[0],
    ).toMatchObject({ column: 'problems' });
    expect(
      (await validate('kb-symptoms', SYMPTOMS, [['x', 'CROP', 'Import worms:3']])).body.errors[0],
    ).toMatchObject({ column: 'problems' }); // an animal problem is not a crop problem
    expect(
      (
        await commit('kb-symptoms', SYMPTOMS, [
          ['Import holes in leaves', 'CROP', 'Import armyworm:2'],
        ])
      ).summary.update,
    ).toBe(1);

    expect(
      (
        await commit(
          'kb-product-ingredients',
          ['sku', 'ingredient', 'concentration'],
          [[sku, 'Import ingredient A', '25 g/L']],
        )
      ).summary.create,
    ).toBe(1);
    expect(
      (
        await commit(
          'kb-product-ingredients',
          ['sku', 'ingredient', 'concentration'],
          [[sku, 'Import ingredient A', '30 g/L']],
        )
      ).summary.update,
    ).toBe(1);
    expect(
      (
        await validate(
          'kb-product-ingredients',
          ['sku', 'ingredient', 'concentration'],
          [['NOPE', 'Import ingredient A', '']],
        )
      ).body.errors[0],
    ).toMatchObject({ column: 'sku' });

    const mix = ['ingredientA', 'ingredientB', 'note'];
    expect(
      (
        await commit('kb-do-not-mix', mix, [
          ['Import ingredient B', 'Import ingredient A', 'precipitates'],
        ])
      ).summary.create,
    ).toBe(1);
    expect(
      (
        await commit('kb-do-not-mix', mix, [
          ['Import ingredient A', 'Import ingredient B', 'precipitates'],
        ])
      ).summary,
    ).toMatchObject({ create: 0, skip: 1 });
    expect(await t.prisma.doNotMix.count({ where: { note: 'precipitates' } })).toBe(1);
  });

  it('protocols: validates against the knowledge base, stores the review date, and never marks content as demo', async () => {
    const r = await commit('kb-protocols', PROTO, [cropRow()]);
    expect(r.summary.create).toBe(1);
    const p = await t.prisma.protocol.findFirstOrThrow({
      where: { problem: { name: 'Import armyworm' }, product: { sku } },
    });
    expect(p).toMatchObject({
      subject: 'CROP',
      version: 1,
      isDemo: false,
      isFirstLine: true,
      createdById: adminId,
      reviewedById: adminId,
    });
    expect(p.stageIds).toHaveLength(1);
    expect(p.nextReviewDue!.toISOString().slice(0, 10) > today).toBe(true);

    const bad = async (over: Partial<Record<string, string>>, column: string) => {
      const job = await validate('kb-protocols', PROTO, [cropRow(over)]);
      expect(job.body.status, JSON.stringify(over)).not.toBe('VALID');
      expect(
        job.body.errors.map((e: { column: string }) => e.column),
        JSON.stringify(over),
      ).toContain(column);
    };
    await bad({ sourceRef: '' }, 'sourceRef');
    await bad({ reviewedAt: '' }, 'reviewedAt');
    await bad({ reviewedAt: '2099-01-01' }, 'reviewedAt');
    await bad({ host: 'Import pig' }, 'host');
    await bad({ stages: 'Tuber filling' }, 'stages');
    await bad({ problem: 'Nothing' }, 'problem');
    await bad({ sku: 'NOPE' }, 'sku');
    await bad({ efficacyRating: '9' }, 'efficacyRating');
    await bad({ dosePerKnapsack: '', dosePerKnapsackUom: '' }, 'dosePerKnapsack');
    await bad({ dosePerKnapsackUom: '' }, 'dosePerKnapsackUom');
    await bad({ dosePerKgBw: '1', dosePerKgBwUom: 'ML' }, 'dosePerKgBw');
    await bad({ dosePerKnapsackUom: 'KG' }, 'sku'); // a mass cannot be worked out for a product sold by volume
    const twice = await validate('kb-protocols', PROTO, [cropRow(), cropRow()]);
    expect(twice.body.errors[0]).toMatchObject({ row: 3, column: 'sku' });
  });

  it('protocols: a re-import is a no-op; a changed dose is a new version with a revision; a newer review date alone moves the review only', async () => {
    expect((await commit('kb-protocols', PROTO, [cropRow()])).summary).toMatchObject({
      create: 0,
      update: 0,
      skip: 1,
    });

    const changed = await commit('kb-protocols', PROTO, [cropRow({ dosePerKnapsack: '40' })]);
    expect(changed.summary.update).toBe(1);
    const p = await t.prisma.protocol.findFirstOrThrow({
      where: { problem: { name: 'Import armyworm' }, product: { sku } },
    });
    expect(p.version).toBe(2);
    expect(Number(p.dosePerKnapsack)).toBe(40);
    const revisions = await t.prisma.protocolRevision.findMany({ where: { protocolId: p.id } });
    expect(revisions).toHaveLength(1);
    expect(revisions[0]).toMatchObject({ version: 1, changeNote: 'Changed by an import' });

    await t.prisma.protocol.update({
      where: { id: p.id },
      data: {
        reviewedAt: new Date('2025-01-01T00:00:00Z'),
        nextReviewDue: new Date('2026-01-01T00:00:00Z'),
      },
    });
    const reviewed = await commit('kb-protocols', PROTO, [cropRow({ dosePerKnapsack: '40' })]);
    expect(reviewed.summary.update).toBe(1);
    const after = await t.prisma.protocol.findUniqueOrThrow({ where: { id: p.id } });
    expect(after.version).toBe(2);
    expect(after.reviewedAt!.toISOString().slice(0, 10)).toBe(today);
    expect(await t.prisma.protocolRevision.count({ where: { protocolId: p.id } })).toBe(1);
  });

  it('protocols: an animal protocol with a class and withdrawal figures', async () => {
    const headers = [
      'problem',
      'subject',
      'host',
      'animalClasses',
      'sku',
      'efficacyRating',
      'dosePerKgBw',
      'dosePerKgBwUom',
      'withdrawalDaysMeat',
      'sourceRef',
      'reviewedAt',
    ];
    const row = [
      'Import worms',
      'ANIMAL',
      'Import pig',
      'Grower',
      sku,
      '3',
      '0.1',
      'ML',
      '28',
      'Made-up leaflet',
      today,
    ];
    expect((await commit('kb-protocols', headers, [row])).summary.create).toBe(1);
    const p = await t.prisma.protocol.findFirstOrThrow({
      where: { problem: { name: 'Import worms' } },
    });
    expect(p).toMatchObject({ subject: 'ANIMAL', withdrawalDaysMeat: 28, isDemo: false });
    expect(p.animalClassIds).toHaveLength(1);
    const wrongClass = [...row];
    wrongClass[3] = 'Nonexistent';
    expect((await validate('kb-protocols', headers, [wrongClass])).body.errors[0]).toMatchObject({
      column: 'animalClasses',
    });
  });

  it('the downloaded Excel templates, filled in and uploaded by the Operations Manager, fill the Advisory pages', async () => {
    const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    /** What a person does: download the template, type under the example row, save, upload, save the import. */
    const fillTemplate = async (type: string, rows: Record<string, string | number | Date>[]) => {
      const res = await ops
        .get(`/imports/templates/${type}.xlsx`)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as never);
      const ws = wb.worksheets[0]!;
      const heads = (ws.getRow(1).values as string[]).slice(1);
      rows.forEach((row, i) => {
        for (const [name, value] of Object.entries(row)) {
          expect(heads, type).toContain(name);
          ws.getRow(3 + i).getCell(heads.indexOf(name) + 1).value = value;
        }
      });
      const bytes = Buffer.from(await wb.xlsx.writeBuffer());
      const presign = await ops.post('/files/presign', {
        purpose: 'import-file',
        mimeType: XLSX,
        sizeBytes: bytes.length,
        originalName: `${type}.xlsx`,
      });
      await storage.put(presign.body.key, bytes, XLSX);
      const file = await ops.post('/files/confirm', { key: presign.body.key });
      const job = await ops.post('/imports', { type, fileId: file.body.id });
      expect(job.body.status, `${type}: ${JSON.stringify(job.body.errors)}`).toBe('VALID');
      const done = await ops.post(`/imports/${job.body.id}/commit`);
      expect(done.body.status, type).toBe('COMMITTED');
      expect(done.body.summary, type).toMatchObject({ create: rows.length });
    };

    await fillTemplate('kb-crops', [{ name: 'Template yam', stages: 'Sprouting | Bulking' }]);
    await fillTemplate('kb-species', [
      { name: 'Template goat', classes: 'Kid:1-10 | Adult:10-60' },
    ]);
    await fillTemplate('kb-active-ingredients', [
      { name: 'Template active A', moaScheme: 'IRAC', moaGroup: '3A' },
      { name: 'Template active B', moaScheme: 'IRAC', moaGroup: '4A' },
    ]);
    await fillTemplate('kb-product-ingredients', [
      { sku, ingredient: 'Template active A', concentration: '25 g/L' },
    ]);
    await fillTemplate('kb-problems', [
      { name: 'Template beetle', kind: 'PEST', subject: 'CROP', hosts: 'Template yam' },
    ]);
    await fillTemplate('kb-symptoms', [
      { description: 'Template holes in tubers', subject: 'CROP', problems: 'Template beetle:5' },
    ]);
    await fillTemplate('kb-protocols', [
      {
        problem: 'Template beetle',
        subject: 'CROP',
        host: 'Template yam',
        stages: 'Bulking',
        sku,
        efficacyRating: 4,
        dosePerKnapsack: 30,
        dosePerKnapsackUom: 'ML',
        phiDays: 14,
        sourceRef: 'Made-up label',
        reviewedAt: new Date(`${today}T00:00:00Z`), // a real Excel date cell
      },
    ]);
    await fillTemplate('kb-do-not-mix', [
      { ingredientA: 'Template active A', ingredientB: 'Template active B' },
    ]);

    // What the Advisory pages then show.
    const shown = async (path: string) => JSON.stringify((await ops.get(path)).body);
    expect(await shown('/advisory/crops?pageSize=200')).toContain('Template yam');
    expect(await shown('/advisory/species?pageSize=200')).toContain('Template goat');
    expect(await shown('/advisory/ingredients?pageSize=200')).toContain('Template active B');
    expect(await shown('/advisory/problems?pageSize=100')).toContain('Template beetle');
    expect(await shown('/advisory/symptoms?pageSize=200')).toContain('Template holes in tubers');
    expect(await shown('/advisory/protocols?pageSize=100')).toContain('Template beetle');
    expect(await shown('/advisory/do-not-mix')).toContain('Template active B');
  });

  it('every commit is audited', async () => {
    expect(
      await t.prisma.auditLog.count({ where: { action: 'IMPORT_COMMITTED' } }),
    ).toBeGreaterThan(0);
  });
});
