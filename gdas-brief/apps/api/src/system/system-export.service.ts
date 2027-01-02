import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import archiver from 'archiver';
import { ErrorCode } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import { FILE_STORAGE, type FileStorage } from '../files/file-storage';
import { Prisma, type SystemExport } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { type BackupSection, sealBackup, writeBackupText } from './backup-file';
import { type Actor, BackupsService } from './backups.service';
import { writeWorkbooks } from './export-workbooks';

/** The Zip holds everything, readable, so it does not stay around: the Admin has a day to fetch it. */
const KEEP_MS = 24 * 60 * 60_000;
const LINK_SECONDS = 300;
const STALE_MS = 3 * 60 * 60_000;

/** The date in Lagos, for file names: 2027-01-02. */
const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

/**
 * "Download everything" (D46): one Zip with every record as Excel workbooks, every uploaded and made file, and an encrypted
 * copy of the database that can be put back. The Admin asks, the worker makes it, every other Admin is told, and it is
 * deleted after a day. Passwords, PINs, keys and bank numbers are not in the workbooks.
 */
@Injectable()
export class SystemExportService {
  private readonly logger = new Logger(SystemExportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly backups: BackupsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  private view(r: SystemExport) {
    const { storageKey, sizeBytes, ...rest } = r;
    return {
      ...rest,
      sizeBytes: sizeBytes === null ? null : Number(sizeBytes),
      available: r.status === 'READY' && !!storageKey && !!r.expiresAt && r.expiresAt > new Date(),
    };
  }

  async list() {
    const rows = await this.prisma.systemExport.findMany({
      orderBy: { createdAt: 'desc' },
      take: 5,
    });
    return { items: rows.map((r) => this.view(r)) };
  }

  async request(actor: Actor) {
    let row: SystemExport;
    try {
      row = await this.prisma.systemExport.create({
        data: { requestedById: actor.id, requestedByName: actor.name },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new AppError(ErrorCode.INVALID_STATE, 'A download is already being made.');
      throw e;
    }
    await this.audit.record({
      action: 'SYSTEM_EXPORT_REQUESTED',
      entityType: 'SystemExport',
      entityId: row.id,
      actorId: actor.id,
    });
    await this.tellOtherAdmins(actor, row.id);
    return this.view(row);
  }

  /** A copy of everything leaving the system is something every Admin should know about at the time. */
  private async tellOtherAdmins(actor: Actor, id: string): Promise<void> {
    const admins = await this.prisma.user.findMany({
      where: { role: 'ADMIN', status: 'ACTIVE', id: { not: actor.id } },
      select: { id: true },
    });
    const title = 'All GDAS data is being downloaded';
    const details = `${actor.name} asked for a download of all GDAS data: every record, including payroll and customers, and every file. If you did not expect this, speak to them and change the passwords of the Admin accounts.`;
    for (const a of admins) {
      try {
        await this.notifications.notify(a.id, 'alert.system_operation', {
          title,
          body: details,
          link: '/settings/backups',
          severity: 'WARNING',
          entityType: 'SystemExport',
          entityId: id,
          emailTemplate: 'alert.system_operation',
          emailVars: { title, details },
        });
      } catch (e) {
        this.logger.warn({ userId: a.id, err: (e as Error).message }, 'Could not send a notice');
      }
    }
  }

  async download(actor: Actor, id: string): Promise<{ url: string; expiresInSeconds: number }> {
    const row = await this.prisma.systemExport.findUnique({ where: { id } });
    if (!row) throw new AppError(ErrorCode.NOT_FOUND, 'Download not found.');
    if (!this.view(row).available)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This download is no longer there. Make a new one.',
      );
    await this.audit.record({
      action: 'SYSTEM_EXPORT_DOWNLOADED',
      entityType: 'SystemExport',
      entityId: id,
      actorId: actor.id,
    });
    const url = await this.storage.presignGet(
      row.storageKey!,
      LINK_SECONDS,
      `GDAS ${day(row.createdAt)}.zip`,
    );
    return { url, expiresInSeconds: LINK_SECONDS };
  }

  /** The worker: makes the one that was asked for, and deletes those whose day is over. */
  async runPending(): Promise<number> {
    await this.prisma.systemExport.updateMany({
      where: { status: 'RUNNING', startedAt: { lt: new Date(Date.now() - STALE_MS) } },
      data: { status: 'FAILED', error: 'Stopped before it finished.' },
    });
    for (const old of await this.prisma.systemExport.findMany({
      where: { storageKey: { not: null }, expiresAt: { lt: new Date() } },
    })) {
      await this.storage.delete(old.storageKey!);
      await this.prisma.systemExport.update({ where: { id: old.id }, data: { storageKey: null } });
    }
    const waiting = await this.prisma.systemExport.findMany({ where: { status: 'PENDING' } });
    for (const w of waiting) await this.make(w);
    return waiting.length;
  }

  private async make(row: SystemExport): Promise<void> {
    const claimed = await this.prisma.systemExport.updateMany({
      where: { id: row.id, status: 'PENDING' },
      data: { status: 'RUNNING', startedAt: new Date() },
    });
    if (claimed.count === 0) return;
    const dir = await mkdtemp(join(tmpdir(), 'gdas-export-'));
    try {
      const made = await this.build(dir, row);
      const key = `exports/${row.id}.zip`;
      await this.storage.putFile(key, made.path, 'application/zip');
      await this.prisma.systemExport.update({
        where: { id: row.id },
        data: {
          status: 'READY',
          storageKey: key,
          sizeBytes: BigInt((await stat(made.path)).size),
          rowCount: made.rows,
          fileCount: made.files,
          missingFiles: made.missing,
          readyAt: new Date(),
          expiresAt: new Date(Date.now() + KEEP_MS),
        },
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error({ id: row.id, err: message }, 'Download of everything failed');
      await this.prisma.systemExport.update({
        where: { id: row.id },
        data: { status: 'FAILED', error: message.slice(0, 500) },
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private async build(dir: string, row: SystemExport) {
    const now = new Date();
    const copy = await this.backups.snapshot();
    const rows = copy.sections.reduce((n, s) => n + s.rows.length, 0);
    const books = await writeWorkbooks(dir, copy.sections, await this.backups.tableFacts());

    const path = join(dir, 'everything.zip');
    const zip = archiver('zip', { zlib: { level: 6 } });
    const out = createWriteStream(path);
    const written = new Promise<void>((resolve, reject) => {
      out.on('close', resolve);
      out.on('error', reject);
      zip.on('error', reject);
    });
    written.catch(() => undefined); // reported where it is awaited, even if something else fails first
    zip.pipe(out);
    /** One thing at a time, so a large photo library never sits in memory at once. */
    const add = (name: string, body: Buffer | string, store = false) =>
      new Promise<void>((resolve, reject) => {
        zip.once('entry', () => resolve());
        zip.once('error', reject);
        zip.append(body, { name, store });
      });

    for (const b of books) zip.file(join(dir, b), { name: `Records/${b}` });
    const text = writeBackupText(
      { createdAt: now.toISOString(), schemaVersion: copy.schemaVersion },
      copy.sections,
    );
    zip.append(sealBackup(text, this.env.FIELD_ENCRYPTION_KEY), {
      name: `Restore copy/gdas-${day(now)}.gdasbk`,
    });

    const missing: string[] = [];
    let files = 0;
    for (const f of storedFiles(copy.sections)) {
      if (!(await this.storage.head(f.key))) {
        missing.push(`${f.name ?? f.key} (${f.key})`);
        continue;
      }
      // Photos and PDFs are already compressed.
      await add(`Files/${f.key}`, await this.storage.get(f.key), true);
      files++;
    }
    await add('READ ME.txt', readMe({ now, by: row.requestedByName, rows, files, missing, books }));
    await zip.finalize();
    await written;
    return { path, rows, files, missing: missing.length };
  }
}

/** Every file the records know about. Keys are made by GDAS, but a name that climbs out of the folder is never written. */
function storedFiles(sections: readonly BackupSection[]): { key: string; name: string | null }[] {
  const s = sections.find((x) => x.table === 'file_objects');
  if (!s) return [];
  const key = s.columns.indexOf('key');
  const name = s.columns.indexOf('originalName');
  return s.rows
    .map((r) => JSON.parse(r) as (string | null)[])
    .map((v) => ({ key: v[key]!, name: v[name] ?? null }))
    .filter((f) => !f.key.startsWith('/') && !f.key.split(/[\\/]/).includes('..'));
}

function readMe(x: {
  now: Date;
  by: string;
  rows: number;
  files: number;
  missing: string[];
  books: string[];
}): string {
  const when = x.now.toLocaleString('en-GB', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return [
    'GDAS: a copy of everything in the system',
    `Made on ${when} (Lagos time) for ${x.by}.`,
    '',
    'KEEP THIS SAFE. It holds customers, prices, costs, salaries and staff details that anyone who opens it can read.',
    '',
    `Records (${x.rows.toLocaleString('en-GB')} records)`,
    '  Excel workbooks, one sheet for each list in the system:',
    ...x.books.map((b) => `    ${b}`),
    '  Times are Lagos time. The columns marked "code" at the far right link the sheets to each other.',
    '  Passwords, PINs, the SMS key, payslip passwords and bank account numbers are left out on purpose.',
    '',
    `Files (${x.files.toLocaleString('en-GB')} files)`,
    '  Photos, receipts, LPOs, invoices, payslips and every other document, in the folders the system keeps them in.',
    '  The sheet "File objects" in the last workbook says what each one is and what it belongs to.',
    "  Payslips still need each person's own password.",
    ...(x.missing.length
      ? [
          '',
          'These files are in the records but could not be found in storage:',
          ...x.missing.map((m) => `  ${m}`),
        ]
      : []),
    '',
    'Restore copy',
    '  The whole database, encrypted, for putting the system back on a new server. It opens only with the',
    "  FIELD_ENCRYPTION_KEY from this system's server settings. Whoever runs the server will know what to do with it",
    '  (docs/17-contabo-vps-runbook.md).',
    '',
  ].join('\r\n');
}
