import { Injectable } from '@nestjs/common';
import {
  DEFAULT_KPI_COLOURS,
  DEFAULT_KPI_RULES,
  DEFAULT_PART_WEIGHTS,
  DEFAULT_RATING_BANDS,
  ErrorCode,
  KPI_DEFINITIONS,
  type KpiColours,
  type KpiPartWeights,
  type KpiRule,
  type KpiRulesInput,
  type KpiTargetInput,
  type KpiTrial,
  type RatingBand,
  Role,
  businessDate,
  kpiMonthOf,
  startOfBusinessDay,
  type WorkingHours,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import type { AuthUser } from '../common/request-context';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

/** Everything a month is scored under. A copy is kept on each scorecard. */
export interface KpiRuleSet {
  partWeights: KpiPartWeights;
  rules: Record<string, KpiRule>;
  ratingBands: RatingBand[];
  colours: KpiColours;
  cashAllowedDifference: string;
  workingHours: WorkingHours;
  trial: KpiTrial;
  firstMonth: string;
  appealDays: number;
  /** Targets in force for the month, by `${kind}:${subjectId}`, value as a string. */
  targets: Record<string, string>;
}

const monthStart = (month: string) => startOfBusinessDay(`${month}-01`);

export function assertKpiAdmin(user: Pick<AuthUser, 'role'>): void {
  if (user.role !== Role.ADMIN)
    throw new AppError(ErrorCode.FORBIDDEN, 'KPI targets and rules are set by the Admin.');
}

/** The KPI rules and targets (D43): effective-dated settings and target rows, read as at the start of a month. */
@Injectable()
export class KpiRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  async forMonth(month: string): Promise<KpiRuleSet> {
    const at = monthStart(month);
    const get = async <T>(key: string, fallback: T): Promise<T> =>
      ((await this.settings.getRow(key, at))?.value as T | undefined) ?? fallback;
    const stored = await get<Record<string, KpiRule>>('kpi.rules', {});
    // A KPI added after the rules were last saved starts from its default.
    const rules: Record<string, KpiRule> = {};
    for (const d of KPI_DEFINITIONS) rules[d.key] = stored[d.key] ?? DEFAULT_KPI_RULES[d.key]!;
    return {
      partWeights: await get('kpi.partWeights', DEFAULT_PART_WEIGHTS),
      rules,
      ratingBands: await get('kpi.ratingBands', [...DEFAULT_RATING_BANDS]),
      colours: await get('kpi.colours', DEFAULT_KPI_COLOURS),
      cashAllowedDifference: String(await get('kpi.cashAllowedDifference', '2000.00')),
      workingHours: await get('kpi.workingHours', {
        days: [1, 2, 3, 4, 5, 6],
        start: '08:00',
        end: '17:00',
      }),
      trial: await get('kpi.trial', { from: '2027-01', months: 3 }),
      firstMonth: String(await get('kpi.firstMonth', '2027-01')),
      appealDays: Number(await get('kpi.appealDays', 14)),
      targets: await this.targetsFor(month),
    };
  }

  /** The latest target of each kind and subject from this month or before. */
  async targetsFor(month: string): Promise<Record<string, string>> {
    const rows = await this.prisma.kpiTarget.findMany({
      where: { fromMonth: { lte: month } },
      orderBy: { fromMonth: 'desc' },
    });
    const out: Record<string, string> = {};
    for (const r of rows) {
      const key = `${r.kind}:${r.subjectId}`;
      if (!(key in out)) out[key] = r.value.toString();
    }
    return out;
  }

  /** The rules for a month, the months they changed, and every target with its history. */
  async view(month: string) {
    const current = await this.forMonth(month);
    const changes = await this.prisma.setting.findMany({
      where: { key: { startsWith: 'kpi.' } },
      select: { key: true, effectiveFrom: true, note: true, updatedById: true, createdAt: true },
      orderBy: { effectiveFrom: 'desc' },
    });
    const targets = await this.prisma.kpiTarget.findMany({
      orderBy: [{ kind: 'asc' }, { fromMonth: 'desc' }],
    });
    const [stores, attendants, crops] = await Promise.all([
      this.prisma.location.findMany({
        where: { type: 'STORE', isActive: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.user.findMany({
        where: { role: Role.STORE_ATTENDANT, status: 'ACTIVE' },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.crop.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    ]);
    return {
      month,
      rules: current,
      definitions: KPI_DEFINITIONS,
      changedFrom: [...new Set(changes.map((c) => kpiMonthOf(businessDate(c.effectiveFrom))))],
      targets: targets.map((t) => ({
        id: t.id,
        kind: t.kind,
        subjectId: t.subjectId || null,
        fromMonth: t.fromMonth,
        value: t.value.toString(),
        note: t.note,
      })),
      subjects: { stores, attendants, crops },
    };
  }

  private assertNotPast(fromMonth: string): void {
    const now = kpiMonthOf(businessDate());
    if (fromMonth < now)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Changes start this month or later. Past scorecards keep the rules they were scored under.',
      );
  }

  async setRules(input: KpiRulesInput, user: AuthUser) {
    assertKpiAdmin(user);
    this.assertNotPast(input.fromMonth);
    const at = monthStart(input.fromMonth);
    const current = await this.forMonth(input.fromMonth);
    const note = input.note ?? `KPI rules from ${input.fromMonth}`;
    const writes: [string, unknown][] = [];
    if (input.partWeights) writes.push(['kpi.partWeights', input.partWeights]);
    if (input.rules) writes.push(['kpi.rules', { ...current.rules, ...input.rules }]);
    if (input.colours) writes.push(['kpi.colours', input.colours]);
    if (input.cashAllowedDifference)
      writes.push(['kpi.cashAllowedDifference', input.cashAllowedDifference]);
    if (input.workingHours) writes.push(['kpi.workingHours', input.workingHours]);
    if (input.trial) writes.push(['kpi.trial', input.trial]);
    if (input.appealDays) writes.push(['kpi.appealDays', input.appealDays]);
    if (!writes.length) throw new AppError(ErrorCode.VALIDATION_FAILED, 'Nothing to change.');
    // Each change is a new effective-dated row, audited by the settings service.
    for (const [key, value] of writes) await this.settings.set(key, value, at, user.id, note);
    return this.view(input.fromMonth);
  }

  async setTarget(input: KpiTargetInput, user: AuthUser) {
    assertKpiAdmin(user);
    this.assertNotPast(input.fromMonth);
    const subjectId = input.subjectId ?? '';
    if (input.kind === 'STORE_SALES') {
      const store = await this.prisma.location.findFirst({
        where: { id: subjectId, type: 'STORE' },
      });
      if (!store) throw new AppError(ErrorCode.NOT_FOUND, 'Store not found.');
    }
    if (input.kind === 'ATTENDANT_SALES') {
      const att = await this.prisma.user.findFirst({
        where: { id: subjectId, role: Role.STORE_ATTENDANT },
      });
      if (!att) throw new AppError(ErrorCode.NOT_FOUND, 'Store attendant not found.');
    }
    if (input.kind === 'EXPECTED_YIELD') {
      const crop = await this.prisma.crop.findUnique({ where: { id: subjectId } });
      if (!crop) throw new AppError(ErrorCode.NOT_FOUND, 'Crop not found.');
    }
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.kpiTarget.findUnique({
        where: {
          kind_subjectId_fromMonth: { kind: input.kind, subjectId, fromMonth: input.fromMonth },
        },
      });
      const row = await tx.kpiTarget.upsert({
        where: {
          kind_subjectId_fromMonth: { kind: input.kind, subjectId, fromMonth: input.fromMonth },
        },
        update: { value: input.value, setById: user.id, note: input.note ?? null },
        create: {
          kind: input.kind,
          subjectId,
          fromMonth: input.fromMonth,
          value: input.value,
          setById: user.id,
          note: input.note ?? null,
        },
      });
      await this.audit.record(
        {
          action: 'KPI_TARGET_SET',
          entityType: 'KpiTarget',
          entityId: row.id,
          before: before ? { value: before.value.toString() } : null,
          after: {
            kind: row.kind,
            subjectId: row.subjectId || null,
            fromMonth: row.fromMonth,
            value: row.value.toString(),
          },
          reason: input.note,
        },
        tx,
      );
      return {
        id: row.id,
        kind: row.kind,
        subjectId: row.subjectId || null,
        fromMonth: row.fromMonth,
        value: row.value.toString(),
      };
    });
  }
}
