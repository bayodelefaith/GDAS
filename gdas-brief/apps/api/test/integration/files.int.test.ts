import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { MemoryFileStorage } from '../../src/files/file-storage';
import { startTestApp, type TestApp } from '../helpers/harness';

describe('files: presign, confirm, resize, download', () => {
  let t: TestApp;
  const storage = new MemoryFileStorage();

  beforeAll(async () => {
    t = await startTestApp({ fileStorage: storage });
  });
  afterAll(async () => {
    await t?.close();
  });

  const bigPhoto = () =>
    sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#3a7' } })
      .jpeg()
      .toBuffer();

  async function upload(
    c: Awaited<ReturnType<TestApp['as']>>,
    body: { purpose: string; mimeType: string; originalName: string },
    bytes: Buffer,
  ) {
    const presign = await c.post('/files/presign', { ...body, sizeBytes: bytes.length });
    if (presign.status !== 200) return { presign };
    await storage.put(presign.body.key, bytes, body.mimeType); // the browser's PUT to the signed URL
    return { presign, confirm: await c.post('/files/confirm', { key: presign.body.key }) };
  }

  it('resizes a phone photo, makes a thumbnail, and records the file', async () => {
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const c = await t.as(att);
    const { presign, confirm } = await upload(
      c,
      { purpose: 'adjustment-photo', mimeType: 'image/jpeg', originalName: 'cracked bags.jpg' },
      await bigPhoto(),
    );
    expect(presign.body.uploadUrl).toMatch(/^memory:\/\/put\//);
    expect(confirm!.status).toBe(200);
    expect(confirm!.body).toMatchObject({
      mimeType: 'image/jpeg',
      purpose: 'adjustment-photo',
      uploadedById: att.id,
    });
    const stored = storage.objects.get(confirm!.body.key)!;
    expect((await sharp(stored.body).metadata()).width).toBe(1600);
    expect(storage.objects.has(confirm!.body.key.replace('.jpg', '.thumb.jpg'))).toBe(true);
    expect([...storage.objects.keys()].some((k) => k.endsWith('.upload'))).toBe(false); // temp object removed
  });

  it('rejects disallowed types and oversize files before any upload starts', async () => {
    const c = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    expect(
      (
        await c.post('/files/presign', {
          purpose: 'product-photo',
          mimeType: 'application/pdf',
          sizeBytes: 100,
          originalName: 'x.pdf',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await c.post('/files/presign', {
          purpose: 'product-photo',
          mimeType: 'image/jpeg',
          sizeBytes: 50 * 1024 * 1024,
          originalName: 'x.jpg',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await c.post('/files/presign', {
          purpose: 'unknown',
          mimeType: 'image/jpeg',
          sizeBytes: 100,
          originalName: 'x.jpg',
        })
      ).status,
    ).toBe(400);
  });

  it('refuses a "photo" that is not an image and a "PDF" that is not a PDF', async () => {
    const c = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    const fakePhoto = await upload(
      c,
      { purpose: 'product-photo', mimeType: 'image/jpeg', originalName: 'a.jpg' },
      Buffer.from('MZ not an image at all'),
    );
    expect(fakePhoto.confirm!.status).toBe(400);
    const fakePdf = await upload(
      c,
      { purpose: 'expense-receipt', mimeType: 'application/pdf', originalName: 'r.pdf' },
      Buffer.from('MZ\x90\x00 executable'),
    );
    expect(fakePdf.confirm!.status).toBe(400);
    const realPdf = await upload(
      c,
      { purpose: 'expense-receipt', mimeType: 'application/pdf', originalName: 'r.pdf' },
      Buffer.from('%PDF-1.4\n%%EOF'),
    );
    expect(realPdf.confirm!.status).toBe(200);
  });

  it('confirm needs a started upload, the same user, and a finished upload', async () => {
    const a = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    const b = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
    );
    expect(
      (await a.post('/files/confirm', { key: 'product-photo/2026/11/made-up.upload' })).status,
    ).toBe(404);

    const presign = await a.post('/files/presign', {
      purpose: 'product-photo',
      mimeType: 'image/jpeg',
      sizeBytes: 1000,
      originalName: 'p.jpg',
    });
    expect((await a.post('/files/confirm', { key: presign.body.key })).status).toBe(409); // never uploaded
    await storage.put(presign.body.key, await bigPhoto(), 'image/jpeg');
    expect((await b.post('/files/confirm', { key: presign.body.key })).status).toBe(403); // someone else's
    expect((await a.post('/files/confirm', { key: presign.body.key })).status).toBe(200);
    expect((await a.post('/files/confirm', { key: presign.body.key })).status).toBe(404); // single use
  });

  it('download access: product photos for anyone; receipts for the uploader and Ops/Admin only', async () => {
    const owner = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const other = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] });
    const farm = await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] });
    const ops = await t.createUser({ role: Role.OPS_MANAGER });
    const oc = await t.as(owner);

    const receipt = await upload(
      oc,
      { purpose: 'expense-receipt', mimeType: 'application/pdf', originalName: 'fuel.pdf' },
      Buffer.from('%PDF-1.4\n%%EOF'),
    );
    const photo = await upload(
      oc,
      { purpose: 'product-photo', mimeType: 'image/jpeg', originalName: 'p.jpg' },
      await bigPhoto(),
    );
    const rid = receipt.confirm!.body.id as string;
    const pid = photo.confirm!.body.id as string;

    expect((await oc.get(`/files/${rid}/url`)).status).toBe(200);
    expect((await (await t.as(ops)).get(`/files/${rid}/url`)).status).toBe(200);
    expect((await (await t.as(other)).get(`/files/${rid}/url`)).status).toBe(404);
    expect((await (await t.as(farm)).get(`/files/${rid}/url`)).status).toBe(404);
    expect((await (await t.as(farm)).get(`/files/${pid}/url`)).status).toBe(200);
    const thumb = await (await t.as(other)).get(`/files/${pid}/url?thumb=true`);
    expect(thumb.body.url).toContain('.thumb.jpg');
    expect(thumb.body.expiresInSeconds).toBe(300);
  });

  it('ADMIN-only documents (payslips) are closed to Ops and every download is audited', async () => {
    const admin = await t.createUser({ role: Role.ADMIN });
    const ac = await t.as(admin);
    const slip = await upload(
      ac,
      { purpose: 'payslip', mimeType: 'application/pdf', originalName: 'slip.pdf' },
      Buffer.from('%PDF-1.7\n%%EOF'),
    );
    const id = slip.confirm!.body.id as string;
    const ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    expect((await ops.get(`/files/${id}/url`)).status).toBe(404);
    expect((await ac.get(`/files/${id}/url`)).status).toBe(200);
    expect(
      await t.prisma.auditLog.count({
        where: { entityId: id, action: 'FILE_DOWNLOADED', actorId: admin.id },
      }),
    ).toBe(1);
  });

  it('anonymous callers cannot presign', async () => {
    expect((await t.http().post('/api/v1/files/presign')).status).toBeGreaterThanOrEqual(401);
  });
});
