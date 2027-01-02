import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { restoreCopy } from '../../scripts/restore-copy';
import { encryptField } from '../../src/common/field-crypto';
import { MemoryFileStorage } from '../../src/files/file-storage';
import { SystemExportService } from '../../src/system/system-export.service';
import { mkProduct } from '../helpers/fixtures';
import { startTestApp, type TestApp } from '../helpers/harness';

type Client = Awaited<ReturnType<TestApp['as']>>;

describe('download everything (D46)', () => {
  let t: TestApp;
  let admin: Client;
  let other: { id: string };
  let productId: string;
  const storage = new MemoryFileStorage();
  const make = () => t.app.get(SystemExportService).runPending();
  const newest = async () => (await admin.get('/system/exports')).body.items[0];

  beforeAll(async () => {
    t = await startTestApp({ fileStorage: storage });
    const a = await t.createUser({ role: Role.ADMIN });
    admin = await t.as(a);
    other = await t.createUser({ role: Role.ADMIN });
    productId = (await mkProduct(t)).id;
    await t.prisma.product.update({ where: { id: productId }, data: { name: 'Zip test product' } });
    await t.prisma.productPrice.create({
      data: { productId, sellingPrice: '4500.50', effectiveFrom: new Date(), setById: a.id },
    });
    await t.prisma.vendor.create({
      data: {
        name: 'Zip vendor',
        bankAccountNoEnc: encryptField('0123456789', t.env.FIELD_ENCRYPTION_KEY),
      } as never,
    });
    const file = (key: string, originalName: string) =>
      t.prisma.fileObject.create({
        data: {
          key,
          originalName,
          bucket: 'b',
          mimeType: 'image/jpeg',
          sizeBytes: 5,
          purpose: 'expense-receipt',
        },
      });
    await file('expense-receipt/2027/a.jpg', 'fuel receipt.jpg');
    await file('expense-receipt/2027/gone.jpg', 'lost receipt.jpg');
    await storage.put('expense-receipt/2027/a.jpg', Buffer.from('photo'), 'image/jpeg');
  });
  afterAll(async () => {
    await t?.close();
  });

  it('is for the Admin only', async () => {
    for (const role of [
      Role.OPS_MANAGER,
      Role.SALES_MANAGER,
      Role.STORE_ATTENDANT,
      Role.SUPPLY_OFFICER,
      Role.FARM_MANAGER,
    ]) {
      const c = await t.as(await t.createUser({ role }));
      expect((await c.get('/system/exports')).status, role).toBe(403);
      expect((await c.post('/system/exports')).status, role).toBe(403);
      expect((await c.post('/system/exports/x/download')).status, role).toBe(403);
    }
    expect(await t.prisma.systemExport.count()).toBe(0);
  });

  it('asking is recorded and every other Admin is told; only one is made at a time', async () => {
    const asked = await admin.post('/system/exports');
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    expect(asked.body).toMatchObject({ status: 'PENDING', available: false });
    expect((await admin.post('/system/exports')).status).toBe(409);
    expect((await admin.post(`/system/exports/${asked.body.id}/download`)).status).toBe(409);
    const bells = await t.prisma.inAppNotification.findMany({
      where: { type: 'alert.system_operation', entityId: asked.body.id },
    });
    expect(bells.map((b) => b.userId)).toEqual(expect.arrayContaining([other.id]));
    expect(bells.every((b) => b.userId !== asked.body.requestedById)).toBe(true);
    expect(
      await t.prisma.auditLog.count({
        where: { action: 'SYSTEM_EXPORT_REQUESTED', entityId: asked.body.id },
      }),
    ).toBe(1);
  });

  it('holds the records, the files and a copy that puts the system back, and no secrets', async () => {
    expect(await make()).toBe(1);
    const row = await newest();
    expect(row, row.error).toMatchObject({
      status: 'READY',
      available: true,
      fileCount: 1,
      missingFiles: 1,
      error: null,
    });
    const link = await admin.post(`/system/exports/${row.id}/download`);
    expect(link.status).toBe(200);
    expect(decodeURIComponent(link.body.url)).toMatch(/GDAS \d{4}-\d\d-\d\d\.zip/);
    expect(
      await t.prisma.auditLog.count({
        where: { action: 'SYSTEM_EXPORT_DOWNLOADED', entityId: row.id },
      }),
    ).toBe(1);

    const zip = await JSZip.loadAsync(storage.objects.get(`exports/${row.id}.zip`)!.body);
    const names = Object.keys(zip.files);
    expect(names).toContain('READ ME.txt');
    expect(names.filter((n) => n.startsWith('Records/') && n.endsWith('.xlsx'))).toHaveLength(10);
    expect(await zip.file('Files/expense-receipt/2027/a.jpg')!.async('string')).toBe('photo');
    const readMe = await zip.file('READ ME.txt')!.async('string');
    expect(readMe).toContain('KEEP THIS SAFE');
    expect(readMe).toContain('lost receipt.jpg');

    // Every cell of every sheet, to be sure nothing secret slipped in.
    const all: string[] = [];
    const sheets = new Map<string, ExcelJS.Worksheet>();
    for (const n of names.filter((x) => x.endsWith('.xlsx'))) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load((await zip.file(n)!.async('nodebuffer')) as never);
      for (const ws of wb.worksheets) {
        sheets.set(ws.name, ws);
        ws.eachRow((r) => all.push(JSON.stringify(r.values)));
      }
    }
    const text = all.join('\n');
    for (const u of await t.prisma.user.findMany())
      if (u.passwordHash) expect(text).not.toContain(u.passwordHash);
    expect(text).not.toMatch(/\bv1\.[\w-]{10,}\.[\w-]{10,}/); // an encrypted value
    expect(text).not.toContain('$argon2');

    const prices = sheets.get('Product prices')!;
    const head = (prices.getRow(1).values as string[]).map(String);
    const line = prices.getRow(2).values as unknown[];
    expect(line[head.indexOf('Product')]).toBe('Zip test product');
    expect(line[head.indexOf('Selling price')]).toBe(4500.5);

    // The restore copy brings back what was there, on any database of the same version.
    const copy = names.find((n) => n.endsWith('.gdasbk'))!;
    await t.prisma.product.update({ where: { id: productId }, data: { name: 'Changed since' } });
    const back = await restoreCopy(
      t.prisma as never,
      await zip.file(copy)!.async('nodebuffer'),
      t.env.FIELD_ENCRYPTION_KEY,
    );
    expect(back.rows).toBe(row.rowCount);
    expect((await t.prisma.product.findUniqueOrThrow({ where: { id: productId } })).name).toBe(
      'Zip test product',
    );
  });

  it('is deleted after a day', async () => {
    const row = await newest();
    await t.prisma.systemExport.update({
      where: { id: row.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await admin.post(`/system/exports/${row.id}/download`)).status).toBe(409);
    await make();
    expect(storage.objects.has(`exports/${row.id}.zip`)).toBe(false);
    expect(await newest()).toMatchObject({ status: 'READY', available: false });
  });
});
