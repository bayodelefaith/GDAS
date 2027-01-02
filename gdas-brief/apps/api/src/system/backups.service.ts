import { Inject, Injectable, Logger } from '@nestjs/common';
import { ErrorCode } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import { FILE_STORAGE, type FileStorage } from '../files/file-storage';
import type { BackupKind, BackupPoint, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import {
  type BackupSection,
  openBackup,
  readBackupText,
  sealBackup,
  writeBackupText,
} from './backup-file';
import type { TableFacts } from './export-workbooks';
import { SYSTEM_TABLES, ident } from './table-classes';

type Tx = Prisma.TransactionClient;
type Db = PrismaService | Tx;
export interface Actor {
  id: string;
  name: string;
}

/** Long enough for a large database; the default of five seconds is for ordinary requests. */
export const LONG_TX = { timeout: 30 * 60_000, maxWait: 60_000 } as const;
const FETCH = 2000;
const INSERT_BATCH = 1000;
/** A backup still "running" after this long was cut short (the worker stopped) and is marked failed. */
const STALE_MS = 3 * 60 * 60_000;

/**
 * Restore points (GDAS, 4 Dec 2026): a copy of every table, made by hand, every night and before any reset or restore,
 * encrypted and kept in file storage under `backups/`. Uploaded files (photos, PDFs) stay in storage and are not copied:
 * nothing ever deletes them, so a restored record still finds its file.
 */
@Injectable()
export class BackupsService {
  private readonly logger = new Logger(BackupsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    @Inject(APP_ENV) private readonly env: Env,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * A fingerprint of every data table's columns and their types. A restore point only goes back into a database with the
   * same fingerprint, so one made before a system update that changed the tables is refused instead of half restored.
   */
  async schemaVersion(db: Db = this.prisma): Promise<string> {
    const rows = await db.$queryRaw<{ v: string }[]>`
      SELECT md5(string_agg(
        table_name || '.' || column_name || ':' || udt_name || ':' || is_nullable, ','
        ORDER BY table_name, column_name)) AS v
      FROM information_schema.columns
      WHERE table_schema = 'public' AND NOT (table_name = ANY(${[...SYSTEM_TABLES]}::text[]))`;
    return rows[0]!.v;
  }

  /** Every table a backup copies: all of them except the system tables. */
  async dataTables(db: Db = this.prisma): Promise<string[]> {
    const rows = await db.$queryRaw<{ name: string }[]>`
      SELECT "tablename" AS name FROM "pg_tables" WHERE "schemaname" = 'public' ORDER BY "tablename"`;
    const system = new Set<string>(SYSTEM_TABLES);
    return rows.map((r) => r.name).filter((n) => !system.has(n));
  }

  /** Records a restore point to be made. The worker makes it (usually within the minute), or `make` does it now. */
  async request(kind: BackupKind, by: Actor | null, label?: string): Promise<BackupPoint> {
    const row = await this.prisma.backupPoint.create({
      data: {
        kind,
        label: label?.trim() || null,
        createdById: by?.id ?? null,
        createdByName: by?.name ?? null,
      },
    });
    if (kind === 'MANUAL')
      await this.audit.record({
        action: 'BACKUP_REQUESTED',
        entityType: 'BackupPoint',
        entityId: row.id,
        actorId: by?.id ?? null,
        after: { label: row.label },
      });
    return row;
  }

  /** Makes a restore point at once and returns it, ready or failed. */
  async makeNow(kind: BackupKind, by: Actor | null, label?: string): Promise<BackupPoint> {
    const row = await this.request(kind, by, label);
    return this.make(row.id);
  }

  /** Makes a restore point that was asked for. Doing nothing when someone else already took it. */
  async make(id: string): Promise<BackupPoint> {
    const claimed = await this.prisma.backupPoint.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'RUNNING', startedAt: new Date() },
    });
    if (claimed.count === 0) return this.prisma.backupPoint.findUniqueOrThrow({ where: { id } });
    try {
      const dump = await this.snapshot();
      const text = writeBackupText(
        { createdAt: new Date().toISOString(), schemaVersion: dump.schemaVersion },
        dump.sections,
      );
      const sealed = sealBackup(text, this.env.FIELD_ENCRYPTION_KEY);
      const key = `backups/${id}.gdasbk`;
      await this.storage.put(key, sealed, 'application/octet-stream');
      return await this.prisma.backupPoint.update({
        where: { id },
        data: {
          status: 'READY',
          storageKey: key,
          sizeBytes: sealed.length,
          tableCount: dump.sections.length,
          rowCount: dump.sections.reduce((n, s) => n + s.rows.length, 0),
          schemaVersion: dump.schemaVersion,
          readyAt: new Date(),
        },
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error({ id, err: message }, 'Restore point failed');
      return this.prisma.backupPoint.update({
        where: { id },
        data: { status: 'FAILED', error: message.slice(0, 500) },
      });
    }
  }

  /** Every data table at one moment, so the copy is consistent even while people keep working. */
  snapshot(): Promise<{ schemaVersion: string; sections: BackupSection[] }> {
    return this.prisma.$transaction(
      async (tx) => {
        const schemaVersion = await this.schemaVersion(tx);
        const sections: BackupSection[] = [];
        for (const table of await this.dataTables(tx)) {
          const columns = (await this.columns(tx, table)).map((c) => c.name);
          sections.push({ table, columns, rows: await this.readTable(tx, table, columns) });
        }
        return { schemaVersion, sections };
      },
      { ...LONG_TX, isolationLevel: 'RepeatableRead' },
    );
  }

  /** Each column's type, and the table each linking column points at, for showing a copy to a person. */
  async tableFacts(): Promise<TableFacts> {
    const types = await this.prisma.$queryRaw<{ c: string; type: string }[]>`
      SELECT k.relname || '.' || a.attname AS c, format_type(a.atttypid, a.atttypmod) AS type
      FROM pg_attribute a JOIN pg_class k ON k.oid = a.attrelid
      WHERE k.relkind = 'r' AND k.relnamespace = 'public'::regnamespace
        AND a.attnum > 0 AND NOT a.attisdropped`;
    const links = await this.prisma.$queryRaw<{ c: string; parent: string }[]>`
      SELECT k.relname || '.' || a.attname AS c, p.relname AS parent
      FROM pg_constraint f
      JOIN pg_class k ON k.oid = f.conrelid
      JOIN pg_class p ON p.oid = f.confrelid
      JOIN pg_attribute a ON a.attrelid = f.conrelid AND a.attnum = f.conkey[1]
      WHERE f.contype = 'f' AND cardinality(f.conkey) = 1 AND k.relnamespace = 'public'::regnamespace`;
    return {
      types: new Map(types.map((t) => [t.c, t.type])),
      links: new Map(links.map((l) => [l.c, l.parent])),
    };
  }

  /** A table's columns in order, with their exact types (an enum, numeric(18,2), text[] ...). */
  private columns(tx: Tx, table: string): Promise<{ name: string; type: string }[]> {
    return tx.$queryRaw<{ name: string; type: string }[]>`
      SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type
      FROM pg_attribute a
      WHERE a.attrelid = to_regclass(${`public.${ident(table)}`}) AND a.attnum > 0 AND NOT a.attisdropped
        AND a.attgenerated = ''
      ORDER BY a.attnum`;
  }

  /** Each row as a JSON array of the columns' own text forms, so every type comes back exactly. */
  private async readTable(tx: Tx, table: string, columns: string[]): Promise<string[]> {
    const rows: string[] = [];
    const cells = columns.map((c) => `${ident(c)}::text`).join(', ');
    await tx.$executeRawUnsafe(
      `DECLARE gdas_dump NO SCROLL CURSOR FOR SELECT to_json(ARRAY[${cells}]::text[])::text AS r FROM ${ident(table)}`,
    );
    for (;;) {
      const batch = await tx.$queryRawUnsafe<{ r: string }[]>(`FETCH ${FETCH} FROM gdas_dump`);
      for (const b of batch) rows.push(b.r);
      if (batch.length < FETCH) break;
    }
    await tx.$executeRawUnsafe('CLOSE gdas_dump');
    return rows;
  }

  /** Makes every restore point still waiting, and marks failed any that a stopped worker left half made. */
  async runPending(): Promise<number> {
    await this.prisma.backupPoint.updateMany({
      where: { status: 'RUNNING', startedAt: { lt: new Date(Date.now() - STALE_MS) } },
      data: { status: 'FAILED', error: 'Stopped before it finished.' },
    });
    const waiting = await this.prisma.backupPoint.findMany({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    for (const w of waiting) await this.make(w.id);
    return waiting.length;
  }

  async list() {
    const [rows, current] = await Promise.all([
      this.prisma.backupPoint.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }),
      this.schemaVersion(),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        label: r.label,
        status: r.status,
        sizeBytes: r.sizeBytes,
        tableCount: r.tableCount,
        rowCount: r.rowCount,
        createdAt: r.createdAt,
        readyAt: r.readyAt,
        createdByName: r.createdByName,
        error: r.error,
        // A restore point made before a system update has a different set of tables, so it cannot go back in.
        restorable: r.status === 'READY' && r.schemaVersion === current,
      })),
    };
  }

  async get(id: string): Promise<BackupPoint> {
    const row = await this.prisma.backupPoint.findUnique({ where: { id } });
    if (!row) throw new AppError(ErrorCode.NOT_FOUND, 'Restore point not found.');
    return row;
  }

  /** Refuses a restore point that is not ready or was made with a different set of tables. */
  async assertRestorable(id: string): Promise<BackupPoint> {
    const row = await this.get(id);
    if (row.status !== 'READY' || !row.storageKey)
      throw new AppError(ErrorCode.INVALID_STATE, 'That restore point is not ready.');
    if (row.schemaVersion !== (await this.schemaVersion()))
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'That restore point was made before a system update and cannot be restored into this version.',
      );
    return row;
  }

  async remove(actor: Actor, id: string): Promise<void> {
    const row = await this.get(id);
    const inUse = await this.prisma.systemOperation.count({
      where: { status: { in: ['SCHEDULED', 'RUNNING'] }, backupPointId: id },
    });
    if (inUse)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'A restore from this point is waiting. Cancel it first.',
      );
    if (row.status === 'RUNNING')
      throw new AppError(ErrorCode.INVALID_STATE, 'This restore point is still being made.');
    await this.deleteRow(row);
    await this.audit.record({
      action: 'BACKUP_DELETED',
      entityType: 'BackupPoint',
      entityId: id,
      actorId: actor.id,
      before: { kind: row.kind, label: row.label, createdAt: row.createdAt },
    });
  }

  private async deleteRow(row: BackupPoint): Promise<void> {
    if (row.storageKey) await this.storage.delete(row.storageKey);
    await this.prisma.backupPoint.delete({ where: { id: row.id } });
  }

  /** Keeps the newest nightly points (backups.keepNightly) and removes the older ones. */
  async pruneNightly(): Promise<number> {
    let keep = 30;
    try {
      keep = Math.max(1, await this.settings.getNumber('backups.keepNightly'));
    } catch {
      // the setting is missing in an old database: keep the default
    }
    const nightly = await this.prisma.backupPoint.findMany({
      where: { kind: 'NIGHTLY', status: { in: ['READY', 'FAILED'] } },
      orderBy: { createdAt: 'desc' },
    });
    const ready = nightly.filter((n) => n.status === 'READY');
    const drop = [
      ...ready.slice(keep),
      ...nightly.filter((n) => n.status === 'FAILED' && ready.length >= keep),
    ];
    for (const d of drop) {
      const inUse = await this.prisma.systemOperation.count({
        where: { status: { in: ['SCHEDULED', 'RUNNING'] }, backupPointId: d.id },
      });
      if (!inUse) await this.deleteRow(d);
    }
    return drop.length;
  }

  /** Reads a restore point from storage, checked and decrypted. */
  async load(id: string): Promise<{ schemaVersion: string; sections: BackupSection[] }> {
    const row = await this.assertRestorable(id);
    const text = openBackup(await this.storage.get(row.storageKey!), this.env.FIELD_ENCRYPTION_KEY);
    const { facts, sections } = readBackupText(text);
    return { schemaVersion: facts.schemaVersion, sections };
  }

  /**
   * Puts a restore point back, inside the caller's transaction: every table except the system tables is emptied and
   * refilled. The append-only guards are switched off only inside this transaction, and the foreign keys are checked
   * once at the end, so a failure leaves the database exactly as it was.
   */
  async restoreInTx(
    tx: Tx,
    backup: { schemaVersion: string; sections: BackupSection[] },
  ): Promise<{ tables: number; rows: number }> {
    if (backup.schemaVersion !== (await this.schemaVersion(tx)))
      throw new Error('The restore point does not match this version of the system.');
    const tables = await this.dataTables(tx);
    const present = new Set(tables);
    for (const s of backup.sections)
      if (!present.has(s.table))
        throw new Error(`The restore point has an unknown table ${s.table}.`);

    const fks = await tx.$queryRaw<{ tbl: string; name: string }[]>`
      SELECT c.relname AS tbl, con.conname AS name
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
      WHERE con.contype = 'f' AND NOT con.condeferrable`;
    const system = new Set<string>(SYSTEM_TABLES);
    const relaxed = fks.filter((f) => !system.has(f.tbl));
    for (const f of relaxed)
      await tx.$executeRawUnsafe(
        `ALTER TABLE ${ident(f.tbl)} ALTER CONSTRAINT ${ident(f.name)} DEFERRABLE INITIALLY DEFERRED`,
      );
    await tx.$executeRawUnsafe('SET CONSTRAINTS ALL DEFERRED');
    for (const t of tables)
      await tx.$executeRawUnsafe(`ALTER TABLE ${ident(t)} DISABLE TRIGGER USER`);
    await tx.$executeRawUnsafe(`TRUNCATE ${tables.map(ident).join(', ')}`);

    let rows = 0;
    for (const s of backup.sections) {
      if (s.rows.length === 0) continue;
      const types = new Map((await this.columns(tx, s.table)).map((c) => [c.name, c.type]));
      const names = s.columns.map(ident).join(', ');
      const casts = s.columns
        .map((c, i) => {
          const type = types.get(c);
          if (!type) throw new Error(`The restore point has an unknown column ${s.table}.${c}.`);
          return `(r->>${i})::${type}`;
        })
        .join(', ');
      for (let i = 0; i < s.rows.length; i += INSERT_BATCH) {
        const chunk = s.rows.slice(i, i + INSERT_BATCH);
        await tx.$executeRawUnsafe(
          `INSERT INTO ${ident(s.table)} (${names}) SELECT ${casts} FROM json_array_elements($1::json) AS r`,
          `[${chunk.join(',')}]`,
        );
        rows += chunk.length;
      }
    }

    await tx.$executeRawUnsafe('SET CONSTRAINTS ALL IMMEDIATE');
    for (const t of tables)
      await tx.$executeRawUnsafe(`ALTER TABLE ${ident(t)} ENABLE TRIGGER USER`);
    for (const f of relaxed)
      await tx.$executeRawUnsafe(
        `ALTER TABLE ${ident(f.tbl)} ALTER CONSTRAINT ${ident(f.name)} NOT DEFERRABLE`,
      );
    return { tables: backup.sections.length, rows };
  }
}
