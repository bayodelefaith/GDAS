import { Injectable } from '@nestjs/common';
import {
  type BusinessDate,
  type CreateTaxRuleSetInput,
  ErrorCode,
  type TaxBand,
  type TaxRules,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

type Row = Prisma.TaxRuleSetGetPayload<object>;

const pct = (d: Prisma.Decimal) => d.toString();

/**
 * Tax rule sets (docs/05 §18, CLAUDE.md rule 9: rates are data). Each is effective from a date; the payroll uses the active one
 * with the latest date on or before the end of the period. The Admin edits them and records the accountant's sign-off. A set that
 * a run has used cannot be changed: a new one with a later date replaces it.
 */
@Injectable()
export class TaxRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  private view(r: Row, usedBy = 0) {
    return {
      ...r,
      effectiveFrom: dateToBd(r.effectiveFrom),
      rentReliefPct: pct(r.rentReliefPct),
      rentReliefCap: r.rentReliefCap.toString(),
      pensionEmployeePct: pct(r.pensionEmployeePct),
      pensionEmployerPct: pct(r.pensionEmployerPct),
      nhfPct: pct(r.nhfPct),
      nsitfEmployerPct: pct(r.nsitfEmployerPct),
      minimumWageAnnual: r.minimumWageAnnual.toString(),
      signedOff: Boolean(r.approvedNote),
      usedByRuns: usedBy,
    };
  }

  async list() {
    const rows = await this.prisma.taxRuleSet.findMany({ orderBy: { effectiveFrom: 'desc' } });
    const used = await this.prisma.payrollRun.groupBy({
      by: ['taxRuleSetId'],
      _count: true,
      where: { status: { not: 'CANCELLED' } },
    });
    const counts = new Map(used.map((u) => [u.taxRuleSetId, u._count]));
    return rows.map((r) => this.view(r, counts.get(r.id) ?? 0));
  }

  async create(input: CreateTaxRuleSetInput, user: AuthUser) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.taxRuleSet.create({
          data: {
            ...input,
            effectiveFrom: bdToDate(input.effectiveFrom),
            bands: input.bands as unknown as Prisma.InputJsonValue,
            createdById: user.id,
          },
        });
        await this.audit.record(
          {
            action: 'TAX_RULE_SET_CREATED',
            entityType: 'TaxRuleSet',
            entityId: row.id,
            actorId: user.id,
            before: null,
            after: input,
          },
          tx,
        );
        return this.view(row);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new AppError(
          ErrorCode.DUPLICATE,
          'A tax rule set with that name and date already exists.',
        );
      throw e;
    }
  }

  /** The Admin records that the figures were confirmed (who and when go in the note). */
  async signOff(id: string, note: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.taxRuleSet.findUnique({ where: { id } });
      if (!r) throw new AppError(ErrorCode.NOT_FOUND, 'Tax rule set not found.');
      const row = await tx.taxRuleSet.update({ where: { id }, data: { approvedNote: note } });
      await this.audit.record(
        {
          action: 'TAX_RULE_SET_SIGNED_OFF',
          entityType: 'TaxRuleSet',
          entityId: id,
          actorId: user.id,
          before: { approvedNote: r.approvedNote },
          after: { approvedNote: note },
        },
        tx,
      );
      return this.view(row);
    });
  }

  async setActive(id: string, isActive: boolean, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.taxRuleSet.findUnique({ where: { id } });
      if (!r) throw new AppError(ErrorCode.NOT_FOUND, 'Tax rule set not found.');
      if (!isActive) {
        const live = await tx.payrollRun.count({
          where: { taxRuleSetId: id, status: { in: ['DRAFT', 'IN_REVIEW'] } },
        });
        if (live > 0)
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'A run in progress is using this set. Cancel or finish it first.',
          );
      }
      const row = await tx.taxRuleSet.update({ where: { id }, data: { isActive } });
      await this.audit.record(
        {
          action: isActive ? 'TAX_RULE_SET_ACTIVATED' : 'TAX_RULE_SET_DEACTIVATED',
          entityType: 'TaxRuleSet',
          entityId: id,
          actorId: user.id,
          before: { isActive: r.isActive },
          after: { isActive },
        },
        tx,
      );
      return this.view(row);
    });
  }

  /** The set a run for a period uses, with the settings the calculation needs. */
  async activeFor(
    periodEnd: BusinessDate,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<{ id: string; signedOff: boolean; rules: TaxRules }> {
    const r = await db.taxRuleSet.findFirst({
      where: { isActive: true, effectiveFrom: { lte: bdToDate(periodEnd) } },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (!r)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'There is no active tax rule set for that period. Ask the Admin to add one.',
      );
    const workingDays = await this.settings
      .getNumber('payroll.workingDaysPerMonth', bdToDate(periodEnd), db)
      .catch(() => 22);
    return {
      id: r.id,
      signedOff: Boolean(r.approvedNote),
      rules: {
        bands: r.bands as unknown as TaxBand[],
        rentReliefPct: pct(r.rentReliefPct),
        rentReliefCap: r.rentReliefCap.toString(),
        pensionEmployeePct: pct(r.pensionEmployeePct),
        pensionEmployerPct: pct(r.pensionEmployerPct),
        pensionBase: r.pensionBase,
        nhfPct: pct(r.nhfPct),
        nhfBase: r.nhfBase,
        nsitfEmployerPct: pct(r.nsitfEmployerPct),
        minimumWageAnnual: r.minimumWageAnnual.toString(),
        exemptAtOrBelowMinimumWage: r.exemptAtOrBelowMinimumWage,
        weeklyMethod: r.weeklyMethod,
        workingDaysPerMonth: workingDays,
      },
    };
  }
}
