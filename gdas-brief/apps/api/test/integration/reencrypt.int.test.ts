import { randomBytes } from 'node:crypto';
import { generateSecret, generateSync } from 'otplib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { decryptField, encryptField } from '../../src/common/field-crypto';
import { COLUMNS, reencrypt } from '../../scripts/reencrypt-fields';
import { startTestApp, type TestApp } from '../helpers/harness';

describe('rotating FIELD_ENCRYPTION_KEY', () => {
  let t: TestApp;
  const newKey = () => `base64:${randomBytes(32).toString('base64')}`;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  const withSecret = async (secret: string, key: string) => {
    const u = await t.createUser({ role: Role.ADMIN });
    await t.prisma.user.update({
      where: { id: u.id },
      data: { totpSecretEnc: encryptField(secret, key), totpEnabled: true },
    });
    return u;
  };

  it('moves every secret to the new key, and two-step codes still work afterwards', async () => {
    const oldKey = t.env.FIELD_ENCRYPTION_KEY;
    const key2 = newKey();
    const secret = generateSecret();
    const u = await withSecret(secret, oldKey);

    const res = await reencrypt(t.prisma, oldKey, key2);
    try {
      expect(res.rewritten).toBeGreaterThanOrEqual(1);
      const row = await t.prisma.user.findUniqueOrThrow({ where: { id: u.id } });
      expect(decryptField(row.totpSecretEnc!, key2)).toBe(secret);
      expect(() => decryptField(row.totpSecretEnc!, oldKey)).toThrow();
      expect(generateSync({ secret: decryptField(row.totpSecretEnc!, key2) })).toMatch(/^\d{6}$/);
    } finally {
      // Always put the database back on the key the running app uses, so later tests are unaffected.
      await reencrypt(t.prisma, key2, oldKey);
    }
    const back = await t.prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(decryptField(back.totpSecretEnc!, oldKey)).toBe(secret);
  });

  it('covers every encrypted column in the database', async () => {
    const rows = await t.prisma.$queryRaw<{ c: string }[]>`
      SELECT table_name || '.' || column_name AS c FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name LIKE '%Enc'`;
    expect(COLUMNS.map((c) => c.join('.')).sort()).toEqual(rows.map((r) => r.c).sort());
  });

  it('moves the SMS key too', async () => {
    const oldKey = t.env.FIELD_ENCRYPTION_KEY;
    const key2 = newKey();
    await t.prisma.smsAccount.create({
      data: {
        provider: 'BULKSMS_NIGERIA',
        senderId: 'GDAS',
        apiKeyEnc: encryptField('the-sms-key', oldKey),
      },
    });
    await reencrypt(t.prisma, oldKey, key2);
    try {
      const row = await t.prisma.smsAccount.findFirstOrThrow();
      expect(decryptField(row.apiKeyEnc, key2)).toBe('the-sms-key');
    } finally {
      await reencrypt(t.prisma, key2, oldKey);
    }
  });

  it('a dry run checks every value and writes nothing', async () => {
    const oldKey = t.env.FIELD_ENCRYPTION_KEY;
    const u = await withSecret('DRYRUNSECRET234567', oldKey);
    const before = (await t.prisma.user.findUniqueOrThrow({ where: { id: u.id } })).totpSecretEnc;
    const res = await reencrypt(t.prisma, oldKey, newKey(), { dryRun: true });
    expect(res.checked).toBeGreaterThanOrEqual(1);
    expect(res.rewritten).toBe(0);
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: u.id } })).totpSecretEnc).toBe(
      before,
    );
  });

  it('all or nothing: one value that cannot be decrypted leaves every secret untouched', async () => {
    const oldKey = t.env.FIELD_ENCRYPTION_KEY;
    const good = await withSecret('GOODSECRET234567AB', oldKey);
    const bad = await t.createUser({ role: Role.ADMIN });
    await t.prisma.user.update({
      where: { id: bad.id },
      data: { totpSecretEnc: encryptField('x', newKey()) },
    }); // encrypted with some other key
    const before = (await t.prisma.user.findUniqueOrThrow({ where: { id: good.id } }))
      .totpSecretEnc;

    await expect(reencrypt(t.prisma, oldKey, newKey())).rejects.toThrow();
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: good.id } })).totpSecretEnc).toBe(
      before,
    );
    await t.prisma.user.update({
      where: { id: bad.id },
      data: { totpSecretEnc: null, totpEnabled: false },
    }); // clean up
  });

  it('refuses when the old and new keys are the same', async () => {
    const k = t.env.FIELD_ENCRYPTION_KEY;
    await expect(reencrypt(t.prisma, k, k)).rejects.toThrow(/same/);
  });
});
