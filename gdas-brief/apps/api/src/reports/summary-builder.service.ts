import { Injectable } from '@nestjs/common';
import { type BusinessDate, addBusinessDays, businessDate, dec, toMoneyString } from '@gdas/shared';
import { bdToDate, dateToBd } from '../common/business-date';
import { FinanceFiguresService, comparisonRange } from '../finance/finance-figures.service';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReceivablesService } from '../receivables/receivables.service';
import { orderProfitReport } from './supply-reports';
import {
  type Cell,
  type ReportColumn,
  type SalesScope,
  profitBy,
  salesBy,
  topProducts,
} from './sales-reports';

export interface SummarySection {
  title: string;
  columns: ReportColumn[];
  rows: Record<string, Cell>[];
  totals?: Record<string, Cell> | undefined;
  note?: string | undefined;
}
export interface SummaryContent {
  title: string;
  subtitle: string;
  generatedAt: string;
  /** The few numbers that go in the email body. */
  highlights: { label: string; value: string }[];
  sections: SummarySection[];
}

const money = (v: Prisma.Decimal | string | number | null | undefined): string =>
  toMoneyString(dec((v ?? 0).toString()));
const text = (key: string, label: string): ReportColumn => ({ key, label, type: 'text' });
const cash = (key: string, label: string): ReportColumn => ({ key, label, type: 'money' });
const whole = (key: string, label: string): ReportColumn => ({ key, label, type: 'int' });

/**
 * Builds the content of the Saturday summary and the month-end pack (docs/modules/notifications-jobs.md §5,
 * docs/modules/finance.md §5). Both are for the Admin, so they carry cost, profit and payroll. The content is plain data (tables of
 * strings) so it can be stored, drawn as a PDF and written to Excel from the same source, and a re-send shows what was sent.
 */
@Injectable()
export class SummaryBuilderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly figures: FinanceFiguresService,
    private readonly receivables: ReceivablesService,
  ) {}

  // ------------------------------------------------------------------------------------------------ shared pieces

  private async revenueByUnit(from: BusinessDate, to: BusinessDate): Promise<SummarySection> {
    const [pnls, cashIn] = await Promise.all([
      this.figures.unitPnls({ from, to }),
      this.figures.cashCollected({ from, to }),
    ]);
    const rows = pnls.map((u) => ({
      unit: u.name,
      revenue: u.revenue,
      cash: cashIn.byUnit[u.unitId] ?? '0.00',
    }));
    return {
      title: 'Revenue by unit and cash collected',
      columns: [text('unit', 'Unit'), cash('revenue', 'Revenue'), cash('cash', 'Cash collected')],
      rows,
      totals: {
        unit: 'Total',
        revenue: money(rows.reduce((a, r) => a.plus(r.revenue), dec(0))),
        cash: cashIn.total,
      },
      note: 'Sales to our own stores are not revenue.',
    };
  }

  private async stockSection(): Promise<SummarySection[]> {
    const alerts = await this.prisma.alertState.groupBy({
      by: ['type'],
      where: { resolvedAt: null },
      _count: true,
    });
    const names: Record<string, string> = {
      LOW_STOCK: 'Items at or below reorder level',
      NEAR_EXPIRY_90: 'Batches expiring within 90 days',
      NEAR_EXPIRY_30: 'Batches expiring within 30 days',
      EXPIRED: 'Expired batches with stock',
    };
    const value = await this.prisma.$queryRaw<{ name: string; v: string }[]>(Prisma.sql`
      SELECT l.name, COALESCE(SUM(b."qtyOnHand" * b."avgCost"), 0)::text AS v
      FROM stock_balances b JOIN locations l ON l.id = b."locationId"
      WHERE b."qtyOnHand" > 0 GROUP BY l.name ORDER BY l.name`);
    return [
      {
        title: 'Stock alerts open',
        columns: [text('what', 'What'), whole('count', 'How many')],
        rows: alerts.map((a) => ({ what: names[a.type] ?? a.type, count: a._count })),
      },
      {
        title: 'Stock value by location (at cost)',
        columns: [text('place', 'Location'), cash('value', 'Value')],
        rows: value.map((r) => ({ place: r.name, value: money(r.v) })),
        totals: { place: 'Total', value: money(value.reduce((a, r) => a.plus(r.v), dec(0))) },
      },
    ];
  }

  private async receivablesSection(): Promise<SummarySection[]> {
    const a = await this.receivables.aging({});
    const t = a.totals as unknown as Record<string, string>;
    const payables = await this.prisma.vendorInvoice.findMany({
      where: { status: { in: ['UNPAID', 'PART_PAID', 'OVERDUE'] } },
      select: { amount: true, amountPaid: true, dueDate: true },
    });
    const next = addBusinessDays(businessDate(), 7);
    const owed = payables.reduce(
      (s, p) => s.plus(dec(p.amount.toString()).minus(p.amountPaid.toString())),
      dec(0),
    );
    const dueSoon = payables
      .filter((p) => p.dueDate <= bdToDate(next))
      .reduce((s, p) => s.plus(dec(p.amount.toString()).minus(p.amountPaid.toString())), dec(0));
    return [
      {
        title: 'Receivables (what customers owe)',
        columns: [
          cash('CURRENT', 'Not yet due'),
          cash('D1_30', '1–30 days'),
          cash('D31_60', '31–60 days'),
          cash('D61_90', '61–90 days'),
          cash('D90_PLUS', 'Over 90 days'),
          cash('total', 'Total owed'),
        ],
        rows: [
          {
            CURRENT: t.CURRENT ?? '0.00',
            D1_30: t.D1_30 ?? '0.00',
            D31_60: t.D31_60 ?? '0.00',
            D61_90: t.D61_90 ?? '0.00',
            D90_PLUS: t.D90_PLUS ?? '0.00',
            total: t.total ?? '0.00',
          },
        ],
      },
      {
        title: 'Payables (what we owe vendors)',
        columns: [cash('owed', 'Total owed'), cash('dueSoon', 'Due in the next 7 days or late')],
        rows: [{ owed: money(owed), dueSoon: money(dueSoon) }],
      },
    ];
  }

  private async payrollSection(from: BusinessDate, to: BusinessDate): Promise<SummarySection> {
    const runs = await this.prisma.payrollRun.findMany({
      where: {
        status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PAID', 'LOCKED'] },
        payDate: { gte: bdToDate(from), lte: bdToDate(to) },
      },
      orderBy: { payDate: 'asc' },
    });
    const next = await this.prisma.payrollRun.findMany({
      where: { status: { in: ['DRAFT', 'IN_REVIEW', 'APPROVED'] }, payDate: { gt: bdToDate(to) } },
      orderBy: { payDate: 'asc' },
      take: 5,
    });
    const totalsOf = (r: { totals: unknown }) =>
      (r.totals ?? {}) as { netPay?: string; employerCost?: string };
    return {
      title: 'Payroll',
      columns: [
        text('run', 'Run'),
        text('status', 'State'),
        { key: 'payDate', label: 'Pay date', type: 'date' },
        cash('net', 'Net pay'),
        cash('cost', 'Cost to GDAS'),
      ],
      rows: [
        ...runs.map((r) => ({
          run: r.number,
          status: r.status,
          payDate: r.payDate.toISOString().slice(0, 10),
          net: totalsOf(r).netPay ?? null,
          cost: totalsOf(r).employerCost ?? null,
        })),
        ...next.map((r) => ({
          run: `${r.number} (coming)`,
          status: r.status,
          payDate: r.payDate.toISOString().slice(0, 10),
          net: totalsOf(r).netPay ?? null,
          cost: totalsOf(r).employerCost ?? null,
        })),
      ],
      note: 'Runs paid in this period, then the next pay dates.',
    };
  }

  // ------------------------------------------------------------------------------------------------ the weekly summary

  async weekly(
    from: BusinessDate,
    to: BusinessDate,
    covered: BusinessDate[],
  ): Promise<SummaryContent> {
    const scope: SalesScope = { from, to, locationIds: null };
    const [byStore, byMethod, top, profit, revenue, stock, recv, payroll] = await Promise.all([
      salesBy(this.prisma, 'store', scope),
      salesBy(this.prisma, 'method', scope),
      topProducts(this.prisma, scope, 10),
      profitBy(this.prisma, 'store', scope),
      this.revenueByUnit(from, to),
      this.stockSection(),
      this.receivablesSection(),
      this.payrollSection(from, to),
    ]);

    const range = { gte: bdToDate(from), lte: bdToDate(to) };
    const [
      posSent,
      posReceived,
      openPos,
      harvests,
      treatments,
      overdueTasks,
      consultations,
      prescriptions,
      orders,
      unpriced,
    ] = await Promise.all([
      this.prisma.purchaseOrder.count({
        where: { sentAt: { gte: range.gte, lt: bdToDate(addBusinessDays(to, 1)) } },
      }),
      this.prisma.goodsReceipt
        .count({
          where: {
            status: 'POSTED',
            receivedAt: { gte: range.gte, lt: bdToDate(addBusinessDays(to, 1)) },
          },
        })
        .catch(() => 0),
      this.prisma.purchaseOrder.aggregate({
        where: { status: { in: ['APPROVED', 'SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'] } },
        _sum: { total: true },
        _count: true,
      }),
      this.prisma.$queryRaw<{ crop: string; kg: string }[]>(Prisma.sql`
        SELECT c.name AS crop, SUM(h."marketableQty")::text AS kg
        FROM harvests h JOIN crop_cycles cc ON cc.id = h."cropCycleId" JOIN crops c ON c.id = cc."cropId"
        WHERE h.date BETWEEN ${range.gte} AND ${range.lte} GROUP BY c.name ORDER BY 2 DESC`),
      this.prisma.treatment
        .count({
          where: {
            status: 'DONE',
            appliedAt: { gte: range.gte, lt: bdToDate(addBusinessDays(to, 1)) },
          },
        })
        .catch(() => 0),
      this.prisma.farmTask.count({ where: { status: 'OPEN', dueDate: { lt: bdToDate(to) } } }),
      this.prisma.consultation.count({
        where: { createdAt: { gte: range.gte, lt: bdToDate(addBusinessDays(to, 1)) } },
      }),
      this.prisma.prescription.count({
        where: { createdAt: { gte: range.gte, lt: bdToDate(addBusinessDays(to, 1)) } },
      }),
      orderProfitReport(this.prisma, { from, to, money: true }),
      // Farm sales still waiting for a price, whenever they were made (docs/13 #5).
      this.prisma.farmSale.findMany({
        where: { status: 'RECORDED' },
        orderBy: { date: 'asc' },
        select: { number: true, date: true, qtySold: true, farm: { select: { name: true } } },
      }),
    ]);

    const net = byStore.totals
      ? String((byStore.totals as Record<string, Cell>).amount ?? '0.00')
      : '0.00';
    return {
      title: 'GDAS weekly summary',
      subtitle: `Business dates covered: ${covered.join(', ')}`,
      generatedAt: new Date().toISOString(),
      highlights: [
        { label: 'Sales (all stores)', value: net },
        { label: 'Revenue (all units)', value: String(revenue.totals?.revenue ?? '0.00') },
        { label: 'Cash collected', value: String(revenue.totals?.cash ?? '0.00') },
        { label: 'Customers owe', value: String(recv[0]?.rows[0]?.total ?? '0.00') },
      ],
      sections: [
        { title: 'Sales by store', ...byStore },
        { title: 'Sales by payment method', ...byMethod },
        { title: 'Top 10 products', ...top },
        { title: 'Gross profit and margin by store', ...profit },
        revenue,
        ...stock,
        {
          title: 'Purchasing',
          columns: [text('what', 'What'), text('value', 'Number or value')],
          rows: [
            { what: 'Orders sent to vendors', value: String(posSent) },
            { what: 'Deliveries received', value: String(posReceived) },
            { what: 'Open orders (count)', value: String(openPos._count) },
            { what: 'Open orders (value)', value: money(openPos._sum.total) },
          ],
        },
        { title: 'Supply orders delivered', ...orders },
        {
          title: 'Farms',
          columns: [
            text('crop', 'Harvest (marketable kg)'),
            { key: 'kg', label: 'Kilograms', type: 'qty' },
          ],
          rows: harvests.map((h) => ({ crop: h.crop, kg: dec(h.kg).toFixed(3) })),
          note: `${treatments} treatments done. ${overdueTasks} farm tasks are overdue.`,
        },
        {
          title: 'Farm sales waiting for a price',
          columns: [
            text('number', 'Sale'),
            text('farm', 'Farm'),
            { key: 'date', label: 'Day', type: 'date' },
            { key: 'kg', label: 'Kilograms', type: 'qty' },
          ],
          rows: unpriced.map((s) => ({
            number: s.number,
            farm: s.farm.name,
            date: dateToBd(s.date),
            kg: s.qtySold.toFixed(3),
          })),
          note:
            unpriced.length === 0
              ? 'Every farm sale has a price.'
              : 'A sale counts as revenue only once the Admin or Operations Manager prices it.',
        },
        ...recv,
        {
          title: 'Advisory',
          columns: [text('what', 'What'), whole('count', 'How many')],
          rows: [
            { what: 'Consultations', count: consultations },
            { what: 'Prescriptions', count: prescriptions },
          ],
        },
        payroll,
      ],
    };
  }

  // ------------------------------------------------------------------------------------------------ the month-end pack

  async monthEnd(month: string): Promise<SummaryContent> {
    const from = `${month}-01`;
    const [y, m] = month.split('-').map(Number) as [number, number];
    const to = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
    const prev = comparisonRange({ from, to }, 'previous');
    const [pnls, prevPnls, revenue, stock, recv, payroll, remit] = await Promise.all([
      this.figures.unitPnls({ from, to }),
      this.figures.unitPnls(prev),
      this.revenueByUnit(from, to),
      this.stockSection(),
      this.receivablesSection(),
      this.payrollSection(from, to),
      this.remittances(from, to),
    ]);
    const scope: SalesScope = { from, to, locationIds: null };
    const [top, store] = await Promise.all([
      topProducts(this.prisma, scope, 10),
      profitBy(this.prisma, 'store', scope),
    ]);
    const waste = await this.prisma.supplyWaste
      .groupBy({
        by: ['stage'],
        where: { at: { gte: bdToDate(from), lt: bdToDate(addBusinessDays(to, 1)) } },
        _sum: { qtyKg: true },
      })
      .catch(() => []);
    const before = new Map(prevPnls.map((p) => [p.unitId, p]));
    const consolidated = pnls.reduce(
      (a, u) => ({
        revenue: a.revenue.plus(u.revenue),
        cos: a.cos.plus(u.costOfSales),
        exp: a.exp.plus(u.expensesTotal),
        pay: a.pay.plus(u.payrollCost),
        out: a.out.plus(u.internalTransfersOutAtCost),
        result: a.result.plus(u.operatingResult),
      }),
      { revenue: dec(0), cos: dec(0), exp: dec(0), pay: dec(0), out: dec(0), result: dec(0) },
    );
    return {
      title: 'GDAS month-end pack',
      subtitle: `Month: ${month}`,
      generatedAt: new Date().toISOString(),
      highlights: [
        { label: 'Revenue', value: money(consolidated.revenue.toString()) },
        { label: 'Result', value: money(consolidated.result.toString()) },
        { label: 'Customers owe', value: String(recv[0]?.rows[0]?.total ?? '0.00') },
      ],
      sections: [
        revenue,
        {
          title: 'Profit and loss by unit',
          columns: [
            text('unit', 'Unit'),
            cash('revenue', 'Revenue'),
            cash('cos', 'Cost of sales'),
            cash('gross', 'Gross profit'),
            cash('exp', 'Expenses'),
            cash('pay', 'Payroll'),
            cash('out', 'Moved out at cost'),
            cash('result', 'Result'),
            cash('prev', 'Last month result'),
          ],
          rows: pnls.map((u) => ({
            unit: u.name,
            revenue: u.revenue,
            cos: u.costOfSales,
            gross: u.grossProfit,
            exp: u.expensesTotal,
            pay: u.payrollCost,
            out: u.internalTransfersOutAtCost,
            result: u.operatingResult,
            prev: before.get(u.unitId)?.operatingResult ?? null,
          })),
          totals: {
            unit: 'All units',
            revenue: money(consolidated.revenue.toString()),
            cos: money(consolidated.cos.toString()),
            exp: money(consolidated.exp.toString()),
            pay: money(consolidated.pay.toString()),
            out: money(consolidated.out.toString()),
            result: money(consolidated.result.toString()),
          },
          note: 'Stock moved between units is valued at cost and cancels out across all units.',
        },
        { title: 'Gross profit and margin by store', ...store },
        ...recv,
        payroll,
        remit,
        ...stock,
        { title: 'Top 10 products', ...top },
        {
          title: 'Supply waste by stage',
          columns: [text('stage', 'Stage'), { key: 'kg', label: 'Kilograms', type: 'qty' }],
          rows: waste.map((w) => ({
            stage: w.stage,
            kg: dec((w._sum.qtyKg ?? 0).toString()).toFixed(3),
          })),
        },
      ],
    };
  }

  /** PAYE, pension, NHF and NSITF owed for the month (docs/modules/payroll.md §6). */
  private async remittances(from: BusinessDate, to: BusinessDate): Promise<SummarySection> {
    const r = await this.prisma.$queryRaw<Record<string, string>[]>(Prisma.sql`
      SELECT COALESCE(SUM(pl.paye),0)::text AS paye, COALESCE(SUM(pl."pensionEmployee"),0)::text AS pe,
        COALESCE(SUM(pl."pensionEmployer"),0)::text AS pr, COALESCE(SUM(pl.nhf),0)::text AS nhf, COALESCE(SUM(pl.nsitf),0)::text AS nsitf
      FROM payroll_lines pl JOIN payroll_runs pr ON pr.id = pl."runId"
      WHERE pr.status IN ('APPROVED','PARTIALLY_PAID','PAID','LOCKED') AND pr."payDate" BETWEEN ${bdToDate(from)} AND ${bdToDate(to)}`);
    const x = r[0] ?? {};
    return {
      title: 'Tax and pension owed for the month',
      columns: [text('what', 'What'), cash('amount', 'Amount')],
      rows: [
        { what: 'PAYE (income tax)', amount: money(x.paye) },
        { what: 'Pension, taken from pay', amount: money(x.pe) },
        { what: 'Pension, paid by GDAS', amount: money(x.pr) },
        { what: 'NHF', amount: money(x.nhf) },
        { what: 'NSITF', amount: money(x.nsitf) },
      ],
    };
  }
}
