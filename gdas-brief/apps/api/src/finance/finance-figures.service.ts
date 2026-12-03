import { Injectable } from '@nestjs/common';
import {
  type ConsolidatedPnl,
  ErrorCode,
  type FinancePeriodQuery,
  Role,
  type UnitPnl,
  type UnitPnlInput,
  type BusinessDate,
  addBusinessDays,
  changePct,
  consolidate,
  dec,
  monthWeeks,
  revenueGrid,
  toMoneyString,
  unitPnl,
} from '@gdas/shared';
import { AppError } from '../common/app-error';
import { bdToDate } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { orderResult } from '../supply/supply-result';

export interface Range {
  from: BusinessDate;
  to: BusinessDate;
}

const lastDay = (month: string): BusinessDate => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

/** The dates a finance query covers. */
export function rangeOf(q: Pick<FinancePeriodQuery, 'month' | 'from' | 'to'>): Range {
  if (q.month) return { from: `${q.month}-01`, to: lastDay(q.month) };
  return { from: q.from!, to: q.to! };
}

/** The period right before (a whole month gives the month before), or the same dates a year earlier. */
export function comparisonRange(r: Range, mode: 'previous' | 'lastYear'): Range {
  const wholeMonth = r.from.endsWith('-01') && r.to === lastDay(r.from.slice(0, 7));
  if (wholeMonth) {
    const [y, mo] = r.from.split('-').map(Number) as [number, number];
    const target =
      mode === 'lastYear'
        ? `${y - 1}-${String(mo).padStart(2, '0')}`
        : mo === 1
          ? `${y - 1}-12`
          : `${y}-${String(mo - 1).padStart(2, '0')}`;
    return { from: `${target}-01`, to: lastDay(target) };
  }
  if (mode === 'lastYear') {
    const back = (d: BusinessDate) => `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;
    return { from: back(r.from), to: back(r.to) };
  }
  const days = Math.round((bdToDate(r.to).getTime() - bdToDate(r.from).getTime()) / 86_400_000) + 1;
  return { from: addBusinessDays(r.from, -days), to: addBusinessDays(r.from, -1) };
}

export const isAdmin = (u: Pick<AuthUser, 'role'>) => u.role === Role.ADMIN;

/** Finance is for the Admin and the Operations Manager; the Operations Manager gets the partial view (docs/11 D20). */
export function assertFinance(u: Pick<AuthUser, 'role'>): void {
  if (u.role !== Role.ADMIN && u.role !== Role.OPS_MANAGER)
    throw new AppError(ErrorCode.FORBIDDEN, 'Finance is for the Admin and the Operations Manager.');
}
export function assertAdmin(u: Pick<AuthUser, 'role'>, what: string): void {
  if (u.role !== Role.ADMIN)
    throw new AppError(ErrorCode.FORBIDDEN, `${what} is for the Admin only.`);
}

interface UnitRow {
  id: string;
  code: string;
  name: string;
  type: string;
}
type Money = Prisma.Decimal | string | number;
const m = (v: Money | null | undefined) => dec((v ?? 0).toString());

/**
 * Gathers each unit's figures for a period and hands them to the pure calculations in `@gdas/shared` (docs/05 §17,
 * docs/modules/finance.md). Revenue is external only; internal transfers are never revenue.
 */
@Injectable()
export class FinanceFiguresService {
  constructor(private readonly prisma: PrismaService) {}

  async units(): Promise<UnitRow[]> {
    return this.prisma.unit.findMany({
      where: { isActive: true, type: { in: ['STORE', 'SUPPLY', 'FARM', 'PIGGERY'] } },
      select: { id: true, code: true, name: true, type: true },
      orderBy: { code: 'asc' },
    });
  }

  // ------------------------------------------------------------------------------------------------ revenue

  /** Revenue rows by business date and unit: sales less returns, supply invoices, priced farm sales, pig sales. */
  async revenueRows(r: Range): Promise<{ unitId: string; date: BusinessDate; amount: string }[]> {
    const from = bdToDate(r.from);
    const to = bdToDate(r.to);
    const rows: { unitId: string; date: BusinessDate; amount: string }[] = [];
    const push = (unitId: string, date: Date | null, amount: Money) => {
      if (date)
        rows.push({ unitId, date: date.toISOString().slice(0, 10), amount: m(amount).toString() });
    };

    const sales = await this.prisma.$queryRaw<{ unit: string; day: Date; v: string }[]>(Prisma.sql`
      SELECT l."unitId" AS unit, s."businessDate" AS day, SUM(s.total)::text AS v
      FROM sales s JOIN locations l ON l.id = s."locationId"
      WHERE s.status = 'COMPLETED' AND s."businessDate" BETWEEN ${from} AND ${to}
      GROUP BY 1, 2`);
    for (const x of sales) push(x.unit, x.day, x.v);

    const returns = await this.prisma.$queryRaw<
      { unit: string; day: Date; v: string }[]
    >(Prisma.sql`
      SELECT l."unitId" AS unit, r."businessDate" AS day, SUM(r."refundAmount")::text AS v
      FROM sale_returns r JOIN locations l ON l.id = r."locationId"
      WHERE r.status = 'COMPLETED' AND r."businessDate" BETWEEN ${from} AND ${to}
      GROUP BY 1, 2`);
    for (const x of returns) push(x.unit, x.day, m(x.v).negated());

    const invoices = await this.prisma.invoice.findMany({
      where: {
        source: 'SUPPLY',
        status: { notIn: ['DRAFT', 'CANCELLED'] },
        issueDate: { gte: from, lte: to },
      },
      select: { unitId: true, issueDate: true, amount: true },
    });
    for (const i of invoices) push(i.unitId, i.issueDate, i.amount);

    const farmSales = await this.prisma.farmSale.findMany({
      where: { status: 'PRICED', date: { gte: from, lte: to } },
      select: { date: true, total: true, farm: { select: { unitId: true } } },
    });
    for (const f of farmSales) push(f.farm.unitId, f.date, f.total ?? 0);

    const piggery = await this.prisma.unit.findFirst({
      where: { type: 'PIGGERY' },
      select: { id: true },
    });
    if (piggery) {
      const pigs = await this.prisma.pigSale.findMany({
        where: { status: { not: 'VOIDED' }, date: { gte: from, lte: to } },
        select: { date: true, amount: true },
      });
      for (const p of pigs) push(piggery.id, p.date, p.amount);
    }
    return rows;
  }

  /** Cost of sales by unit: store lines (less restocked returns), supply orders invoiced in the period, farm selling costs. */
  private async costOfSales(r: Range): Promise<Map<string, string>> {
    const from = bdToDate(r.from);
    const to = bdToDate(r.to);
    const out = new Map<string, ReturnType<typeof dec>>();
    const add = (unit: string, v: Money) => out.set(unit, (out.get(unit) ?? dec(0)).plus(m(v)));

    const lines = await this.prisma.$queryRaw<{ unit: string; v: string }[]>(Prisma.sql`
      SELECT l."unitId" AS unit, SUM(sl."lineCost")::text AS v
      FROM sale_lines sl JOIN sales s ON s.id = sl."saleId" JOIN locations l ON l.id = s."locationId"
      WHERE s.status = 'COMPLETED' AND s."businessDate" BETWEEN ${from} AND ${to}
      GROUP BY 1`);
    for (const x of lines) add(x.unit, x.v);

    // Goods that came back and went back on the shelf cost nothing after all.
    const back = await this.prisma.$queryRaw<{ unit: string; v: string }[]>(Prisma.sql`
      SELECT l."unitId" AS unit, SUM(srl."qtyBase" * sl."unitCost")::text AS v
      FROM sale_return_lines srl
      JOIN sale_returns r ON r.id = srl."returnId"
      JOIN sale_lines sl ON sl.id = srl."saleLineId"
      JOIN locations l ON l.id = r."locationId"
      WHERE r.status = 'COMPLETED' AND srl.restock = true AND r."businessDate" BETWEEN ${from} AND ${to}
      GROUP BY 1`);
    for (const x of back) add(x.unit, m(x.v).negated());

    // Supply: the cost of the external orders whose invoice was issued in the period.
    const invoices = await this.prisma.invoice.findMany({
      where: {
        source: 'SUPPLY',
        status: { notIn: ['DRAFT', 'CANCELLED'] },
        issueDate: { gte: from, lte: to },
        supplyOrderId: { not: null },
      },
      select: { unitId: true, supplyOrderId: true },
    });
    if (invoices.length) {
      const orders = await this.prisma.supplyOrder.findMany({
        where: { id: { in: invoices.map((i) => i.supplyOrderId!) } },
        include: { lines: { include: { sourcings: true } }, trips: true, waste: true },
      });
      const unitOf = new Map(invoices.map((i) => [i.supplyOrderId!, i.unitId]));
      for (const o of orders) add(unitOf.get(o.id)!, orderResult(o).totalCost);
    }

    // Farm: what it cost to sell the produce (the agent and the transport), not the growing, which is in expenses.
    const farmSales = await this.prisma.farmSale.findMany({
      where: { status: 'PRICED', date: { gte: from, lte: to } },
      select: { agentFee: true, logisticsCost: true, farm: { select: { unitId: true } } },
    });
    for (const f of farmSales) add(f.farm.unitId, m(f.agentFee).plus(m(f.logisticsCost)));

    return new Map([...out].map(([k, v]) => [k, toMoneyString(v)]));
  }

  private async expenses(r: Range): Promise<Map<string, Record<string, string>>> {
    const rows = await this.prisma.expense.groupBy({
      by: ['unitId', 'categoryId'],
      where: {
        status: 'APPROVED',
        date: { gte: bdToDate(r.from), lte: bdToDate(r.to) },
        amount: { not: null },
      },
      _sum: { amount: true },
    });
    const names = new Map(
      (await this.prisma.expenseCategory.findMany({ select: { id: true, name: true } })).map(
        (c) => [c.id, c.name],
      ),
    );
    const out = new Map<string, Record<string, string>>();
    for (const x of rows) {
      const cat = names.get(x.categoryId) ?? 'Other';
      const cur = out.get(x.unitId) ?? {};
      cur[cat] = toMoneyString(m(cur[cat]).plus(m(x._sum.amount)));
      out.set(x.unitId, cur);
    }
    return out;
  }

  /** Gross plus employer pension plus NSITF of approved runs paid in the period, by the unit on the line. */
  private async payrollCost(r: Range): Promise<Map<string, string>> {
    const rows = await this.prisma.$queryRaw<{ unit: string; v: string }[]>(Prisma.sql`
      SELECT pl."unitId" AS unit, SUM(pl.gross + pl."pensionEmployer" + pl.nsitf)::text AS v
      FROM payroll_lines pl JOIN payroll_runs pr ON pr.id = pl."runId"
      WHERE pr.status IN ('APPROVED','PARTIALLY_PAID','PAID','LOCKED')
        AND pr."payDate" BETWEEN ${bdToDate(r.from)} AND ${bdToDate(r.to)}
      GROUP BY 1`);
    return new Map(rows.map((x) => [x.unit, toMoneyString(m(x.v))]));
  }

  /**
   * Stock moved between units at cost (docs/05 §16): from a farm to a store or the supply unit (what the harvest cost to grow),
   * and from supply to an own store (what the order cost). Returns the sending and the receiving side of each.
   */
  private async internalTransfers(
    r: Range,
  ): Promise<{ out: Map<string, string>; into: Map<string, string> }> {
    const from = bdToDate(r.from);
    const to = bdToDate(r.to);
    const out = new Map<string, ReturnType<typeof dec>>();
    const into = new Map<string, ReturnType<typeof dec>>();
    const bump = (map: typeof out, unit: string, v: Money) =>
      map.set(unit, (map.get(unit) ?? dec(0)).plus(m(v)));
    const supplyUnit = await this.prisma.unit.findFirst({
      where: { type: 'SUPPLY' },
      select: { id: true },
    });

    const allocations = await this.prisma.harvestAllocation.findMany({
      where: {
        destination: { in: ['STORE', 'SUPPLY'] },
        // Dated by when it was shared out, not when it was picked (docs/13 #14).
        date: { gte: from, lte: to },
      },
      select: {
        qty: true,
        unitCost: true,
        destination: true,
        locationId: true,
        harvest: { select: { cropCycle: { select: { farm: { select: { unitId: true } } } } } },
      },
    });
    const locationUnit = new Map(
      (await this.prisma.location.findMany({ select: { id: true, unitId: true } })).map((l) => [
        l.id,
        l.unitId,
      ]),
    );
    for (const a of allocations) {
      const cost = m(a.qty).times(m(a.unitCost)).toDecimalPlaces(2);
      bump(out, a.harvest.cropCycle.farm.unitId, cost);
      const receiver =
        a.destination === 'SUPPLY'
          ? supplyUnit?.id
          : a.locationId
            ? locationUnit.get(a.locationId)
            : undefined;
      if (receiver) bump(into, receiver, cost);
    }

    // Supply to an own store: the order's cost, received into the store's unit.
    const orders = await this.prisma.supplyOrder.findMany({
      where: {
        destinationType: 'OWN_STORE',
        acceptance: { is: { deliveredAt: { gte: from, lt: new Date(to.getTime() + 86_400_000) } } },
      },
      include: { lines: { include: { sourcings: true } }, trips: true, waste: true },
    });
    for (const o of orders) {
      const cost = orderResult(o).totalCost;
      if (supplyUnit) bump(out, supplyUnit.id, cost);
      const receiver = o.destinationLocationId
        ? locationUnit.get(o.destinationLocationId)
        : undefined;
      if (receiver) bump(into, receiver, cost);
    }
    const fmt = (mp: typeof out) => new Map([...mp].map(([k, v]) => [k, toMoneyString(v)]));
    return { out: fmt(out), into: fmt(into) };
  }

  // ------------------------------------------------------------------------------------------------ results

  /** Every unit's P&L for a period. */
  /**
   * Farm units: the inputs used on the farm in the period at cost (docs/13 #1), and the part with no crop cycle on record.
   * Every FARM_USE movement at a farm location counts, net of its reversals. Linked to a cycle means: a treatment, a
   * nursery batch on a cycle, or a soil record on a plot while a cycle was running there.
   */
  private async farmInputsUsed(
    r: Range,
  ): Promise<Map<string, { total: string; unlinked: string }>> {
    const moves = await this.prisma.$queryRaw<
      { unit: string; refType: string; refId: string; v: string }[]
    >(Prisma.sql`
      SELECT l."unitId" AS unit, COALESCE(o."refType", m."refType") AS "refType",
             COALESCE(o."refId", m."refId") AS "refId", SUM(-(m.qty * m."unitCost"))::text AS v
      FROM stock_movements m
        LEFT JOIN stock_movements o ON o.id = m."reversalOfId"
        JOIN locations l ON l.id = m."locationId"
      WHERE l.type = 'FARM' AND m."businessDate" BETWEEN ${bdToDate(r.from)} AND ${bdToDate(r.to)}
        AND (m.type = 'FARM_USE' OR (m.type = 'REVERSAL' AND o.type = 'FARM_USE'))
      GROUP BY 1, 2, 3`);
    const ids = (type: string) => moves.filter((x) => x.refType === type).map((x) => x.refId);
    const [nurseries, soils] = await Promise.all([
      this.prisma.nurseryBatch.findMany({
        where: { id: { in: ids('NurseryBatch') }, cropCycleId: { not: null } },
        select: { id: true },
      }),
      this.prisma.soilRecord.findMany({
        where: { id: { in: ids('SoilRecord') } },
        select: { id: true, plotId: true, date: true },
      }),
    ]);
    const cycles = soils.length
      ? await this.prisma.cropCycle.findMany({
          where: { plotId: { in: soils.map((s) => s.plotId) } },
          select: { plotId: true, startDate: true, closedAt: true },
        })
      : [];
    const linked = new Set<string>([
      ...ids('Treatment').map((id) => `Treatment:${id}`),
      ...nurseries.map((n) => `NurseryBatch:${n.id}`),
      ...soils
        .filter((s) =>
          cycles.some(
            (c) =>
              c.plotId === s.plotId &&
              c.startDate <= s.date &&
              (!c.closedAt || c.closedAt >= s.date),
          ),
        )
        .map((s) => `SoilRecord:${s.id}`),
    ]);
    const out = new Map<
      string,
      { total: ReturnType<typeof dec>; unlinked: ReturnType<typeof dec> }
    >();
    for (const x of moves) {
      const cur = out.get(x.unit) ?? { total: dec(0), unlinked: dec(0) };
      cur.total = cur.total.plus(m(x.v));
      if (!linked.has(`${x.refType}:${x.refId}`)) cur.unlinked = cur.unlinked.plus(m(x.v));
      out.set(x.unit, cur);
    }
    return new Map(
      [...out].map(([k, v]) => [
        k,
        { total: toMoneyString(v.total), unlinked: toMoneyString(v.unlinked) },
      ]),
    );
  }

  async unitPnls(r: Range): Promise<(UnitPnl & { code: string; name: string; type: string })[]> {
    const [units, revenue, cos, exp, payroll, transfers, inputs, trueUps] = await Promise.all([
      this.units(),
      this.revenueRows(r),
      this.costOfSales(r),
      this.expenses(r),
      this.payrollCost(r),
      this.internalTransfers(r),
      this.farmInputsUsed(r),
      // D32: cycle close true-ups in the period, the farm's side and the receiver's.
      this.prisma.cycleTrueUp.findMany({
        where: { date: { gte: bdToDate(r.from), lte: bdToDate(r.to) } },
        select: { fromUnitId: true, toUnitId: true, amount: true },
      }),
    ]);
    const tuOut = new Map<string, ReturnType<typeof dec>>();
    const tuIn = new Map<string, ReturnType<typeof dec>>();
    for (const x of trueUps) {
      tuOut.set(x.fromUnitId, (tuOut.get(x.fromUnitId) ?? dec(0)).plus(m(x.amount)));
      tuIn.set(x.toUnitId, (tuIn.get(x.toUnitId) ?? dec(0)).plus(m(x.amount)));
    }
    const rev = new Map<string, ReturnType<typeof dec>>();
    for (const x of revenue) rev.set(x.unitId, (rev.get(x.unitId) ?? dec(0)).plus(dec(x.amount)));
    return units.map((u) => {
      const input: UnitPnlInput = {
        unitId: u.id,
        revenue: rev.get(u.id) ?? '0',
        costOfSales: cos.get(u.id) ?? '0',
        expensesByCategory: exp.get(u.id) ?? {},
        payrollCost: payroll.get(u.id) ?? '0',
        internalTransfersOutAtCost: transfers.out.get(u.id) ?? '0',
        internalTransfersInAtCost: transfers.into.get(u.id) ?? '0',
        inputsUsed: inputs.get(u.id)?.total ?? '0',
        inputsNotLinkedToCycle: inputs.get(u.id)?.unlinked ?? '0',
        trueUpOut: toMoneyString(tuOut.get(u.id) ?? dec(0)),
        trueUpIn: toMoneyString(tuIn.get(u.id) ?? dec(0)),
      };
      return { ...unitPnl(input), code: u.code, name: u.name, type: u.type };
    });
  }

  /** The unit P&Ls with the change from a comparison period; the Operations Manager gets this, not the consolidated one. */
  async unitPnlView(q: FinancePeriodQuery) {
    const range = rangeOf(q);
    const current = await this.unitPnls(range);
    const picked = q.unitId ? current.filter((u) => u.unitId === q.unitId) : current;
    if (q.unitId && picked.length === 0) throw new AppError(ErrorCode.NOT_FOUND, 'Unit not found.');
    let comparison: Range | null = null;
    let before = new Map<string, UnitPnl>();
    if (q.compare) {
      comparison = comparisonRange(range, q.compare);
      before = new Map((await this.unitPnls(comparison)).map((u) => [u.unitId, u]));
    }
    return {
      period: range,
      comparison,
      units: picked.map((u) => {
        const b = before.get(u.unitId);
        return {
          ...u,
          ...(b
            ? {
                previous: { revenue: b.revenue, operatingResult: b.operatingResult },
                revenueChangePct: changePct(u.revenue, b.revenue),
                resultChangePct: changePct(u.operatingResult, b.operatingResult),
              }
            : {}),
        };
      }),
    };
  }

  /** Admin only: the sum of the units with the internal lines cancelling, and the reconciliation check. */
  async consolidated(
    q: FinancePeriodQuery,
    user: AuthUser,
  ): Promise<{ period: Range; consolidated: ConsolidatedPnl }> {
    assertAdmin(user, 'The consolidated P&L');
    const range = rangeOf(q);
    return { period: range, consolidated: consolidate(await this.unitPnls(range)) };
  }

  /** The old Revenue tracker sheet: weeks down, units across, with the cash collected beside it. */
  async revenueView(q: FinancePeriodQuery) {
    const range = rangeOf(q);
    const month = q.month ?? range.from.slice(0, 7);
    const units = (await this.units()).filter((u) => !q.unitId || u.id === q.unitId);
    const rows = await this.revenueRows(
      q.month ? range : { from: `${month}-01`, to: lastDay(month) },
    );
    const cash = await this.cashCollected(range);
    return {
      period: range,
      month,
      weeks: monthWeeks(month),
      units: units.map((u) => ({ id: u.id, code: u.code, name: u.name })),
      grid: revenueGrid(
        rows,
        month,
        units.map((u) => u.id),
      ),
      cashCollected: cash,
    };
  }

  /** Cash collected per unit: what was paid at the till and what customers paid on account at a store. */
  async cashCollected(
    r: Range,
  ): Promise<{ byUnit: Record<string, string>; unattributed: string; total: string }> {
    const from = bdToDate(r.from);
    const to = bdToDate(r.to);
    const byUnit: Record<string, ReturnType<typeof dec>> = {};
    const sales = await this.prisma.$queryRaw<{ unit: string; v: string }[]>(Prisma.sql`
      SELECT l."unitId" AS unit, SUM(s."paidNow" - s."changeGiven")::text AS v
      FROM sales s JOIN locations l ON l.id = s."locationId"
      WHERE s.status = 'COMPLETED' AND s."businessDate" BETWEEN ${from} AND ${to} GROUP BY 1`);
    for (const x of sales) byUnit[x.unit] = (byUnit[x.unit] ?? dec(0)).plus(m(x.v));
    // Money handed back on a return leaves the till.
    const refunds = await this.prisma.$queryRaw<{ unit: string; v: string }[]>(Prisma.sql`
      SELECT l."unitId" AS unit, SUM(r."refundMoney")::text AS v
      FROM sale_returns r JOIN locations l ON l.id = r."locationId"
      WHERE r.status = 'COMPLETED' AND r."businessDate" BETWEEN ${from} AND ${to} GROUP BY 1`);
    for (const x of refunds) byUnit[x.unit] = (byUnit[x.unit] ?? dec(0)).minus(m(x.v));
    // A finished shift counts what was really in the till: short or over at close moves the cash collected with it
    // (docs/13 #12). Shifts still open, waiting for a decision, or force-closed without a count are left as recorded.
    const tills = await this.prisma.$queryRaw<{ unit: string; v: string }[]>(Prisma.sql`
      SELECT l."unitId" AS unit, SUM(sh.variance)::text AS v
      FROM shifts sh JOIN locations l ON l.id = sh."locationId"
      WHERE sh.status IN ('CLOSED', 'APPROVED') AND sh.variance IS NOT NULL
        AND sh."businessDate" BETWEEN ${from} AND ${to} GROUP BY 1`);
    for (const x of tills) byUnit[x.unit] = (byUnit[x.unit] ?? dec(0)).plus(m(x.v));
    // A customer payment counts for the unit that earned each invoice it paid (docs/13 #10): a supply invoice paid at a
    // store is Supply's cash, not the store's. Only the part not yet set against an invoice stays with the place it was
    // taken, or is unattributed when it was taken centrally.
    const allocated = await this.prisma.$queryRaw<{ unit: string; v: string }[]>(Prisma.sql`
      SELECT i."unitId" AS unit, SUM(a.amount)::text AS v
      FROM payment_allocations a
        JOIN customer_payments p ON p.id = a."paymentId"
        JOIN invoices i ON i.id = a."invoiceId"
      WHERE p."businessDate" BETWEEN ${from} AND ${to} GROUP BY 1`);
    for (const x of allocated) byUnit[x.unit] = (byUnit[x.unit] ?? dec(0)).plus(m(x.v));
    const unallocated = await this.prisma.$queryRaw<
      { unit: string | null; v: string }[]
    >(Prisma.sql`
      SELECT l."unitId" AS unit, SUM(p.amount - COALESCE(al.used, 0))::text AS v
      FROM customer_payments p
        LEFT JOIN (SELECT "paymentId", SUM(amount) AS used FROM payment_allocations GROUP BY 1) al
          ON al."paymentId" = p.id
        LEFT JOIN locations l ON l.id = p."locationId"
      WHERE p."businessDate" BETWEEN ${from} AND ${to} GROUP BY 1`);
    let unattributed = dec(0);
    for (const x of unallocated) {
      if (m(x.v).isZero()) continue;
      if (x.unit) byUnit[x.unit] = (byUnit[x.unit] ?? dec(0)).plus(m(x.v));
      else unattributed = unattributed.plus(m(x.v));
    }
    // Farm produce paid for at the sale (docs/13 #6): cash in for the farm's unit. What is paid later on the invoice is a
    // customer payment, counted above.
    const farmPaid = await this.prisma.$queryRaw<{ unit: string; v: string }[]>(Prisma.sql`
      SELECT f."unitId" AS unit, SUM(fs."amountPaid")::text AS v
      FROM farm_sales fs JOIN farms f ON f.id = fs."farmId"
      WHERE fs.status = 'PRICED' AND fs."amountPaid" IS NOT NULL
        AND fs.date BETWEEN ${from} AND ${to} GROUP BY 1`);
    for (const x of farmPaid) byUnit[x.unit] = (byUnit[x.unit] ?? dec(0)).plus(m(x.v));
    // Pigs paid for at the sale: cash in for the piggery unit (what is paid later on the invoice is a customer payment).
    const pigUnit = await this.prisma.unit.findFirst({
      where: { type: 'PIGGERY' },
      select: { id: true },
    });
    if (pigUnit) {
      const pigs = await this.prisma.pigSale.aggregate({
        where: { status: { not: 'VOIDED' }, date: { gte: from, lte: to } },
        _sum: { amountPaid: true },
      });
      if (pigs._sum.amountPaid && !m(pigs._sum.amountPaid).isZero())
        byUnit[pigUnit.id] = (byUnit[pigUnit.id] ?? dec(0)).plus(m(pigs._sum.amountPaid));
    }
    const out: Record<string, string> = {};
    let total = unattributed;
    for (const [k, v] of Object.entries(byUnit)) {
      out[k] = toMoneyString(v);
      total = total.plus(v);
    }
    return { byUnit: out, unattributed: toMoneyString(unattributed), total: toMoneyString(total) };
  }

  /** Admin only: money recorded coming in against money recorded going out (no bank reconciliation in version 1). */
  async cashPosition(q: FinancePeriodQuery, user: AuthUser) {
    assertAdmin(user, 'The cash position');
    const range = rangeOf(q);
    const from = bdToDate(range.from);
    const to = bdToDate(range.to);
    const dayAfter = new Date(to.getTime() + 86_400_000);
    const cash = await this.cashCollected(range);
    const sum = async (rows: Promise<{ _sum: { amount: Prisma.Decimal | null } }>) =>
      m((await rows)._sum.amount);
    const vendor = await sum(
      this.prisma.vendorPayment.aggregate({
        _sum: { amount: true },
        where: { paidAt: { gte: from, lte: to } },
      }),
    );
    const source = await sum(
      this.prisma.sourcePayment.aggregate({
        _sum: { amount: true },
        where: { paidAt: { gte: from, lte: to } },
      }),
    );
    const payroll = await sum(
      this.prisma.payrollPayment.aggregate({
        _sum: { amount: true },
        where: { paidAt: { gte: from, lt: dayAfter } },
      }),
    );
    // Expenses marked paid in the period (docs/13 #11); the ones the system books by itself move no cash.
    const expensesPaid = await sum(
      this.prisma.expense.aggregate({
        _sum: { amount: true },
        where: {
          paidAt: { gte: from, lte: to },
          status: 'APPROVED',
          source: { in: ['MANUAL', 'RECURRING'] },
        },
      }),
    );
    const cashIn = m(cash.total);
    const out = vendor.plus(source).plus(payroll).plus(expensesPaid);
    return {
      period: range,
      cashIn: { collected: cash.total },
      cashOut: {
        vendorPayments: toMoneyString(vendor),
        sourcePayments: toMoneyString(source),
        payrollPayments: toMoneyString(payroll),
        expensesPaid: toMoneyString(expensesPaid),
        total: toMoneyString(out),
      },
      net: toMoneyString(cashIn.minus(out)),
      note: 'Recorded payments only. There is no bank reconciliation in version 1.',
    };
  }
}
