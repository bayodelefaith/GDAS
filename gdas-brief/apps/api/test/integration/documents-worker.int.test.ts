import { randomBytes } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { NestFactory } from '@nestjs/core';
import type { INestApplicationContext } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QueueName, Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

/**
 * The whole path with nothing faked: the API queues a document, a real worker process module picks it off Redis,
 * renders it with Chromium and stores it in S3, and the signed link serves a PDF.
 */
describe('documents through the real worker', () => {
  let t: TestApp;
  let worker: INestApplicationContext | undefined;

  beforeAll(async () => {
    t = await startTestApp();
    // A clean queue: jobs from another test file sharing this Redis must not be picked up here.
    await t.app.get<Queue>(getQueueToken(QueueName.PDF)).obliterate({ force: true });
    const { WorkerModule } = await import('../../src/worker.module');
    worker = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
  });
  afterAll(async () => {
    await worker?.close();
    await t?.app
      .get<Queue>(getQueueToken(QueueName.PDF))
      .obliterate({ force: true })
      .catch(() => undefined);
    await t?.close();
  });

  it('API request → queue → worker renders → READY with a PDF that downloads', async () => {
    const cat = await locationId(t, 'LOC-CAT');
    const admin = await t.createUser({ role: Role.ADMIN });
    const att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    expect((await att.post('/shifts/open', { locationId: cat, openingFloat: '0' })).status).toBe(
      201,
    );

    const p = await mkProduct(t, { name: 'Worker test seed' });
    await t.prisma.productPrice.create({
      data: {
        productId: p.id,
        sellingPrice: '1500',
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        setById: admin.id,
      },
    });
    await t.prisma.$transaction((tx) =>
      t.app
        .get(InventoryService)
        .post(tx, {
          type: 'OPENING',
          productId: p.id,
          locationId: cat,
          qty: '5',
          unitCost: '1',
          refType: 'T',
          refId: 'seed',
          createdById: admin.id,
        }),
    );
    const s = await att.post('/sales', { locationId: cat });
    await att.put(`/sales/${s.body.id}/lines`, { lines: [{ productId: p.id, qty: '2' }] });
    const done = await att
      .post(`/sales/${s.body.id}/complete`, { payments: [{ method: 'CASH', amount: '3000' }] })
      .set('Idempotency-Key', `idem-${randomBytes(8).toString('hex')}`);
    expect(done.status, JSON.stringify(done.body)).toBe(201);

    const asked = await att.get(`/sales/${s.body.id}/receipt.pdf`);
    expect(asked.status).toBe(200);
    const id = asked.body.id as string;

    // poll like the browser does until the worker has finished
    let view: { status: string; url: string | null } = asked.body;
    const deadline = Date.now() + 150_000;
    while (view.status !== 'READY' && view.status !== 'FAILED' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1000));
      view = (await att.get(`/documents/${id}`)).body;
    }
    expect(view.status).toBe('READY');
    expect(view.url).toMatch(/^https?:\/\//);

    const res = await fetch(view.url!);
    expect(res.status).toBe(200);
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(1000);
    expect(
      (await t.prisma.sale.findUniqueOrThrow({ where: { id: s.body.id } })).receiptPdfFileId,
    ).toBeTruthy();
  }, 300_000);
});
