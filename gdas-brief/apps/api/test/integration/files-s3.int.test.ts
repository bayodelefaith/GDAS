import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { S3FileStorage } from '../../src/files/file-storage';
import { startTestApp, type TestApp } from '../helpers/harness';

/**
 * The real S3 adapter against a real S3-compatible server (RustFS here, S3 in production).
 * Locally set TEST_S3_ENDPOINT (for example http://localhost:9000) to use `docker compose up -d minio`;
 * otherwise a throwaway container is started (CI).
 */
describe('file storage against a real S3 server', () => {
  let container: StartedTestContainer | undefined;
  let endpoint: string;
  let bucket: string;
  let storage: S3FileStorage;
  let t: TestApp;
  const creds = { accessKeyId: 'minioadmin', secretAccessKey: 'minioadmin' };

  beforeAll(async () => {
    if (process.env.TEST_S3_ENDPOINT) endpoint = process.env.TEST_S3_ENDPOINT;
    else {
      container = await new GenericContainer('rustfs/rustfs:latest')
        .withEnvironment({
          RUSTFS_ACCESS_KEY: creds.accessKeyId,
          RUSTFS_SECRET_KEY: creds.secretAccessKey,
          RUSTFS_ADDRESS: ':9000',
        })
        .withExposedPorts(9000)
        .withWaitStrategy(Wait.forListeningPorts())
        .start();
      endpoint = `http://${container.getHost()}:${container.getMappedPort(9000)}`;
    }
    bucket = `gdas-test-${randomBytes(4).toString('hex')}`;
    const admin = new S3Client({
      region: 'us-east-1',
      endpoint,
      forcePathStyle: true,
      credentials: creds,
    });
    // The server may still be starting even though the port is open.
    for (let i = 0; i < 30; i++) {
      try {
        await admin.send(new CreateBucketCommand({ Bucket: bucket }));
        break;
      } catch (e) {
        if (i === 29) throw e;
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    const s3env = {
      S3_ENDPOINT: endpoint,
      S3_REGION: 'us-east-1',
      S3_BUCKET: bucket,
      S3_ACCESS_KEY_ID: creds.accessKeyId,
      S3_SECRET_ACCESS_KEY: creds.secretAccessKey,
      S3_FORCE_PATH_STYLE: 'true',
    };
    storage = new S3FileStorage({ ...s3env, S3_FORCE_PATH_STYLE: true });
    t = await startTestApp({ env: s3env }); // the app's default FileStorage is the real S3 adapter
  }, 180_000);

  afterAll(async () => {
    await t?.close();
    await container?.stop();
  });

  it('presigned upload, head, get, signed download and delete', async () => {
    const body = Buffer.from('hello from the browser');
    const put = await storage.presignPut('probe/one.txt', 'text/plain', body.length, 300);
    const res = await fetch(put.url, { method: 'PUT', headers: put.headers, body });
    expect(res.ok).toBe(true);

    expect(await storage.head('probe/one.txt')).toEqual({
      sizeBytes: body.length,
      contentType: 'text/plain',
    });
    expect((await storage.get('probe/one.txt')).toString()).toBe('hello from the browser');

    const url = await storage.presignGet('probe/one.txt', 60, 'my "report".txt');
    const dl = await fetch(url);
    expect(await dl.text()).toBe('hello from the browser');
    expect(dl.headers.get('content-disposition')).toContain('attachment');
    expect(dl.headers.get('content-disposition')).toContain('my _report_.txt'); // quotes cannot break out of the header

    await storage.delete('probe/one.txt');
    expect(await storage.head('probe/one.txt')).toBeNull();
  });

  it('an upload URL only works for the size and type it was signed for', async () => {
    const put = await storage.presignPut('probe/signed.bin', 'image/jpeg', 10, 300);
    const wrongSize = await fetch(put.url, {
      method: 'PUT',
      headers: put.headers,
      body: Buffer.alloc(11),
    });
    expect(wrongSize.ok).toBe(false);
    const wrongType = await fetch(put.url, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/html' },
      body: Buffer.alloc(10),
    });
    expect(wrongType.ok).toBe(false);
    expect(await storage.head('probe/signed.bin')).toBeNull();
  });

  it('stores a file from disk', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gdas-s3-'));
    const body = randomBytes(6 * 1024 * 1024); // larger than one read, so it really is streamed
    try {
      await writeFile(join(dir, 'big.zip'), body);
      await storage.putFile('probe/big.zip', join(dir, 'big.zip'), 'application/zip');
      expect((await storage.get('probe/big.zip')).equals(body)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('a download link expires', async () => {
    await storage.put('probe/expiring.txt', Buffer.from('x'), 'text/plain');
    const url = await storage.presignGet('probe/expiring.txt', 1);
    expect((await fetch(url)).ok).toBe(true);
    await new Promise((r) => setTimeout(r, 2500));
    expect((await fetch(url)).ok).toBe(false);
  }, 20_000);

  it('end to end through the API: presign, PUT to storage, confirm resizes, signed download returns the resized image', async () => {
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const c = await t.as(att);
    const big = await sharp({
      create: { width: 4000, height: 3000, channels: 3, background: '#2a6' },
    })
      .jpeg()
      .toBuffer();

    const presign = await c.post('/files/presign', {
      purpose: 'product-photo',
      mimeType: 'image/jpeg',
      sizeBytes: big.length,
      originalName: 'shelf.jpg',
    });
    expect(presign.status).toBe(200);
    const put = await fetch(presign.body.uploadUrl, {
      method: 'PUT',
      headers: presign.body.headers,
      body: big,
    });
    expect(put.ok).toBe(true);

    const confirm = await c.post('/files/confirm', { key: presign.body.key });
    expect(confirm.status).toBe(200);
    expect(confirm.body.sizeBytes).toBeLessThan(big.length);

    const link = await c.get(`/files/${confirm.body.id}/url`);
    const img = Buffer.from(await (await fetch(link.body.url)).arrayBuffer());
    expect((await sharp(img).metadata()).width).toBe(1600);
    const thumb = await c.get(`/files/${confirm.body.id}/url?thumb=true`);
    expect(
      (await sharp(Buffer.from(await (await fetch(thumb.body.url)).arrayBuffer())).metadata())
        .width,
    ).toBe(320);
    expect(await storage.head(presign.body.key)).toBeNull(); // the raw upload was removed after processing
  });

  it('rejects a confirm for something that was never uploaded to storage', async () => {
    const c = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    const presign = await c.post('/files/presign', {
      purpose: 'product-photo',
      mimeType: 'image/jpeg',
      sizeBytes: 1000,
      originalName: 'x.jpg',
    });
    expect((await c.post('/files/confirm', { key: presign.body.key })).status).toBe(409);
  });
});
