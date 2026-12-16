import { Injectable } from '@nestjs/common';
import {
  addBusinessDays,
  addWorkingDays,
  type BusinessDate,
  dec,
  endOfBusinessDay,
  formatBusinessDate,
  formatNaira,
  kpiMonthRange,
  median,
  previousKpiMonth,
  startOfBusinessDay,
  workingHoursBetween,
  type WorkingHours,
} from '@gdas/shared';
import { bdToDate, dateToBd } from '../common/business-date';
import { FinanceFiguresService } from '../finance/finance-figures.service';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** One record behind a KPI, so a score can be explained (KPI proposal, "Ground rules"). */
export interface KpiEvidence {
  label: string;
  detail?: string;
  /** Counted for (true) or against (false) the KPI; left out when it is only information. */
  ok?: boolean;
}

/**
 * What a KPI measured this month. A null value means there was nothing to measure (no deliveries, no target set): the KPI is
 * left out and the others in its part share its weight.
 */
export interface Measured {
  value: number | null;
  /** The value in words, money included where the KPI is about money. */
  display: string;
  /** The same without naira amounts, for a viewer who may not see that kind of money. */
  plain?: string;
  /** Why the KPI was left out, or anything else the reader should know. */
  note?: string;
  /** The target in words, for KPIs compared with a target the Admin sets. */
  target?: string;
  /** For a month-on-month KPI: last month's value. */
  previous?: number | null;
  evidence: KpiEvidence[];
}

export interface KpiPerson {
  kpiRole: string;
  userId?: string;
  employeeId?: string;
  name: string;
  unitId?: string | null;
  unitType?: string | null;
  locationIds: string[];
  /** Store locations (attendants, the Sales Manager). */
  storeIds: string[];
  /** Farms they manage. */
  farmIds: string[];
}

export interface MeasureContext {
  month: string;
  from: BusinessDate;
  to: BusinessDate;
  /** The last day counted: the month end, or today while the month is running. */
  upTo: BusinessDate;
  today: BusinessDate;
  start: Date;
  /** Exclusive end of the counted days. */
  end: Date;
  cashAllowed: string;
  workingHours: WorkingHours;
  /** Targets in force for the month, by `${kind}:${subjectId}`. */
  targets: Map<string, string>;
}

export function measureContext(
  month: string,
  today: BusinessDate,
  rules: Pick<MeasureContext, 'cashAllowed' | 'workingHours' | 'targets'>,
): MeasureContext {
  const { from, to } = kpiMonthRange(month);
  const upTo = today < to ? today : to;
  return {
    month,
    from,
    to,
    upTo,
    today,
    start: startOfBusinessDay(from),
    end: endOfBusinessDay(upTo < from ? from : upTo),
    ...rules,
  };
}

const MAX_EVIDENCE = 60;
const pct = (ok: number, all: number) =>
  all ? dec(ok).times(100).div(all).toDecimalPlaces(1).toNumber() : null;
const day = (d: Date) => formatBusinessDate(dateToBd(d));
const cap = (items: KpiEvidence[]): KpiEvidence[] =>
  items.length > MAX_EVIDENCE
    ? [...items.slice(0, MAX_EVIDENCE), { label: `and ${items.length - MAX_EVIDENCE} more` }]
    : items;

/** "1 delivery", "2 deliveries": nouns are given in the plural. */
export const plural = (n: number, nouns: string) =>
  n === 1 ? nouns.replace(/ies$/, 'y').replace(/(?<!s)s$/, '') : nouns;

/** "x of y" with the share, the usual shape of a percentage KPI. */
function share(
  ok: number,
  all: number,
  noun: string,
  none: string,
  evidence: KpiEvidence[],
): Measured {
  const value = pct(ok, all);
  return value === null
    ? { value: null, display: '—', note: none, evidence: [] }
    : {
        value,
        display: `${ok} of ${all} ${plural(all, noun)} (${value}%)`,
        evidence: cap(evidence),
      };
}

type Money = Prisma.Decimal | string | number | null | undefined;
const m = (v: Money) => dec((v ?? 0).toString());

/**
 * Works out each KPI from the records people already make (KPI proposal, decision D43). Nothing here is typed in by the
 * person scored. Each function returns the value, the target where there is one, and the records behind it.
 */
@Injectable()
export class KpiMeasuresService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly finance: FinanceFiguresService,
  ) {}

  async measure(key: string, p: KpiPerson, c: MeasureContext): Promise<Measured> {
    switch (key) {
      case 'att.cashAccuracy':
        return this.cashAccuracy(p, c);
      case 'att.shiftDiscipline':
        return this.shiftDiscipline(p, c);
      case 'att.voids':
        return this.voids(p, c);
      case 'att.followUps':
        return this.followUps(p, c);
      case 'att.sales':
        return this.attendantSales(p, c);
      case 'att.advisoryQuality':
        return this.advisoryQuality(p, c);
      case 'att.farmerFeedback':
        return this.farmerFeedback(p, c);
      case 'sm.countAccuracy':
        return this.countAccuracy(p, c);
      case 'sm.approvalSpeed':
      case 'ops.approvalSpeed':
        return this.approvalSpeed(p, c);
      case 'sm.shrinkage':
        return this.shrinkage(p, c);
      case 'sm.storeSales':
        return this.storeSales(p, c);
      case 'sm.grossMargin':
        return this.grossMargin(p, c);
      case 'sm.stockOuts':
        return this.stockOuts(p, c);
      case 'sm.overdue':
        return this.overdue(p, c);
      case 'ops.payrollOnTime':
        return this.payrollOnTime(c);
      case 'ops.expenses':
        return this.expensesRecorded(c);
      case 'ops.groupSales':
        return this.groupSales(c);
      case 'ops.poOnTime':
        return this.poOnTime(c);
      case 'fm.recordsOnTime':
        return this.recordsOnTime(p, c);
      case 'fm.receipts':
        return this.receipts(p, c);
      case 'fm.attendance':
        return this.attendanceSentIn(p, c);
      case 'fm.tasksOnTime':
        return this.tasksOnTime(p, c);
      case 'fm.harvestOnTime':
        return this.harvestOnTime(p, c);
      case 'fm.yield':
        return this.yieldAgainstExpected(p, c);
      case 'so.proofOfDelivery':
        return this.proofOfDelivery(p, c);
      case 'so.refused':
        return this.refused(p, c);
      case 'so.deliveryOnTime':
        return this.deliveryOnTime(c);
      case 'so.invoicing':
        return this.invoicing(c);
      case 'na.attendance':
        return this.workerAttendance(p, c);
      default:
        return { value: null, display: '—', note: 'Not measured from records.', evidence: [] };
    }
  }

  // ------------------------------------------------------------------------------------ store attendant

  private closedShifts(p: KpiPerson, c: MeasureContext) {
    return this.prisma.shift.findMany({
      where: {
        userId: p.userId,
        closedAt: { not: null },
        businessDate: { gte: bdToDate(c.from), lte: bdToDate(c.upTo) },
      },
      select: {
        businessDate: true,
        closedAt: true,
        variance: true,
        forceClosedById: true,
        location: { select: { name: true } },
      },
      orderBy: { businessDate: 'asc' },
    });
  }

  private async cashAccuracy(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    const shifts = await this.closedShifts(p, c);
    const allowed = m(c.cashAllowed);
    const rows = shifts.map((s) => {
      const off = m(s.variance).abs();
      const ok = s.variance !== null && off.lte(allowed);
      return {
        ok,
        label: `${day(s.businessDate)}, ${s.location.name}`,
        detail: off.isZero() ? 'Cash balanced' : `Off by ${formatNaira(off)}`,
      };
    });
    const out = share(
      rows.filter((r) => r.ok).length,
      rows.length,
      'shifts',
      'No closed shifts this month.',
      rows,
    );
    return { ...out, target: `Within ${formatNaira(allowed)} of expected cash` };
  }

  private async shiftDiscipline(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    const shifts = await this.closedShifts(p, c);
    const rows = shifts.map((s) => {
      const forced = Boolean(s.forceClosedById);
      const sameDay = dateToBd(s.closedAt!) === dateToBd(s.businessDate);
      return {
        ok: !forced && sameDay,
        label: `${day(s.businessDate)}, ${s.location.name}`,
        detail: forced
          ? 'Closed by a manager'
          : sameDay
            ? 'Closed the same day'
            : `Closed on ${day(s.closedAt!)}`,
      };
    });
    return share(
      rows.filter((r) => r.ok).length,
      rows.length,
      'shifts',
      'No closed shifts this month.',
      rows,
    );
  }

  private async voids(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    const inMonth = { gte: c.start, lt: c.end };
    const [sales, voided, reprints] = await Promise.all([
      this.prisma.sale.count({
        where: {
          cashierId: p.userId,
          status: { in: ['COMPLETED', 'VOIDED'] },
          completedAt: inMonth,
        },
      }),
      this.prisma.sale.findMany({
        where: { cashierId: p.userId, status: 'VOIDED', voidedAt: inMonth },
        select: { number: true, voidedAt: true, voidReason: true },
      }),
      this.prisma.receiptReprint.findMany({
        where: { byId: p.userId, at: inMonth },
        select: { at: true, reason: true, sale: { select: { number: true } } },
      }),
    ]);
    if (!sales) return { value: null, display: '—', note: 'No sales this month.', evidence: [] };
    const count = voided.length + reprints.length;
    const value = dec(count).times(100).div(sales).toDecimalPlaces(1).toNumber();
    const evidence: KpiEvidence[] = [
      ...voided.map((v) => ({
        label: `Voided sale ${v.number ?? ''} on ${day(v.voidedAt!)}`.replace('  ', ' '),
        detail: v.voidReason ?? undefined,
        ok: false,
      })),
      ...reprints.map((r) => ({
        label: `Reprinted receipt ${r.sale.number ?? ''} on ${day(r.at)}`.replace('  ', ' '),
        detail: r.reason,
        ok: false,
      })),
    ];
    return {
      value,
      display: `${count} in ${sales} ${plural(sales, 'sales')} (${value} per 100)`,
      evidence: cap(evidence),
    };
  }

  private async followUps(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    const rows = await this.prisma.followUp.findMany({
      where: {
        dueDate: { gte: bdToDate(c.from), lte: bdToDate(c.upTo) },
        prescription: { consultation: { advisorId: p.userId } },
      },
      select: {
        dueDate: true,
        status: true,
        recordedAt: true,
        prescription: { select: { number: true } },
      },
      orderBy: { dueDate: 'asc' },
    });
    const items: KpiEvidence[] = [];
    for (const f of rows) {
      const due = dateToBd(f.dueDate);
      const recorded = f.status !== 'DUE' && f.recordedAt ? dateToBd(f.recordedAt) : null;
      if (!recorded && due >= c.today) continue; // not late yet
      const ok = recorded !== null && recorded <= due;
      items.push({
        ok,
        label: `Follow-up on ${f.prescription.number ?? 'a prescription'}, due ${formatBusinessDate(due)}`,
        detail: recorded ? `Recorded ${formatBusinessDate(recorded)}` : 'Not recorded',
      });
    }
    return share(
      items.filter((i) => i.ok).length,
      items.length,
      'follow-ups',
      'No follow-ups were due this month.',
      items,
    );
  }

  /** Completed sales less completed returns, at the given stores or by one cashier. */
  private async netSales(c: MeasureContext, where: { cashierId?: string; locationIds?: string[] }) {
    const range = { gte: bdToDate(c.from), lte: bdToDate(c.upTo) };
    const [sales, returns] = await Promise.all([
      this.prisma.sale.aggregate({
        _sum: { total: true },
        where: {
          status: 'COMPLETED',
          businessDate: range,
          ...(where.cashierId ? { cashierId: where.cashierId } : {}),
          ...(where.locationIds ? { locationId: { in: where.locationIds } } : {}),
        },
      }),
      this.prisma.saleReturn.aggregate({
        _sum: { refundAmount: true },
        where: {
          status: 'COMPLETED',
          businessDate: range,
          ...(where.cashierId ? { sale: { cashierId: where.cashierId } } : {}),
          ...(where.locationIds ? { locationId: { in: where.locationIds } } : {}),
        },
      }),
    ]);
    return m(sales._sum.total).minus(m(returns._sum.refundAmount));
  }

  private vsTarget(
    actual: Prisma.Decimal | ReturnType<typeof dec>,
    target: string | undefined,
    what: string,
  ): Measured {
    if (!target)
      return {
        value: null,
        display: '—',
        note: `No ${what} target set by the Admin yet.`,
        evidence: [],
      };
    const t = m(target);
    const value = dec(actual.toString()).times(100).div(t).toDecimalPlaces(1).toNumber();
    return {
      value,
      display: `${formatNaira(actual.toString())} of ${formatNaira(t)} (${value}%)`,
      plain: `${value}% of target`,
      target: formatNaira(t),
      evidence: [],
    };
  }

  private async attendantSales(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    const actual = await this.netSales(c, { cashierId: p.userId });
    const out = this.vsTarget(actual, c.targets.get(`ATTENDANT_SALES:${p.userId}`), 'sales');
    return c.upTo < c.to && out.value !== null
      ? { ...out, note: 'The month so far, against the whole month.' }
      : out;
  }

  private async advisoryQuality(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    const rows = await this.prisma.consultation.findMany({
      where: {
        advisorId: p.userId,
        createdAt: { gte: c.start, lt: c.end },
        status: { in: ['PRESCRIBED', 'CLOSED_NO_PRESCRIPTION'] },
      },
      select: { number: true, confirmedProblemId: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    const items = rows.map((r) => ({
      ok: Boolean(r.confirmedProblemId),
      label: `${r.number}, ${day(r.createdAt)}`,
      detail: r.confirmedProblemId ? 'Problem confirmed' : 'No problem confirmed',
    }));
    return share(
      items.filter((i) => i.ok).length,
      items.length,
      'consultations',
      'No consultations finished this month.',
      items,
    );
  }

  private async farmerFeedback(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    const rows = await this.prisma.followUp.findMany({
      where: {
        recordedAt: { gte: c.start, lt: c.end },
        outcome: { not: 'NOT_RECORDED' },
        prescription: { consultation: { advisorId: p.userId } },
      },
      select: { outcome: true, recordedAt: true, prescription: { select: { number: true } } },
    });
    const words: Record<string, string> = {
      RESOLVED: 'Solved',
      IMPROVED: 'Better',
      NO_CHANGE: 'No change',
      WORSE: 'Worse',
    };
    const items = rows.map((r) => ({
      ok: r.outcome === 'RESOLVED' || r.outcome === 'IMPROVED',
      label: `${r.prescription.number ?? 'Prescription'}, ${day(r.recordedAt!)}`,
      detail: words[r.outcome] ?? r.outcome,
    }));
    return share(
      items.filter((i) => i.ok).length,
      items.length,
      'follow-ups',
      'No farmer feedback recorded this month.',
      items,
    );
  }

  // ------------------------------------------------------------------------------------ Sales Manager

  private async countAccuracy(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    if (!p.storeIds.length)
      return { value: null, display: '—', note: 'No stores assigned.', evidence: [] };
    const counts = await this.prisma.stockCount.findMany({
      where: {
        locationId: { in: p.storeIds },
        status: 'APPROVED',
        approvedAt: { gte: c.start, lt: c.end },
      },
      select: {
        number: true,
        locationId: true,
        lines: {
          where: { countedQty: { not: null } },
          select: { productId: true, expectedQty: true, varianceQty: true },
        },
      },
    });
    const lines = counts.flatMap((x) => x.lines.map((l) => ({ ...l, locationId: x.locationId })));
    if (!lines.length)
      return {
        value: null,
        display: '—',
        note: 'No stock counts approved this month.',
        evidence: [],
      };
    const balances = await this.prisma.stockBalance.findMany({
      where: {
        locationId: { in: p.storeIds },
        productId: { in: [...new Set(lines.map((l) => l.productId))] },
      },
      select: { productId: true, locationId: true, avgCost: true },
    });
    const cost = new Map(balances.map((b) => [`${b.productId}:${b.locationId}`, m(b.avgCost)]));
    let all = dec(0);
    let matched = dec(0);
    for (const l of lines) {
      const v = m(l.expectedQty)
        .abs()
        .times(cost.get(`${l.productId}:${l.locationId}`) ?? dec(0));
      all = all.plus(v);
      if (m(l.varianceQty).isZero()) matched = matched.plus(v);
    }
    const matchedLines = lines.filter((l) => m(l.varianceQty).isZero()).length;
    // With no cost on record, fall back to counting lines.
    const value = all.isZero()
      ? pct(matchedLines, lines.length)!
      : matched.times(100).div(all).toDecimalPlaces(1).toNumber();
    return {
      value,
      display: `${value}% by value (${matchedLines} of ${lines.length} lines matched)`,
      plain: `${matchedLines} of ${lines.length} lines matched`,
      evidence: cap(
        counts.map((x) => {
          const ok = x.lines.filter((l) => m(l.varianceQty).isZero()).length;
          return {
            label: `Count ${x.number}`,
            detail: `${ok} of ${x.lines.length} lines matched`,
            ok: ok === x.lines.length,
          };
        }),
      ),
    };
  }

  private async approvalSpeed(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    const rows = await this.prisma.approvalRequest.findMany({
      where: {
        decidedById: p.userId,
        decidedAt: { gte: c.start, lt: c.end },
        status: { in: ['APPROVED', 'REJECTED'] },
        requestedById: { not: p.userId },
      },
      select: { createdAt: true, decidedAt: true, payload: true, status: true },
      orderBy: { decidedAt: 'asc' },
    });
    if (!rows.length)
      return { value: null, display: '—', note: 'No requests decided this month.', evidence: [] };
    const hours = rows.map((r) => workingHoursBetween(r.createdAt, r.decidedAt!, c.workingHours));
    const value = dec(String(median(hours)!))
      .toDecimalPlaces(1)
      .toNumber();
    return {
      value,
      display: `${value} working hours, typically (${rows.length} decisions)`,
      evidence: cap(
        rows.map((r, i) => ({
          label: String((r.payload as { summary?: string } | null)?.summary ?? 'Request'),
          detail: `${r.status === 'APPROVED' ? 'Approved' : 'Rejected'} after ${hours[i]} working hours`,
        })),
      ),
    };
  }

  private async shrinkage(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    if (!p.storeIds.length)
      return { value: null, display: '—', note: 'No stores assigned.', evidence: [] };
    const sales = await this.netSales(c, { locationIds: p.storeIds });
    if (sales.lte(0))
      return { value: null, display: '—', note: 'No store sales this month.', evidence: [] };
    const moves = await this.prisma.stockMovement.groupBy({
      by: ['type'],
      _sum: { totalCost: true },
      where: {
        locationId: { in: p.storeIds },
        businessDate: { gte: bdToDate(c.from), lte: bdToDate(c.upTo) },
        type: {
          in: ['WASTE', 'EXPIRY_WRITE_OFF', 'DAMAGE_WRITE_OFF', 'ADJUSTMENT_OUT', 'ADJUSTMENT_IN'],
        },
      },
    });
    let lost = dec(0);
    const words: Record<string, string> = {
      WASTE: 'Waste',
      EXPIRY_WRITE_OFF: 'Expired',
      DAMAGE_WRITE_OFF: 'Damaged',
      ADJUSTMENT_OUT: 'Adjusted down',
      ADJUSTMENT_IN: 'Adjusted up (found)',
    };
    const evidence: KpiEvidence[] = [];
    for (const row of moves) {
      const v = m(row._sum.totalCost).abs();
      lost = row.type === 'ADJUSTMENT_IN' ? lost.minus(v) : lost.plus(v);
      evidence.push({ label: words[row.type] ?? row.type, detail: formatNaira(v) });
    }
    if (lost.isNegative()) lost = dec(0);
    const value = lost.times(100).div(sales).toDecimalPlaces(2).toNumber();
    return {
      value,
      display: `${formatNaira(lost)} lost on ${formatNaira(sales)} of sales (${value}%)`,
      plain: `${value}% of sales`,
      evidence,
    };
  }

  private async storeSales(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    if (!p.storeIds.length)
      return { value: null, display: '—', note: 'No stores assigned.', evidence: [] };
    const stores = await this.prisma.location.findMany({
      where: { id: { in: p.storeIds } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    const missing = stores.filter((s) => !c.targets.get(`STORE_SALES:${s.id}`));
    if (missing.length)
      return {
        value: null,
        display: '—',
        note: `No sales target set yet for ${missing.map((s) => s.name).join(' and ')}.`,
        evidence: [],
      };
    let actual = dec(0);
    let target = dec(0);
    const evidence: KpiEvidence[] = [];
    for (const s of stores) {
      const a = await this.netSales(c, { locationIds: [s.id] });
      const t = m(c.targets.get(`STORE_SALES:${s.id}`));
      actual = actual.plus(a);
      target = target.plus(t);
      evidence.push({
        label: s.name,
        detail: `${formatNaira(a)} of ${formatNaira(t)}`,
        ok: a.gte(t),
      });
    }
    const out = this.vsTarget(actual, target.toString(), 'store sales');
    return {
      ...out,
      evidence,
      ...(c.upTo < c.to ? { note: 'The month so far, against the whole month.' } : {}),
    };
  }

  private async grossMargin(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    if (!p.storeIds.length)
      return { value: null, display: '—', note: 'No stores assigned.', evidence: [] };
    const target = c.targets.get('GROSS_MARGIN:');
    if (!target)
      return {
        value: null,
        display: '—',
        note: 'No margin target set by the Admin yet.',
        evidence: [],
      };
    const sums = await this.prisma.saleLine.aggregate({
      _sum: { lineTotal: true, lineCost: true },
      where: {
        sale: {
          status: 'COMPLETED',
          locationId: { in: p.storeIds },
          businessDate: { gte: bdToDate(c.from), lte: bdToDate(c.upTo) },
        },
      },
    });
    const revenue = m(sums._sum.lineTotal);
    if (revenue.lte(0))
      return { value: null, display: '—', note: 'No store sales this month.', evidence: [] };
    const margin = revenue.minus(m(sums._sum.lineCost)).times(100).div(revenue).toDecimalPlaces(1);
    const value = margin.times(100).div(m(target)).toDecimalPlaces(1).toNumber();
    return {
      value,
      display: `${margin.toNumber()}% margin against a target of ${m(target).toNumber()}% (${value}% of target)`,
      plain: `${value}% of target`,
      target: `${m(target).toNumber()}% margin`,
      evidence: [],
    };
  }

  /** Days the month's 30 best sellers sat below their reorder level at these stores, from the low-stock alerts. */
  private async stockOutDays(storeIds: string[], from: BusinessDate, upTo: BusinessDate) {
    const top = await this.prisma.$queryRaw<{ productId: string }[]>(Prisma.sql`
      SELECT l."productId" FROM sale_lines l JOIN sales s ON s.id = l."saleId"
      WHERE s.status = 'COMPLETED' AND s."locationId" = ANY(${storeIds}::text[])
        AND s."businessDate" BETWEEN ${bdToDate(from)} AND ${bdToDate(upTo)}
      GROUP BY l."productId" ORDER BY SUM(l."qtyBase") DESC LIMIT 30`);
    if (!top.length) return null;
    const alerts = await this.prisma.alertState.findMany({
      where: {
        type: 'LOW_STOCK',
        locationId: { in: storeIds },
        productId: { in: top.map((t) => t.productId) },
        firedAt: { lt: endOfBusinessDay(upTo) },
        OR: [{ resolvedAt: null }, { resolvedAt: { gte: startOfBusinessDay(from) } }],
      },
      select: { firedAt: true, resolvedAt: true, productId: true },
    });
    let days = 0;
    for (const a of alerts) {
      const first = dateToBd(a.firedAt) > from ? dateToBd(a.firedAt) : from;
      const lastBd = a.resolvedAt ? dateToBd(a.resolvedAt) : upTo;
      const last = lastBd < upTo ? lastBd : upTo;
      for (let d = first; d <= last; d = addBusinessDays(d, 1)) days += 1;
    }
    return { days, products: top.length, alerts: alerts.length };
  }

  private async stockOuts(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    if (!p.storeIds.length)
      return { value: null, display: '—', note: 'No stores assigned.', evidence: [] };
    const now = await this.stockOutDays(p.storeIds, c.from, c.upTo);
    if (!now)
      return { value: null, display: '—', note: 'No store sales this month.', evidence: [] };
    const prevRange = kpiMonthRange(previousKpiMonth(c.month));
    const before = await this.stockOutDays(p.storeIds, prevRange.from, prevRange.to);
    return {
      value: now.days,
      previous: before ? before.days : null,
      display: `${now.days} days below the reorder level${before ? `, against ${before.days} last month` : ''}`,
      note: before ? undefined : 'Nothing to compare with last month.',
      evidence: [
        {
          label: `The ${now.products} best-selling products`,
          detail: `${now.alerts} low-stock alerts open in the month`,
        },
      ],
    };
  }

  private async overdue(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    if (!p.storeIds.length)
      return { value: null, display: '—', note: 'No stores assigned.', evidence: [] };
    const cutoff = c.end;
    const cutoffDay = c.upTo;
    const invoices = await this.prisma.invoice.findMany({
      where: {
        source: 'STORE_CREDIT_SALE',
        locationId: { in: p.storeIds },
        issueDate: { lte: bdToDate(cutoffDay) },
        status: { notIn: ['DRAFT', 'CANCELLED'] },
        OR: [{ writtenOffAt: null }, { writtenOffAt: { gte: cutoff } }],
      },
      select: { id: true, amount: true, dueDate: true },
    });
    if (!invoices.length)
      return {
        value: null,
        display: '—',
        note: 'No customer balances at these stores.',
        evidence: [],
      };
    const paid = await this.prisma.paymentAllocation.groupBy({
      by: ['invoiceId'],
      _sum: { amount: true },
      where: { invoiceId: { in: invoices.map((i) => i.id) }, createdAt: { lt: cutoff } },
    });
    const paidBy = new Map(paid.map((x) => [x.invoiceId, m(x._sum.amount)]));
    const overdueBefore = addBusinessDays(cutoffDay, -30);
    let owed = dec(0);
    let late = dec(0);
    for (const i of invoices) {
      const left = m(i.amount).minus(paidBy.get(i.id) ?? dec(0));
      if (left.lte(0)) continue;
      owed = owed.plus(left);
      if (dateToBd(i.dueDate) < overdueBefore) late = late.plus(left);
    }
    if (owed.isZero())
      return {
        value: null,
        display: '—',
        note: 'No customer balances at these stores.',
        evidence: [],
      };
    const value = late.times(100).div(owed).toDecimalPlaces(1).toNumber();
    return {
      value,
      display: `${formatNaira(late)} of ${formatNaira(owed)} owed is more than 30 days overdue (${value}%)`,
      plain: `${value}% of balances`,
      evidence: [],
    };
  }

  // ------------------------------------------------------------------------------------ Operations Manager

  private async payrollOnTime(c: MeasureContext): Promise<Measured> {
    const run = await this.prisma.payrollRun.findFirst({
      where: {
        frequency: 'MONTHLY',
        status: { not: 'CANCELLED' },
        periodStart: { gte: bdToDate(c.from), lte: bdToDate(c.to) },
      },
      select: { number: true, submittedAt: true },
      orderBy: { createdAt: 'asc' },
    });
    const sentDay = run?.submittedAt ? dateToBd(run.submittedAt) : null;
    const dayOf = (bd: BusinessDate) => Number(bd.slice(8, 10));
    if (sentDay && sentDay <= c.to)
      return {
        value: dayOf(sentDay),
        display: `Sent on ${formatBusinessDate(sentDay)} (day ${dayOf(sentDay)})`,
        evidence: [
          {
            label: `Payroll run ${run!.number}`,
            detail: `Sent for approval ${formatBusinessDate(sentDay)}`,
          },
        ],
      };
    if (c.today > c.to)
      return {
        value: 32,
        display: 'Not sent for approval by the month end',
        evidence: run
          ? [{ label: `Payroll run ${run.number}`, detail: 'Not sent in the month', ok: false }]
          : [],
      };
    // The month is still running: late only once the day has passed.
    const today = dayOf(c.today);
    return today > 20
      ? { value: today, display: `Not sent yet (day ${today})`, evidence: [] }
      : { value: null, display: '—', note: 'Not sent yet; not late.', evidence: [] };
  }

  private async expensesRecorded(c: MeasureContext): Promise<Measured> {
    const rows = await this.prisma.expense.findMany({
      where: {
        source: 'MANUAL',
        status: { not: 'REJECTED' },
        date: { gte: bdToDate(c.from), lte: bdToDate(c.upTo) },
      },
      select: { number: true, date: true, confirmedAt: true, description: true },
      orderBy: { date: 'asc' },
    });
    const items: KpiEvidence[] = [];
    for (const e of rows) {
      const due = addBusinessDays(dateToBd(e.date), 7);
      const done = e.confirmedAt ? dateToBd(e.confirmedAt) : null;
      if (!done && due >= c.today) continue; // still has time
      items.push({
        ok: done !== null && done <= due,
        label: `${e.number}: ${e.description}`,
        detail: done ? `Amount entered ${formatBusinessDate(done)}` : 'Amount not entered',
      });
    }
    return share(
      items.filter((i) => i.ok).length,
      items.length,
      'expenses',
      'No expenses due to be recorded this month.',
      items,
    );
  }

  private async groupSales(c: MeasureContext): Promise<Measured> {
    const rows = await this.finance.revenueRows({ from: c.from, to: c.upTo });
    const actual = rows.reduce((s, r) => s.plus(m(r.amount)), dec(0));
    const out = this.vsTarget(actual, c.targets.get('GROUP_SALES:'), 'group sales');
    return c.upTo < c.to && out.value !== null
      ? { ...out, note: 'The month so far, against the whole month.' }
      : out;
  }

  private async poOnTime(c: MeasureContext): Promise<Measured> {
    const orders = await this.prisma.purchaseOrder.findMany({
      where: {
        expectedDate: { gte: bdToDate(c.from), lte: bdToDate(c.upTo) },
        status: { in: ['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'] },
      },
      select: { id: true, number: true, status: true, expectedDate: true },
    });
    const receipts = await this.prisma.goodsReceipt.groupBy({
      by: ['poId'],
      _max: { businessDate: true },
      where: { poId: { in: orders.map((o) => o.id) }, status: 'POSTED' },
    });
    const lastIn = new Map(receipts.map((r) => [r.poId, r._max.businessDate]));
    const items: KpiEvidence[] = [];
    for (const o of orders) {
      const expected = dateToBd(o.expectedDate!);
      const full = o.status === 'RECEIVED' || o.status === 'CLOSED';
      const last = lastIn.get(o.id);
      if (!full && expected >= c.today) continue;
      const ok = full && last !== null && last !== undefined && dateToBd(last) <= expected;
      items.push({
        ok,
        label: `${o.number}, expected ${formatBusinessDate(expected)}`,
        detail:
          full && last ? `Received ${formatBusinessDate(dateToBd(last))}` : 'Not fully received',
      });
    }
    return share(
      items.filter((i) => i.ok).length,
      items.length,
      'orders',
      'No orders were due this month.',
      items,
    );
  }

  // ------------------------------------------------------------------------------------ farm manager

  /** When each record was really made: the phone's time for one sent later without signal (D37), else the server's. */
  private async offlineTimes(userId: string, c: MeasureContext): Promise<Map<string, Date>> {
    const rows = await this.prisma.offlineEntry.findMany({
      where: {
        userId,
        status: 'DONE',
        receivedAt: { gte: addDays(c.start, -14), lt: addDays(c.end, 14) },
      },
      select: { recordedAt: true, response: true },
    });
    const map = new Map<string, Date>();
    for (const r of rows) {
      const id = (r.response as { id?: unknown } | null)?.id;
      if (typeof id === 'string') map.set(id, r.recordedAt);
    }
    return map;
  }

  private async recordsOnTime(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    if (!p.farmIds.length || !p.userId)
      return { value: null, display: '—', note: 'No farm assigned.', evidence: [] };
    const made = { gte: c.start, lt: c.end };
    const [harvests, water, treatments, sales, phone] = await Promise.all([
      this.prisma.harvest.findMany({
        where: {
          recordedById: p.userId,
          createdAt: made,
          cropCycle: { farmId: { in: p.farmIds } },
        },
        select: { id: true, number: true, date: true, createdAt: true },
      }),
      this.prisma.waterPumping.findMany({
        where: {
          createdById: p.userId,
          createdAt: made,
          farmId: { in: p.farmIds },
          voidedAt: null,
        },
        select: { id: true, date: true, createdAt: true },
      }),
      this.prisma.treatment.findMany({
        where: {
          createdById: p.userId,
          createdAt: made,
          isPlanned: false,
          cropCycle: { farmId: { in: p.farmIds } },
        },
        select: { id: true, number: true, appliedAt: true, createdAt: true },
      }),
      this.prisma.farmSale.findMany({
        where: { recordedById: p.userId, createdAt: made, farmId: { in: p.farmIds } },
        select: { id: true, number: true, date: true, createdAt: true },
      }),
      this.offlineTimes(p.userId, c),
    ]);
    const LIMIT = 48 * 3_600_000;
    const items: KpiEvidence[] = [];
    const add = (id: string, label: string, activityEnd: Date, createdAt: Date) => {
      const at = phone.get(id) ?? createdAt;
      const ok = at.getTime() - activityEnd.getTime() <= LIMIT;
      items.push({
        ok,
        label,
        detail: `Recorded ${day(at)}${phone.has(id) ? ' (without signal)' : ''}`,
      });
    };
    // A record dated with a day only counts from the end of that day.
    for (const h of harvests)
      add(
        h.id,
        `Harvest ${h.number}, ${day(h.date)}`,
        endOfBusinessDay(dateToBd(h.date)),
        h.createdAt,
      );
    for (const w of water)
      add(w.id, `Water pumped, ${day(w.date)}`, endOfBusinessDay(dateToBd(w.date)), w.createdAt);
    for (const t of treatments)
      add(t.id, `Treatment ${t.number}, ${day(t.appliedAt)}`, t.appliedAt, t.createdAt);
    for (const s of sales)
      add(
        s.id,
        `Farm sale ${s.number}, ${day(s.date)}`,
        endOfBusinessDay(dateToBd(s.date)),
        s.createdAt,
      );
    return share(
      items.filter((i) => i.ok).length,
      items.length,
      'records',
      'No harvests, treatments, sales or water recorded this month.',
      items,
    );
  }

  private async receipts(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    const rows = await this.prisma.expense.findMany({
      where: { submittedById: p.userId, source: 'MANUAL', createdAt: { gte: c.start, lt: c.end } },
      select: { number: true, description: true, receiptFileIds: true },
    });
    const items = rows.map((e) => ({
      ok: e.receiptFileIds.length > 0,
      label: `${e.number}: ${e.description}`,
      detail: e.receiptFileIds.length ? 'Receipt attached' : 'No receipt',
    }));
    return share(
      items.filter((i) => i.ok).length,
      items.length,
      'expense reports',
      'No expenses reported this month.',
      items,
    );
  }

  private async attendanceSentIn(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    if (!p.farmIds.length)
      return { value: null, display: '—', note: 'No farm assigned.', evidence: [] };
    const farms = await this.prisma.farm.findMany({
      where: { id: { in: p.farmIds } },
      select: { unitId: true },
    });
    const runs = await this.prisma.payrollRun.findMany({
      where: {
        status: { not: 'CANCELLED' },
        periodEnd: { gte: bdToDate(c.from), lte: bdToDate(c.upTo) },
      },
      select: {
        number: true,
        frequency: true,
        periodStart: true,
        periodEnd: true,
        createdAt: true,
      },
    });
    const items: KpiEvidence[] = [];
    for (const run of runs) {
      const workers = await this.prisma.employee.findMany({
        where: {
          unitId: { in: farms.map((f) => f.unitId) },
          payFrequency: run.frequency,
          userId: p.userId ? { not: p.userId } : undefined,
          startDate: { lte: run.periodEnd },
          OR: [{ endDate: null }, { endDate: { gte: run.periodStart } }],
        },
        select: { id: true, fullName: true },
      });
      if (!workers.length) continue;
      const entries = await this.prisma.attendanceEntry.findMany({
        where: {
          employeeId: { in: workers.map((w) => w.id) },
          periodStart: { lte: run.periodEnd },
          periodEnd: { gte: run.periodStart },
          createdAt: { lte: run.createdAt },
        },
        select: { employeeId: true },
      });
      const inTime = new Set(entries.map((e) => e.employeeId));
      const missing = workers.filter((w) => !inTime.has(w.id));
      items.push({
        ok: missing.length === 0,
        label: `Payroll run ${run.number} (${day(run.periodStart)} to ${day(run.periodEnd)})`,
        detail: missing.length
          ? `Not in before the run: ${missing.map((w) => w.fullName).join(', ')}`
          : `All ${workers.length} workers in time`,
      });
    }
    return share(
      items.filter((i) => i.ok).length,
      items.length,
      'pay periods',
      'No payroll runs for farm workers this month.',
      items,
    );
  }

  private async tasksOnTime(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    if (!p.farmIds.length)
      return { value: null, display: '—', note: 'No farm assigned.', evidence: [] };
    const tasks = await this.prisma.farmTask.findMany({
      where: {
        farmId: { in: p.farmIds },
        status: { not: 'CANCELLED' },
        dueDate: { gte: bdToDate(c.from), lte: bdToDate(c.upTo) },
      },
      select: { title: true, dueDate: true, status: true, completedAt: true },
      orderBy: { dueDate: 'asc' },
    });
    const items: KpiEvidence[] = [];
    for (const t of tasks) {
      const due = dateToBd(t.dueDate);
      const done = t.status === 'DONE' && t.completedAt ? dateToBd(t.completedAt) : null;
      if (!done && due >= c.today) continue;
      items.push({
        ok: done !== null && done <= due,
        label: `${t.title}, due ${formatBusinessDate(due)}`,
        detail: done ? `Done ${formatBusinessDate(done)}` : 'Not done',
      });
    }
    return share(
      items.filter((i) => i.ok).length,
      items.length,
      'tasks',
      'No farm tasks were due this month.',
      items,
    );
  }

  private async harvestOnTime(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    if (!p.farmIds.length)
      return { value: null, display: '—', note: 'No farm assigned.', evidence: [] };
    const cycles = await this.prisma.cropCycle.findMany({
      where: {
        farmId: { in: p.farmIds },
        status: { notIn: ['ABANDONED', 'PLANNED'] },
        expectedHarvestDate: { gte: bdToDate(c.from), lte: bdToDate(c.to) },
      },
      select: {
        id: true,
        number: true,
        expectedHarvestDate: true,
        crop: { select: { name: true } },
      },
    });
    const firsts = await this.prisma.harvest.groupBy({
      by: ['cropCycleId'],
      _min: { date: true },
      where: { cropCycleId: { in: cycles.map((x) => x.id) } },
    });
    const first = new Map(firsts.map((f) => [f.cropCycleId, f._min.date]));
    const items: KpiEvidence[] = [];
    for (const cy of cycles) {
      const expected = dateToBd(cy.expectedHarvestDate!);
      const h = first.get(cy.id);
      const window = addBusinessDays(expected, 7);
      if (!h && window >= c.today) continue; // still within the window
      const got = h ? dateToBd(h) : null;
      const ok = got !== null && got >= addBusinessDays(expected, -7) && got <= window;
      items.push({
        ok,
        label: `${cy.number} (${cy.crop.name}), expected ${formatBusinessDate(expected)}`,
        detail: got ? `First harvest ${formatBusinessDate(got)}` : 'Not harvested',
      });
    }
    return share(
      items.filter((i) => i.ok).length,
      items.length,
      'crop cycles',
      'No harvests were expected this month.',
      items,
    );
  }

  private async yieldAgainstExpected(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    if (!p.farmIds.length)
      return { value: null, display: '—', note: 'No farm assigned.', evidence: [] };
    const cycles = await this.prisma.cropCycle.findMany({
      where: { farmId: { in: p.farmIds }, status: 'CLOSED', closedAt: { gte: c.start, lt: c.end } },
      select: {
        id: true,
        number: true,
        cropId: true,
        crop: { select: { name: true } },
        plot: { select: { areaM2: true } },
      },
    });
    if (!cycles.length)
      return { value: null, display: '—', note: 'No crop cycles closed this month.', evidence: [] };
    const sums = await this.prisma.harvest.groupBy({
      by: ['cropCycleId'],
      _sum: { marketableQty: true },
      where: { cropCycleId: { in: cycles.map((x) => x.id) }, uom: 'KG' },
    });
    const kg = new Map(sums.map((s) => [s.cropCycleId, m(s._sum.marketableQty)]));
    let got = dec(0);
    let expected = dec(0);
    const evidence: KpiEvidence[] = [];
    const noTarget: string[] = [];
    for (const cy of cycles) {
      const perHa = c.targets.get(`EXPECTED_YIELD:${cy.cropId}`);
      if (!perHa) {
        noTarget.push(cy.crop.name);
        continue;
      }
      const exp = m(perHa).times(m(cy.plot.areaM2).div(10_000));
      const actual = kg.get(cy.id) ?? dec(0);
      got = got.plus(actual);
      expected = expected.plus(exp);
      evidence.push({
        label: `${cy.number} (${cy.crop.name})`,
        detail: `${actual.toDecimalPlaces(0).toString()} kg of ${exp.toDecimalPlaces(0).toString()} kg expected`,
        ok: actual.gte(exp),
      });
    }
    if (expected.isZero())
      return {
        value: null,
        display: '—',
        note: `No expected yield set yet for ${[...new Set(noTarget)].join(', ')}.`,
        evidence: [],
      };
    const value = got.times(100).div(expected).toDecimalPlaces(1).toNumber();
    return {
      value,
      display: `${got.toDecimalPlaces(0).toString()} kg of ${expected.toDecimalPlaces(0).toString()} kg expected (${value}%)`,
      note: noTarget.length
        ? `Left out, no expected yield set: ${[...new Set(noTarget)].join(', ')}.`
        : undefined,
      evidence,
    };
  }

  // ------------------------------------------------------------------------------------ supply officer

  private async proofOfDelivery(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    const rows = await this.prisma.deliveryAcceptance.findMany({
      where: { recordedById: p.userId, deliveredAt: { gte: c.start, lt: c.end } },
      select: {
        deliveredAt: true,
        signatureFileId: true,
        receivedByName: true,
        supplyOrder: { select: { number: true } },
      },
    });
    const items = rows.map((r) => ({
      ok: Boolean(r.signatureFileId),
      label: `${r.supplyOrder.number}, ${day(r.deliveredAt)}`,
      detail: r.signatureFileId ? `Signed by ${r.receivedByName}` : 'No signature',
    }));
    return share(
      items.filter((i) => i.ok).length,
      items.length,
      'deliveries',
      'No deliveries recorded this month.',
      items,
    );
  }

  private async refused(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    const rows = await this.prisma.offlineEntry.findMany({
      where: {
        userId: p.userId,
        receivedAt: { gte: c.start, lt: c.end },
        status: { not: 'SENDING' },
      },
      select: { label: true, recordedAt: true, httpStatus: true, errorMessage: true },
    });
    const isRefused = (s: number | null) => s !== null && s >= 400 && s < 500;
    const bad = rows.filter((r) => isRefused(r.httpStatus));
    if (!rows.length)
      return {
        value: null,
        display: '—',
        note: 'Nothing recorded without signal this month.',
        evidence: [],
      };
    const value = pct(bad.length, rows.length)!;
    return {
      value,
      display: `${bad.length} of ${rows.length} entries refused (${value}%)`,
      evidence: cap(
        bad.map((r) => ({
          label: `${r.label ?? 'Entry'}, ${day(r.recordedAt)}`,
          detail: r.errorMessage ?? undefined,
          ok: false,
        })),
      ),
    };
  }

  private async deliveryOnTime(c: MeasureContext): Promise<Measured> {
    const orders = await this.prisma.supplyOrder.findMany({
      where: {
        status: { not: 'CANCELLED' },
        requiredDate: { gte: bdToDate(c.from), lte: bdToDate(c.upTo) },
      },
      select: { number: true, requiredDate: true, acceptance: { select: { deliveredAt: true } } },
    });
    const items: KpiEvidence[] = [];
    for (const o of orders) {
      const required = dateToBd(o.requiredDate!);
      const got = o.acceptance ? dateToBd(o.acceptance.deliveredAt) : null;
      if (!got && required >= c.today) continue;
      items.push({
        ok: got !== null && got <= required,
        label: `${o.number}, needed by ${formatBusinessDate(required)}`,
        detail: got ? `Delivered ${formatBusinessDate(got)}` : 'Not delivered',
      });
    }
    return share(
      items.filter((i) => i.ok).length,
      items.length,
      'orders',
      'No deliveries were due this month.',
      items,
    );
  }

  private async invoicing(c: MeasureContext): Promise<Measured> {
    const orders = await this.prisma.supplyOrder.findMany({
      where: {
        destinationType: 'EXTERNAL_BUYER',
        status: { not: 'CANCELLED' },
        acceptance: { deliveredAt: { gte: c.start, lt: c.end } },
      },
      select: { id: true, number: true, acceptance: { select: { deliveredAt: true } } },
    });
    const invoices = await this.prisma.invoice.findMany({
      where: { supplyOrderId: { in: orders.map((o) => o.id) }, status: { not: 'CANCELLED' } },
      select: { supplyOrderId: true, createdAt: true, number: true },
    });
    const byOrder = new Map(invoices.map((i) => [i.supplyOrderId, i]));
    const items: KpiEvidence[] = [];
    for (const o of orders) {
      const delivered = dateToBd(o.acceptance!.deliveredAt);
      const due = addWorkingDays(delivered, 5, c.workingHours.days);
      const inv = byOrder.get(o.id);
      const made = inv ? dateToBd(inv.createdAt) : null;
      if (!made && due >= c.today) continue;
      items.push({
        ok: made !== null && made <= due,
        label: `${o.number}, delivered ${formatBusinessDate(delivered)}`,
        detail: made ? `Invoice ${inv!.number} on ${formatBusinessDate(made)}` : 'Not invoiced',
      });
    }
    return share(
      items.filter((i) => i.ok).length,
      items.length,
      'deliveries',
      "No buyers' deliveries to invoice this month.",
      items,
    );
  }

  // ------------------------------------------------------------------------------------ staff who don't use the app

  private async workerAttendance(p: KpiPerson, c: MeasureContext): Promise<Measured> {
    const rows = await this.prisma.attendanceEntry.findMany({
      where: {
        employeeId: p.employeeId,
        periodStart: { gte: bdToDate(c.from), lte: bdToDate(c.to) },
      },
      select: { periodStart: true, periodEnd: true, daysWorked: true, absenceDays: true },
      orderBy: { periodStart: 'asc' },
    });
    let worked = dec(0);
    let absent = dec(0);
    for (const r of rows) {
      worked = worked.plus(m(r.daysWorked));
      absent = absent.plus(m(r.absenceDays));
    }
    const all = worked.plus(absent);
    if (all.isZero())
      return {
        value: null,
        display: '—',
        note: 'No attendance recorded this month.',
        evidence: [],
      };
    const value = worked.times(100).div(all).toDecimalPlaces(1).toNumber();
    return {
      value,
      display: `${worked.toNumber()} days worked, ${absent.toNumber()} absent (${value}%)`,
      evidence: rows.map((r) => ({
        label: `${day(r.periodStart)} to ${day(r.periodEnd)}`,
        detail: `${m(r.daysWorked).toNumber()} worked, ${m(r.absenceDays).toNumber()} absent`,
      })),
    };
  }
}

const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
