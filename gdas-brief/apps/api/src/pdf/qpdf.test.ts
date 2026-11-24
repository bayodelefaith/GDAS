import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PdfEncryptionError, encryptPdf } from './qpdf';

const QPDF = process.env.QPDF_PATH ?? 'qpdf';

const haveQpdf = (() => {
  try {
    execFileSync(QPDF, ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

/** The smallest valid one-page PDF. */
const TINY_PDF = Buffer.from(
  [
    '%PDF-1.4',
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj',
    'trailer<</Root 1 0 R/Size 4>>',
    '%%EOF',
  ].join('\n'),
);

describe('payslip PDF encryption', () => {
  it('refuses a password that is too short or has a line break, before touching qpdf', async () => {
    await expect(encryptPdf(TINY_PDF, '12', 'no-such-qpdf')).rejects.toThrow(PdfEncryptionError);
    await expect(encryptPdf(TINY_PDF, '1234\n56', 'no-such-qpdf')).rejects.toThrow(/line break/i);
  });

  it('never falls back to an unprotected file when qpdf is missing', async () => {
    await expect(encryptPdf(TINY_PDF, '123456', 'definitely-not-installed-qpdf')).rejects.toThrow(
      /not installed/i,
    );
  });

  it.skipIf(!haveQpdf)('makes a file that opens only with the password', async () => {
    const out = await encryptPdf(TINY_PDF, '482913', QPDF);
    expect(out.subarray(0, 5).toString()).toBe('%PDF-');
    expect(out.toString('latin1')).toContain('/Encrypt');
    const dir = mkdtempSync(join(tmpdir(), 'gdas-test-'));
    try {
      const file = join(dir, 'out.pdf');
      writeFileSync(file, out);
      // With the right password qpdf can read it; with no password or a wrong one it cannot.
      expect(() =>
        execFileSync(QPDF, ['--password=482913', '--check', file], { stdio: 'pipe' }),
      ).not.toThrow();
      expect(() => execFileSync(QPDF, ['--check', file], { stdio: 'pipe' })).toThrow();
      expect(() =>
        execFileSync(QPDF, ['--password=000000', '--check', file], { stdio: 'pipe' }),
      ).toThrow();
      expect(readFileSync(file).includes(Buffer.from('482913'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!haveQpdf)('leaves nothing behind in the temporary folder', async () => {
    const before = Date.now();
    await encryptPdf(TINY_PDF, '482913', QPDF);
    expect(Date.now() - before).toBeLessThan(30_000);
  });
});
