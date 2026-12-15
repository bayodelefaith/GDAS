import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** qpdf could not make the file. The message never contains the password. */
export class PdfEncryptionError extends Error {}

/**
 * Encrypts a PDF with AES-256 so it opens only with `password` (docs/modules/payroll.md §4: payslips are encrypted with the
 * employee's payslip password). The password goes to qpdf in a job file (`--job-json-file`) that only this process can read,
 * not on the command line, so it never shows in a process list. The temporary folder is removed whatever happens.
 *
 * There is no fallback: if qpdf is missing or fails this throws, because a payslip must never go out unprotected.
 */
export async function encryptPdf(
  pdf: Buffer,
  password: string,
  qpdfPath = 'qpdf',
): Promise<Buffer> {
  if (password.length < 4) throw new PdfEncryptionError('The payslip password is too short.');
  if (/[\r\n]/.test(password))
    throw new PdfEncryptionError('The payslip password cannot contain a line break.');
  const dir = await mkdtemp(join(tmpdir(), 'gdas-qpdf-'));
  try {
    const input = join(dir, 'in.pdf');
    const output = join(dir, 'out.pdf');
    const job = join(dir, 'job.json');
    await writeFile(input, pdf, { mode: 0o600 });
    // The owner password is random, so only the employee's password opens the file for reading. A job file rather than an
    // @arguments file: the Ubuntu build of qpdf 12.3 did not expand @file and read it as the input file's name.
    const owner = randomBytes(24).toString('hex');
    const spec = {
      inputFile: input,
      outputFile: output,
      encrypt: { userPassword: password, ownerPassword: owner, '256bit': {} },
    };
    await writeFile(job, JSON.stringify(spec), { mode: 0o600 });
    try {
      await run(qpdfPath, [`--job-json-file=${job}`], { timeout: 30_000, windowsHide: true });
    } catch (e) {
      const err = e as NodeJS.ErrnoException & { stderr?: string };
      if (err.code === 'ENOENT')
        throw new PdfEncryptionError('qpdf is not installed, so the payslip cannot be protected.');
      // qpdf exits with 3 for warnings and still writes the file; anything else is a failure.
      if (!(
        typeof (e as { code?: unknown }).code === 'number' && (e as { code: number }).code === 3
      ))
        throw new PdfEncryptionError(
          `qpdf failed: ${(err.stderr ?? err.message).replaceAll(password, '***').slice(0, 300)}`,
        );
    }
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
