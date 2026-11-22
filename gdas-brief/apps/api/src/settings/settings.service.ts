import { Injectable } from '@nestjs/common';
import { ErrorCode } from '@gdas/shared';
import { AuditService, type Db } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface SettingRow {
  key: string;
  value: unknown;
  effectiveFrom: Date;
  note: string | null;
}

/** Effective-dated settings (docs/04 §2, CLAUDE.md rule 9). Read = latest row with effectiveFrom <= asOf. */
@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getRow(
    key: string,
    asOf: Date = new Date(),
    db: Db = this.prisma,
  ): Promise<SettingRow | null> {
    const row = await db.setting.findFirst({
      where: { key, effectiveFrom: { lte: asOf } },
      orderBy: { effectiveFrom: 'desc' },
    });
    return row ? { key, value: row.value, effectiveFrom: row.effectiveFrom, note: row.note } : null;
  }

  /** Value as of `asOf`. Throws NOT_FOUND for an unknown key: a missing setting is a seed bug, not a default. */
  async get<T = unknown>(key: string, asOf?: Date, db?: Db): Promise<T> {
    const row = await this.getRow(key, asOf, db);
    if (!row) throw new AppError(ErrorCode.NOT_FOUND, `Setting ${key} is not defined.`);
    return row.value as T;
  }

  async getNumber(key: string, asOf?: Date, db?: Db): Promise<number> {
    return Number(await this.get<number | string>(key, asOf, db));
  }

  async getBoolean(key: string, asOf?: Date, db?: Db): Promise<boolean> {
    return (await this.get<boolean>(key, asOf, db)) === true;
  }

  /** Current value of every key (one row each). */
  async listCurrent(asOf: Date = new Date()): Promise<SettingRow[]> {
    const rows = await this.prisma.setting.findMany({
      where: { effectiveFrom: { lte: asOf } },
      orderBy: [{ key: 'asc' }, { effectiveFrom: 'desc' }],
    });
    const seen = new Set<string>();
    const out: SettingRow[] = [];
    for (const r of rows) {
      if (seen.has(r.key)) continue;
      seen.add(r.key);
      out.push({ key: r.key, value: r.value, effectiveFrom: r.effectiveFrom, note: r.note });
    }
    return out;
  }

  async history(key: string): Promise<SettingRow[]> {
    const rows = await this.prisma.setting.findMany({
      where: { key },
      orderBy: { effectiveFrom: 'desc' },
    });
    return rows.map((r) => ({ key, value: r.value, effectiveFrom: r.effectiveFrom, note: r.note }));
  }

  /**
   * Adds a new effective-dated row. Existing rows are never edited, so reports for past dates stay reproducible.
   * Only keys that already exist (seeded) can be set, which stops typos from creating dead settings.
   */
  async set(
    key: string,
    value: unknown,
    effectiveFrom: Date,
    updatedById: string,
    note?: string,
  ): Promise<SettingRow> {
    const known = await this.prisma.setting.findFirst({ where: { key }, select: { id: true } });
    if (!known) throw new AppError(ErrorCode.NOT_FOUND, `Setting ${key} is not defined.`);
    const before = await this.getRow(key);
    return this.prisma.$transaction(async (tx) => {
      const jsonValue = value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue);
      const row = await tx.setting.upsert({
        where: { key_effectiveFrom: { key, effectiveFrom } },
        update: { value: jsonValue, updatedById, note: note ?? null },
        create: { key, value: jsonValue, effectiveFrom, updatedById, note: note ?? null },
      });
      await this.audit.record(
        {
          action: 'SETTING_CHANGED',
          entityType: 'Setting',
          entityId: key,
          before: before?.value ?? null,
          after: { value, effectiveFrom },
          reason: note,
        },
        tx,
      );
      return { key, value: row.value, effectiveFrom: row.effectiveFrom, note: row.note };
    });
  }
}
