import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Role } from '@gdas/shared';
import { APP_ENV } from '../../src/config/app-config.module';
import type { Env } from '../../src/config/env';
import { MessageDeliveryService } from '../../src/notifications/message-delivery.service';
import { startTestApp, type TestApp } from '../helpers/harness';

type Client = Awaited<ReturnType<TestApp['as']>>;
const KEY = '123|abcdefghijklmnopWXYZ';

describe('SMS settings (D45)', () => {
  let t: TestApp;
  let admin: Client;
  let adminId: string;
  const sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] =
    [];

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    sent.length = 0;
  });
  afterAll(async () => {
    await t?.close();
  });

  const company = (status: number, answer: unknown) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: { headers?: Record<string, string>; body?: string }) => {
        sent.push({
          url,
          headers: init?.headers ?? {},
          body: init?.body ? JSON.parse(init.body) : {},
        });
        return { ok: status < 400, status, json: async () => answer };
      }),
    );
  const took = { status: 'success', code: 'BSNG-0000', data: { message_id: 'bs-1' } };
  const message = () =>
    t.prisma.outboundMessage.create({
      data: {
        channel: 'SMS',
        templateKey: 'customer.thank_you',
        templateVersion: 1,
        toAddress: '+2348031234567',
        body: 'You paid ₦500',
        attachmentFileIds: [],
      },
    });
  const deliver = (id: string) => t.app.get(MessageDeliveryService).deliver(id);

  it('is for the Admin only', async () => {
    for (const role of [
      Role.OPS_MANAGER,
      Role.SALES_MANAGER,
      Role.STORE_ATTENDANT,
      Role.SUPPLY_OFFICER,
      Role.FARM_MANAGER,
    ]) {
      const c = await t.as(await t.createUser({ role }));
      expect((await c.get('/sms-settings')).status, role).toBe(403);
      const body = { provider: 'BULKSMS_NIGERIA', senderId: 'GDAS', apiKey: KEY };
      expect((await c.put('/sms-settings', body)).status, role).toBe(403);
      expect((await c.delete('/sms-settings/active')).status, role).toBe(403);
      expect((await c.post('/sms-settings/test', { phone: '08031234567' })).status, role).toBe(403);
    }
    expect(await t.prisma.smsAccount.count()).toBe(0);
  });

  it('on the live system, texts are held back with a plain reason until a company is set up', async () => {
    const env = t.app.get<Env>(APP_ENV);
    const was = env.NODE_ENV;
    env.NODE_ENV = 'production';
    try {
      const m = await message();
      expect((await deliver(m.id)).kind).toBe('SUPPRESSED');
      const row = await t.prisma.outboundMessage.findUniqueOrThrow({ where: { id: m.id } });
      expect(row.lastError).toMatch(/not set up yet/);
    } finally {
      env.NODE_ENV = was;
    }
  });

  it('checks the details: a key the first time, and a sender ID the networks take', async () => {
    const put = (body: object) => admin.put('/sms-settings', body);
    expect((await put({ provider: 'BULKSMS_NIGERIA', senderId: 'GDAS' })).status).toBe(400);
    for (const senderId of ['GD', 'GREEN DEVELOPMENT', '12345', 'GDAS!'])
      expect(
        (await put({ provider: 'BULKSMS_NIGERIA', senderId, apiKey: KEY })).status,
        senderId,
      ).toBe(400);
    // The key must only ever go to Termii itself.
    const baseUrl = 'https://termii.com.example.net';
    expect((await put({ provider: 'TERMII', senderId: 'GDAS', apiKey: KEY, baseUrl })).status).toBe(
      400,
    );
  });

  it('saves the key encrypted, never shows or logs it, and sends through the company at once', async () => {
    const saved = await admin.put('/sms-settings', {
      provider: 'BULKSMS_NIGERIA',
      senderId: 'GDAS',
      apiKey: KEY,
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const view = (await admin.get('/sms-settings')).body;
    expect(view.active).toBe('BULKSMS_NIGERIA');
    expect(view.companies[0]).toMatchObject({
      name: 'BulkSMSNigeria',
      senderId: 'GDAS',
      keyEnding: 'WXYZ',
    });
    const row = await t.prisma.smsAccount.findFirstOrThrow();
    const logs = await t.prisma.auditLog.findMany({ where: { entityType: 'SmsAccount' } });
    expect(logs.map((l) => l.action)).toEqual(['SMS_ACCOUNT_SAVED']);
    for (const text of [
      JSON.stringify(view),
      JSON.stringify(saved.body),
      JSON.stringify(logs),
      row.apiKeyEnc,
    ])
      expect(text).not.toContain('abcdefghijklmnop');

    company(200, took);
    const m = await message();
    expect((await deliver(m.id)).kind).toBe('SENT');
    expect(sent[0]!.url).toBe('https://www.bulksmsnigeria.com/api/v2/sms');
    expect(sent[0]!.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(sent[0]!.body).toMatchObject({
      from: 'GDAS',
      to: '2348031234567',
      body: 'You paid N500',
    });
    expect(
      (await t.prisma.outboundMessage.findUniqueOrThrow({ where: { id: m.id } })).providerMessageId,
    ).toBe('bs-1');
  });

  it('a test text says at once whether the company took it, and stays in the message log', async () => {
    company(200, took);
    const ok = await admin.post('/sms-settings/test', { phone: '0803 123 4567' });
    expect(ok.body).toEqual({ ok: true, error: null });
    company(401, { status: 'error', error: { message: 'Invalid token' } });
    const bad = await admin.post('/sms-settings/test', { phone: '0803 123 4567' });
    expect(bad.status).toBe(200);
    expect(bad.body).toEqual({ ok: false, error: 'BulkSMSNigeria 401: Invalid token' });
    const rows = await t.prisma.outboundMessage.findMany({
      where: { templateKey: 'sms.test', userId: adminId },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows.map((r) => r.status)).toEqual(['SENT', 'FAILED']);

    const env = t.app.get<Env>(APP_ENV);
    env.SMS_ALLOWLIST = ['+2349990000000'];
    try {
      const held = await admin.post('/sms-settings/test', { phone: '08031234567' });
      expect(held.status).toBe(409);
    } finally {
      env.SMS_ALLOWLIST = [];
    }
  });

  it('changes company and back without typing the key again, one at a time, and turns texts off', async () => {
    const termii = {
      provider: 'TERMII',
      senderId: 'GDAS NG',
      apiKey: 'termii-key-1234',
      baseUrl: 'https://v3.api.termii.com',
    };
    expect((await admin.put('/sms-settings', termii)).body.active).toBe('TERMII');
    expect(await t.prisma.smsAccount.count({ where: { isActive: true } })).toBe(1);
    company(200, { code: 'ok', message_id: 't-1' });
    await deliver((await message()).id);
    expect(sent[0]!.url).toBe('https://v3.api.termii.com/api/sms/send');
    expect(sent[0]!.body).toMatchObject({ from: 'GDAS NG', api_key: 'termii-key-1234' });

    const back = await admin.put('/sms-settings', {
      provider: 'BULKSMS_NIGERIA',
      senderId: 'GDAS',
    });
    expect(back.body.active).toBe('BULKSMS_NIGERIA');
    company(200, took);
    await deliver((await message()).id);
    expect(sent[1]!.headers.Authorization).toBe(`Bearer ${KEY}`);

    expect((await admin.delete('/sms-settings/active')).body.active).toBeNull();
    expect(await t.prisma.smsAccount.count()).toBe(2); // the details are kept
  });
});
