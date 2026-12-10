import { describe, expect, it } from 'vitest';
import { DEFAULT_LOGO } from './default-logo';
import { DocumentDataService } from './document-data.service';

/** The company header on receipts, POs, invoices and payslips: which logo is printed. */
function service(
  settings: Record<string, unknown>,
  file?: { mimeType: string; key: string },
  bytes?: Buffer,
) {
  const prisma = { fileObject: { findUnique: async () => file ?? null } };
  const settingsSvc = { get: async (k: string) => settings[k] ?? null };
  const storage = {
    get: async () => {
      if (!bytes) throw new Error('gone');
      return bytes;
    },
  };
  return new DocumentDataService(
    prisma as never,
    settingsSvc as never,
    {} as never,
    storage as never,
    {} as never,
  );
}

describe('the logo on documents', () => {
  it('is the GDAS logo when none has been uploaded', async () => {
    const c = await service({}).company();
    expect(c.logo).toBe(DEFAULT_LOGO);
    expect(DEFAULT_LOGO.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('is the uploaded logo when Settings has one', async () => {
    const c = await service(
      { 'company.logoFileId': 'f1' },
      { mimeType: 'image/png', key: 'k' },
      Buffer.from('abc'),
    ).company();
    expect(c.logo).toBe(`data:image/png;base64,${Buffer.from('abc').toString('base64')}`);
  });

  it('falls back to the GDAS logo when the uploaded file cannot be read', async () => {
    const c = await service(
      { 'company.logoFileId': 'f1' },
      { mimeType: 'image/png', key: 'k' },
    ).company();
    expect(c.logo).toBe(DEFAULT_LOGO);
  });
});
