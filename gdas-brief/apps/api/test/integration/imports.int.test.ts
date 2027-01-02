import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { MemoryFileStorage } from '../../src/files/file-storage';
import { startTestApp, type TestApp } from '../helpers/harness';

type Client = Awaited<ReturnType<TestApp['as']>>;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

describe('imports framework', () => {
  let t: TestApp;
  const storage = new MemoryFileStorage();
  let admin: Client;
  let ops: Client;
  let att: Client;

  beforeAll(async () => {
    t = await startTestApp({ fileStorage: storage });
    admin = await t.as(await t.createUser({ role: Role.ADMIN }));
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
  });
  afterAll(async () => {
    await t?.close();
  });

  const csv = (headers: string[], rows: (string | number)[][]) =>
    Buffer.from(
      [
        headers.join(','),
        ...rows.map((r) => r.map((c) => (String(c).includes(',') ? `"${c}"` : c)).join(',')),
      ].join('\n'),
    );
  const xlsx = async (headers: string[], rows: (string | number | Date)[][]) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Data');
    ws.addRow(headers);
    for (const r of rows) ws.addRow(r);
    wb.addWorksheet('Notes').addRow(['ignored']);
    return Buffer.from(await wb.xlsx.writeBuffer());
  };

  async function upload(c: Client, bytes: Buffer, mime = 'text/csv', name = 'data.csv') {
    const presign = await c.post('/files/presign', {
      purpose: 'import-file',
      mimeType: mime,
      sizeBytes: bytes.length,
      originalName: name,
    });
    expect(presign.status).toBe(200);
    await storage.put(presign.body.key, bytes, mime);
    const confirm = await c.post('/files/confirm', { key: presign.body.key });
    expect(confirm.status).toBe(200);
    return confirm.body.id as string;
  }
  const run = async (c: Client, type: string, bytes: Buffer, mime?: string) => {
    const fileId = await upload(c, bytes, mime);
    return c.post('/imports', { type, fileId });
  };
  const runAndCommit = async (c: Client, type: string, bytes: Buffer, mime?: string) => {
    const job = await run(c, type, bytes, mime);
    expect(job.body.status, JSON.stringify(job.body.errors)).toBe('VALID');
    const done = await c.post(`/imports/${job.body.id}/commit`);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    return { job: job.body, done: done.body };
  };

  const CAT = ['name', 'kind'];
  const PROD = [
    'sku',
    'name',
    'category',
    'type',
    'baseUom',
    'allowDecimalQty',
    'brand',
    'isRestricted',
    'tracksBatch',
    'tracksExpiry',
    'barcode',
  ];

  it('templates: every type downloads as a workbook with a header, an ignored example row, and a Notes sheet', async () => {
    const types = (await admin.get('/imports/types')).body.items.map((x: { key: string }) => x.key);
    expect(types).toEqual(
      expect.arrayContaining([
        'categories',
        'products',
        'packs',
        'prices',
        'reorder',
        'opening-stock',
      ]),
    );
    for (const key of types) {
      const res = await admin
        .get(`/imports/templates/${key}.xlsx`)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(res.status, key).toBe(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as never);
      expect(wb.worksheets.map((w) => w.name)).toContain('Notes');
      expect(String(wb.worksheets[0]!.getRow(2).getCell(1).value)).toMatch(/^EXAMPLE/);
    }
    // A template is itself a valid empty import: the example row is ignored, so it reports "no data rows".
    const tpl = await admin
      .get('/imports/templates/categories.xlsx')
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const job = await run(admin, 'categories', tpl.body as unknown as Buffer, XLSX);
    expect(job.body.status).toBe('INVALID');
    expect(job.body.errors[0].message).toMatch(/no data rows/);
  });

  it('who can run what: Ops the catalogue imports, only Admin opening stock, attendants nothing', async () => {
    expect(
      (await ops.get('/imports/types')).body.items.map((x: { key: string }) => x.key),
    ).not.toContain('opening-stock');
    expect((await ops.get('/imports/templates/opening-stock.xlsx')).status).toBe(403);
    const fileId = await upload(
      ops,
      csv(['locationCode', 'sku', 'qtyBase', 'unitCost'], [['LOC-CAT', 'X', 1, 1]]),
    );
    expect((await ops.post('/imports', { type: 'opening-stock', fileId })).status).toBe(403);
    expect((await att.get('/imports/types')).status).toBe(403);
    expect((await ops.post('/imports', { type: 'nonsense', fileId })).status).toBe(404);
  });

  it('runs the full catalogue load: categories, products, packs, prices, reorder, then opening stock', async () => {
    // categories (one existing seeded category is reused, so it is skipped)
    const cats = await runAndCommit(
      ops,
      'categories',
      csv(CAT, [
        ['Seeds', 'SEED'],
        ['Imported tools', 'EQUIPMENT'],
        ['Imported chemicals', 'AGROCHEMICAL'],
      ]),
    );
    expect(cats.job.summary).toMatchObject({ create: 2, skip: 1, update: 0 });

    // products as an Excel file, with the example row and a blank row ignored
    const prodFile = await xlsx(PROD, [
      ['EXAMPLE', 'Example', 'Seeds', 'INPUT', 'EACH', '', '', '', '', '', ''],
      [
        'IMP-001',
        'Hoe',
        'Imported tools',
        'INPUT',
        'EACH',
        'no',
        'Tuff',
        'no',
        'no',
        'no',
        '7000000000011',
      ],
      [],
      [
        'IMP-002',
        'Insecticide Z 250 ml',
        'Imported chemicals',
        'input',
        'ml',
        '',
        'Acme',
        'yes',
        '',
        '',
        '',
      ],
    ]);
    const prods = await runAndCommit(ops, 'products', prodFile, XLSX);
    expect(prods.job.summary).toMatchObject({ create: 2, update: 0, skip: 0, totalRows: 2 });
    const z = await t.prisma.product.findUniqueOrThrow({ where: { sku: 'IMP-002' } });
    expect(z).toMatchObject({
      tracksBatch: true,
      tracksExpiry: true,
      isRestricted: true,
      baseUom: 'ML',
      isFeedOrVet: false,
    });

    const packsDone = await runAndCommit(
      ops,
      'packs',
      csv(
        ['sku', 'packName', 'uom', 'unitsPerPack', 'isDefaultSale'],
        [
          ['IMP-002', 'bottle', 'bottle', 250, 'yes'],
          ['IMP-002', 'carton', 'carton', 6000, 'no'],
        ],
      ),
    );
    expect(packsDone.job.summary.create).toBe(2);

    const priceDone = await runAndCommit(
      ops,
      'prices',
      csv(
        ['sku', 'packName', 'sellingPrice', 'effectiveFrom'],
        [
          ['IMP-001', '', '₦7,500', '2026-01-01'],
          ['IMP-002', 'bottle', '4500.00', '01/01/2026'],
        ],
      ),
    );
    expect(priceDone.job.summary.warnings.length).toBe(1); // the naira sign and comma were stripped
    const hoe = await ops.get(
      `/products/${(await t.prisma.product.findUniqueOrThrow({ where: { sku: 'IMP-001' } })).id}`,
    );
    expect(hoe.body.sellingPrice).toBe('7500');

    await runAndCommit(
      ops,
      'reorder',
      csv(
        ['sku', 'locationCode', 'minLevel', 'reorderQty', 'coverDays'],
        [
          ['IMP-001', 'LOC-CAT', 5, 20, 14],
          ['IMP-002', 'LOC-ODA', 500, '', ''],
        ],
      ),
    );
    expect(
      await t.prisma.reorderSetting.count({
        where: { product: { sku: { in: ['IMP-001', 'IMP-002'] } } },
      }),
    ).toBe(2);

    // opening stock (Admin only)
    const open = await runAndCommit(
      admin,
      'opening-stock',
      csv(
        ['locationCode', 'sku', 'qtyBase', 'unitCost', 'batchNo', 'expiryDate'],
        [
          ['LOC-CAT', 'IMP-001', 40, '1200', '', ''],
          ['LOC-CAT', 'IMP-002', 6000, '18.0000', 'B2026-01', '2028-06-30'],
          ['LOC-CAT', 'IMP-002', 1500, '19.5', 'B2026-02', '2029-01-31'],
        ],
      ),
    );
    expect(open.job.summary.create).toBe(3);
    const bal = await t.prisma.stockBalance.findUniqueOrThrow({
      where: {
        productId_locationId: {
          productId: z.id,
          locationId: (await t.prisma.location.findUniqueOrThrow({ where: { code: 'LOC-CAT' } }))
            .id,
        },
      },
    });
    expect(bal.qtyOnHand.toFixed(3)).toBe('7500.000');
    // (6000 x 18 + 1500 x 19.5) / 7500 = 18.3
    expect(bal.avgCost.toFixed(4)).toBe('18.3000');
    const batches = await t.prisma.batch.findMany({
      where: { productId: z.id },
      orderBy: { batchNo: 'asc' },
    });
    expect(batches.map((b) => [b.batchNo, b.expiryDate?.toISOString().slice(0, 10)])).toEqual([
      ['B2026-01', '2028-06-30'],
      ['B2026-02', '2029-01-31'],
    ]);
    expect(
      (await t.prisma.stockMovement.findMany({ where: { refType: 'Import' } })).every(
        (m) => m.type === 'OPENING',
      ),
    ).toBe(true);

    for (const action of ['IMPORT_VALIDATED', 'IMPORT_COMMITTED'])
      expect(await t.prisma.auditLog.count({ where: { action } }), action).toBeGreaterThanOrEqual(
        6,
      );
  });

  it('re-running the same file is idempotent: everything is skipped and nothing changes', async () => {
    const before = {
      products: await t.prisma.product.count(),
      movements: await t.prisma.stockMovement.count(),
      packs: await t.prisma.productPack.count(),
    };
    const p = await runAndCommit(
      ops,
      'products',
      csv(PROD, [
        [
          'IMP-001',
          'Hoe',
          'Imported tools',
          'INPUT',
          'EACH',
          'no',
          'Tuff',
          'no',
          'no',
          'no',
          '7000000000011',
        ],
      ]),
    );
    expect(p.job.summary).toMatchObject({ create: 0, update: 0, skip: 1 });
    const k = await runAndCommit(
      ops,
      'packs',
      csv(
        ['sku', 'packName', 'uom', 'unitsPerPack', 'isDefaultSale'],
        [['IMP-002', 'bottle', 'BOTTLE', 250, 'yes']],
      ),
    );
    expect(k.job.summary.skip).toBe(1);
    const o = await runAndCommit(
      admin,
      'opening-stock',
      csv(
        ['locationCode', 'sku', 'qtyBase', 'unitCost', 'batchNo', 'expiryDate'],
        [['LOC-CAT', 'IMP-001', 40, '1200', '', '']],
      ),
    );
    expect(o.job.summary).toMatchObject({ create: 0, skip: 1 });
    expect(await t.prisma.product.count()).toBe(before.products);
    expect(await t.prisma.productPack.count()).toBe(before.packs);
    expect(await t.prisma.stockMovement.count()).toBe(before.movements);
  });

  it('updates existing products when the file differs, but not frozen fields once stock has moved', async () => {
    const changed = await runAndCommit(
      ops,
      'products',
      csv(PROD, [
        [
          'IMP-001',
          'Hoe (long handle)',
          'Imported tools',
          'INPUT',
          'EACH',
          'no',
          'Tuff',
          'no',
          'no',
          'no',
          '7000000000011',
        ],
      ]),
    );
    expect(changed.job.summary.update).toBe(1);
    expect((await t.prisma.product.findUniqueOrThrow({ where: { sku: 'IMP-001' } })).name).toBe(
      'Hoe (long handle)',
    );
    const frozen = await run(
      ops,
      'products',
      csv(PROD, [
        [
          'IMP-001',
          'Hoe (long handle)',
          'Imported tools',
          'INPUT',
          'KG',
          'yes',
          'Tuff',
          'no',
          'no',
          'no',
          '7000000000011',
        ],
      ]),
    );
    expect(frozen.body.status).toBe('INVALID');
    expect(frozen.body.errors[0]).toMatchObject({ row: 2, column: 'baseUom' });
    const packSize = await run(
      ops,
      'packs',
      csv(['sku', 'packName', 'uom', 'unitsPerPack'], [['IMP-002', 'bottle', 'BOTTLE', 500]]),
    );
    expect(packSize.body.status).toBe('INVALID');
  });

  it('a blank cell, or a column left out, leaves what is saved; a new product still gets the defaults', async () => {
    const full = [...PROD, 'sellAtStore', 'useOnFarm', 'nafdacNo', 'notes'];
    const first = ['KEEP-1', 'Keep spray', 'Imported chemicals', 'INPUT', 'ML'];
    await runAndCommit(ops, 'categories', csv(CAT, [['Imported chemicals', 'AGROCHEMICAL']]));
    await runAndCommit(
      ops,
      'products',
      await xlsx(full, [
        [
          ...first,
          'yes',
          'Acme',
          'yes',
          'yes',
          'yes',
          '7000000000099',
          'no',
          'yes',
          'A7-1',
          'Keep',
        ],
      ]),
      XLSX,
    );
    const saved = async () =>
      t.prisma.product.findUniqueOrThrow({
        where: { sku: 'KEEP-1' },
        select: {
          name: true,
          allowDecimalQty: true,
          brand: true,
          isRestricted: true,
          tracksBatch: true,
          tracksExpiry: true,
          barcode: true,
          sellAtStore: true,
          useOnFarm: true,
          nafdacNo: true,
          notes: true,
        },
      });
    const before = await saved();
    expect(before).toMatchObject({ isRestricted: true, sellAtStore: false, useOnFarm: true });

    // The template with only the required cells filled in, to rename it.
    const renamed = ['KEEP-1', 'Keep spray 2', 'Imported chemicals', 'INPUT', 'ML'];
    const blanks = await runAndCommit(ops, 'products', await xlsx(full, [renamed]), XLSX);
    expect(blanks.job.summary).toMatchObject({ create: 0, update: 1 });
    expect(await saved()).toEqual({ ...before, name: 'Keep spray 2' });

    // The same with the other columns taken out of the sheet: nothing is left to change.
    const short = await runAndCommit(
      ops,
      'products',
      await xlsx(PROD.slice(0, 5), [renamed]),
      XLSX,
    );
    expect(short.job.summary).toMatchObject({ update: 0, skip: 1 });

    // A written "no" still changes it.
    await runAndCommit(
      ops,
      'products',
      await xlsx([...PROD.slice(0, 5), 'isRestricted'], [[...renamed, 'no']]),
      XLSX,
    );
    expect((await saved()).isRestricted).toBe(false);

    const packs = ['sku', 'packName', 'uom', 'unitsPerPack'];
    const extra = ['barcode', 'isSellable', 'isPurchasable', 'isDefaultSale'];
    const pack = ['KEEP-1', 'bottle', 'BOTTLE', 250];
    await runAndCommit(
      ops,
      'packs',
      await xlsx([...packs, ...extra], [[...pack, '7000000000098', 'no', 'yes', 'yes']]),
      XLSX,
    );
    const again = await runAndCommit(ops, 'packs', await xlsx([...packs, ...extra], [pack]), XLSX);
    expect(again.job.summary).toMatchObject({ update: 0, skip: 1 });
    // A new pack takes over as the default while the old one changes with that cell blank: there is still one default.
    await runAndCommit(
      ops,
      'packs',
      await xlsx(
        [...packs, 'isDefaultSale'],
        [
          ['KEEP-1', 'bottle', 'EACH', 250],
          ['KEEP-1', 'carton', 'CARTON', 2500, 'yes'],
        ],
      ),
      XLSX,
    );
    const defaults = await t.prisma.productPack.findMany({
      where: { product: { sku: 'KEEP-1' }, isDefaultSale: true },
    });
    expect(defaults.map((k) => k.name)).toEqual(['carton']);

    await runAndCommit(
      ops,
      'products',
      await xlsx(full, [['KEEP-2', 'New spray', 'Imported chemicals', 'INPUT', 'ML']]),
      XLSX,
    );
    expect(await t.prisma.product.findUniqueOrThrow({ where: { sku: 'KEEP-2' } })).toMatchObject({
      isRestricted: false,
      sellAtStore: true,
      useOnFarm: false,
      tracksBatch: true,
      brand: null,
    });

    // Cells with mixed formatting (pasted from a label) are read as their words, the SKU too: it is found, not added again.
    const bold = (a: string, b: string) => ({
      richText: [{ text: a }, { font: { bold: true }, text: b }],
    });
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Data');
    ws.addRow(PROD.slice(0, 5));
    ws.addRow([bold('KEEP', '-2'), bold('New ', 'spray 2'), 'Imported chemicals', 'INPUT', 'ML']);
    const pasted = await runAndCommit(
      ops,
      'products',
      Buffer.from(await wb.xlsx.writeBuffer()),
      XLSX,
    );
    expect(pasted.job.summary).toMatchObject({ create: 0, update: 1 });
    expect((await t.prisma.product.findUniqueOrThrow({ where: { sku: 'KEEP-2' } })).name).toBe(
      'New spray 2',
    );
  });

  it('the products sheet can set the pack and its selling price, and the packs sheet the price of each pack', async () => {
    const H = [
      'sku',
      'name',
      'category',
      'type',
      'baseUom',
      'packName',
      'packUom',
      'unitsPerPack',
      'sellingPrice',
    ];
    const row = (sku: string, ...rest: (string | number)[]) => [
      sku,
      `Priced ${sku}`,
      'Agrochemicals',
      'INPUT',
      ...rest,
    ];
    const priceOf = async (sku: string) => {
      const p = await t.prisma.product.findUniqueOrThrow({ where: { sku } });
      const got = (await ops.get(`/products/${p.id}`)).body as {
        sellingPrice: string | null;
        packs: { name: string; isDefaultSale: boolean; sellingPrice: string | null }[];
      };
      return {
        base: got.sellingPrice,
        packs: Object.fromEntries(got.packs.map((k) => [k.name, k.sellingPrice])),
        default: got.packs.find((k) => k.isDefaultSale)?.name,
      };
    };

    const first = await runAndCommit(
      ops,
      'products',
      await xlsx(H, [
        row('PRICE-1', 'ML', 'Bottle 250 ml', 'BOTTLE', 250, 4500),
        row('PRICE-2', 'EACH', '', '', '', 1200.5),
        row('PRICE-3', 'ML', '', '', '', 9000),
      ]),
      XLSX,
    );
    expect(first.job.summary).toMatchObject({ create: 3 });
    expect(await priceOf('PRICE-1')).toEqual({
      base: null,
      packs: { 'Bottle 250 ml': '4500' },
      default: 'Bottle 250 ml',
    });
    expect(await priceOf('PRICE-2')).toMatchObject({ base: '1200.5', packs: {} });
    // A price for one millilitre is allowed but pointed out, because it is nearly always a missing pack.
    expect(first.job.summary.warnings).toEqual([
      expect.objectContaining({
        row: 4,
        column: 'sellingPrice',
        message: expect.stringContaining('the price of one ML'),
      }),
    ]);

    // The same file changes nothing. With no pack named, a new price goes to the pack the product is sold in.
    const short = ['sku', 'name', 'category', 'type', 'baseUom', 'sellingPrice'];
    const same = await runAndCommit(
      ops,
      'products',
      await xlsx(short, [row('PRICE-1', 'ML', 4500)]),
      XLSX,
    );
    expect(same.job.summary).toMatchObject({ update: 0, skip: 1 });
    await runAndCommit(ops, 'products', await xlsx(short, [row('PRICE-1', 'ML', 4800)]), XLSX);
    await runAndCommit(ops, 'products', await xlsx(short, [row('PRICE-1', 'ML', '')]), XLSX);
    expect((await priceOf('PRICE-1')).packs).toEqual({ 'Bottle 250 ml': '4800' });
    const history = await t.prisma.productPrice.count({ where: { product: { sku: 'PRICE-1' } } });
    expect(history).toBe(2); // the earlier price is kept, for the sales made at it

    // The packs sheet: a new pack with its price, and a new price for a saved one.
    await runAndCommit(
      ops,
      'packs',
      await xlsx(
        ['sku', 'packName', 'uom', 'unitsPerPack', 'sellingPrice'],
        [
          ['PRICE-1', 'Carton of 12', 'CARTON', 3000, 52000],
          ['PRICE-1', 'Bottle 250 ml', 'BOTTLE', 250, 4900],
        ],
      ),
      XLSX,
    );
    expect(await priceOf('PRICE-1')).toEqual({
      base: null,
      packs: { 'Bottle 250 ml': '4900', 'Carton of 12': '52000' },
      default: 'Bottle 250 ml',
    });

    const bad = await run(
      ops,
      'products',
      await xlsx(H, [
        row('PRICE-4', 'ML', 'Bottle', '', '', 4500),
        row('PRICE-5', 'ML', '', '', 250, 4500),
        row('PRICE-1', 'ML', 'Bottle 250 ml', '', 300, ''),
      ]),
      XLSX,
    );
    expect(bad.body.status).toBe('INVALID');
    expect(
      bad.body.errors.map((e: { row: number; column: string }) => `${e.row} ${e.column}`),
    ).toEqual(['2 unitsPerPack', '3 packName', '4 unitsPerPack']);
  });

  it('reports every row-level problem with row number, column and a plain message', async () => {
    const job = await run(
      ops,
      'products',
      csv(PROD, [
        ['BAD-1', 'Fine', 'Seeds', 'INPUT', 'EACH', '', '', '', '', '', ''],
        ['BAD-2', 'Wrong category', 'No such category', 'INPUT', 'EACH', '', '', '', '', '', ''],
        ['BAD-3', 'Wrong unit', 'Seeds', 'INPUT', 'furlongs', '', '', '', '', '', ''],
        ['BAD-1', 'Duplicate sku', 'Seeds', 'INPUT', 'EACH', '', '', '', '', '', ''],
        ['', 'No sku', 'Seeds', 'INPUT', 'EACH', '', '', '', '', '', ''],
        ['BAD-6', 'Maybe', 'Seeds', 'INPUT', 'EACH', 'perhaps', '', '', '', '', ''],
      ]),
    );
    expect(job.body.status).toBe('INVALID');
    const byRow = (row: number) => job.body.errors.filter((e: { row: number }) => e.row === row);
    expect(byRow(3)[0]).toMatchObject({ column: 'category' });
    expect(byRow(4)[0]).toMatchObject({ column: 'baseUom' });
    expect(byRow(5)[0]).toMatchObject({ column: 'sku' });
    expect(byRow(6)[0]).toMatchObject({ column: 'sku' });
    expect(byRow(7)[0]).toMatchObject({ column: 'allowDecimalQty' });
    expect(byRow(2)).toHaveLength(0); // the good row is not blamed
    expect(job.body.summary.errorCount).toBeGreaterThanOrEqual(5);
  });

  it('refuses a file with missing required columns, no rows, or too many rows', async () => {
    const noCols = await run(ops, 'categories', csv(['name'], [['Only name']]));
    expect(noCols.body.errors[0].message).toMatch(/missing these required columns: kind/);
    const many = await run(
      ops,
      'categories',
      csv(
        CAT,
        Array.from({ length: 5001 }, (_, i) => [`Bulk ${i}`, 'OTHER']),
      ),
    );
    expect(many.body.status).toBe('INVALID');
    expect(many.body.errors[0].message).toMatch(/at most 5000/);
    const garbage = await upload(
      ops,
      Buffer.from('PK\u0003\u0004 not really a workbook'),
      XLSX,
      'bad.xlsx',
    );
    const bad = await ops.post('/imports', { type: 'categories', fileId: garbage });
    expect(bad.body.status).toBe('FAILED');
    expect(bad.body.errors[0].message).toMatch(/could not be read/);
  });

  it('all or nothing: an invalid file cannot be committed and creates nothing', async () => {
    const before = await t.prisma.category.count();
    const job = await run(
      ops,
      'categories',
      csv(CAT, [
        ['Good one', 'OTHER'],
        ['Bad one', 'NOT_A_KIND'],
      ]),
    );
    expect(job.body.status).toBe('INVALID');
    expect((await ops.post(`/imports/${job.body.id}/commit`)).status).toBe(409);
    expect(await t.prisma.category.count()).toBe(before);
  });

  it('a stale preview is re-checked at commit: if the data changed meanwhile, nothing is saved', async () => {
    const job = await run(
      ops,
      'products',
      csv(PROD, [
        ['STALE-1', 'Stale one', 'Seeds', 'INPUT', 'EACH', '', '', '', '', '', '8000000000018'],
        ['STALE-2', 'Stale two', 'Seeds', 'INPUT', 'EACH', '', '', '', '', '', ''],
      ]),
    );
    expect(job.body.status).toBe('VALID');
    // someone takes the barcode before the import is committed
    await ops.post('/products', {
      name: 'Barcode thief',
      categoryId: (await t.prisma.category.findFirstOrThrow()).id,
      type: 'INPUT',
      baseUom: 'EACH',
      barcode: '8000000000018',
    });
    const res = await ops.post(`/imports/${job.body.id}/commit`);
    expect(res.status).toBe(409);
    expect(await t.prisma.product.count({ where: { sku: { startsWith: 'STALE-' } } })).toBe(0);
    expect((await ops.get(`/imports/${job.body.id}`)).body.status).toBe('FAILED');
  });

  it('an import cannot be committed twice', async () => {
    const job = await run(ops, 'categories', csv(CAT, [['Once only', 'OTHER']]));
    expect((await ops.post(`/imports/${job.body.id}/commit`)).status).toBe(200);
    expect((await ops.post(`/imports/${job.body.id}/commit`)).status).toBe(409);
    expect(await t.prisma.category.count({ where: { name: 'Once only' } })).toBe(1);
  });

  describe('opening stock rules', () => {
    const H = ['locationCode', 'sku', 'qtyBase', 'unitCost', 'batchNo', 'expiryDate'];
    const mk = async (sku: string, extra: Record<string, unknown> = {}) =>
      t.prisma.product.create({
        data: {
          sku,
          name: sku,
          categoryId: (await t.prisma.category.findFirstOrThrow({ where: { kind: 'OTHER' } })).id,
          type: 'INPUT',
          baseUom: 'EACH',
          ...extra,
        } as never,
      });

    it('needs a batch and expiry where the product tracks them, and rejects batches where it does not', async () => {
      await mk('OS-BATCH', { tracksBatch: true, tracksExpiry: true });
      await mk('OS-PLAIN');
      const job = await run(
        admin,
        'opening-stock',
        csv(H, [
          ['LOC-ODA', 'OS-BATCH', 5, 10, '', ''],
          ['LOC-ODA', 'OS-BATCH', 5, 10, 'B1', ''],
          ['LOC-ODA', 'OS-PLAIN', 5, 10, 'B9', ''],
        ]),
      );
      expect(job.body.status).toBe('INVALID');
      expect(
        job.body.errors.map((e: { row: number; column: string }) => [e.row, e.column]),
      ).toEqual([
        [2, 'batchNo'],
        [3, 'expiryDate'],
        [4, 'batchNo'],
      ]);
    });

    it('one location per file, whole units only, positive quantities', async () => {
      await mk('OS-ONE');
      const two = await run(
        admin,
        'opening-stock',
        csv(H, [
          ['LOC-ODA', 'OS-ONE', 5, 10, '', ''],
          ['LOC-CAT', 'OS-ONE', 5, 10, '', ''],
        ]),
      );
      expect(two.body.errors[0].message).toMatch(/one location per import/i);
      const frac = await run(
        admin,
        'opening-stock',
        csv(H, [['LOC-ODA', 'OS-ONE', '2.5', 10, '', '']]),
      );
      expect(frac.body.errors[0]).toMatchObject({ column: 'qtyBase' });
      const zero = await run(
        admin,
        'opening-stock',
        csv(H, [['LOC-ODA', 'OS-ONE', 0, 10, '', '']]),
      );
      expect(zero.body.status).toBe('INVALID');
      const hidden = await run(
        admin,
        'opening-stock',
        csv(H, [['LOC-PIG-RECV', 'OS-ONE', 1, 10, '', '']]),
      );
      expect(hidden.body.status).toBe('INVALID');
    });

    it('is refused once the location has any non-opening movement; a different quantity on re-import is refused', async () => {
      const p = await mk('OS-LATER');
      await runAndCommit(admin, 'opening-stock', csv(H, [['LOC-AKR', 'OS-LATER', 10, 5, '', '']]));
      const different = await run(
        admin,
        'opening-stock',
        csv(H, [['LOC-AKR', 'OS-LATER', 12, 5, '', '']]),
      );
      expect(different.body.status).toBe('INVALID');
      expect(different.body.errors[0].message).toMatch(
        /already imported with a different quantity/,
      );

      const adminUser = await t.createUser({ role: Role.ADMIN });
      const { InventoryService } = await import('../../src/inventory/inventory.service');
      const inv = t.app.get(InventoryService);
      const akr = (await t.prisma.location.findUniqueOrThrow({ where: { code: 'LOC-AKR' } })).id;
      await t.prisma.$transaction((tx) =>
        inv.post(tx, {
          type: 'PURCHASE_RECEIPT',
          productId: p.id,
          locationId: akr,
          qty: '1',
          unitCost: '5',
          refType: 'T',
          refId: 'x',
          createdById: adminUser.id,
        }),
      );
      const late = await run(
        admin,
        'opening-stock',
        csv(H, [['LOC-AKR', 'OS-LATER', 10, 5, '', '']]),
      );
      expect(late.body.status).toBe('INVALID');
      expect(late.body.errors[0].message).toMatch(/already has stock movements other than opening/);
    });

    it('uses the go-live date setting for the movement date when it is set', async () => {
      await mk('OS-DATE');
      await admin
        .post('/settings/system.goLiveDate', { value: '2026-12-01' })
        .then((r) => expect([200, 400]).toContain(r.status));
      // The seeded value is null (any type accepted), so the setting can be written.
      const done = await runAndCommit(
        admin,
        'opening-stock',
        csv(H, [['LOC-IBD', 'OS-DATE', 3, 10, '', '']]),
      );
      expect(done.done.status).toBe('COMMITTED');
      const m = await t.prisma.stockMovement.findFirstOrThrow({
        where: { product: { sku: 'OS-DATE' } },
      });
      expect(m.businessDate.toISOString().slice(0, 10)).toBe('2026-12-01');
    });
  });

  it('import jobs are private to their creator, except that Admin sees all', async () => {
    const job = await run(ops, 'categories', csv(CAT, [['Private job cat', 'OTHER']]));
    const otherOps = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    expect((await otherOps.get(`/imports/${job.body.id}`)).status).toBe(404);
    expect((await admin.get(`/imports/${job.body.id}`)).status).toBe(200);
    expect((await ops.get('/imports')).body.items.map((j: { id: string }) => j.id)).toContain(
      job.body.id,
    );
  });
});
