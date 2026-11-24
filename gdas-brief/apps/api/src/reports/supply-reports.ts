import { dec, toMoneyString } from '@gdas/shared';
import { bdToDate, dateToBd } from '../common/business-date';
import type { PrismaService } from '../prisma/prisma.service';
import { orderResult } from '../supply/supply-result';
import type { Cell, ReportColumn, ReportResult } from './sales-reports';

/**
 * The supply reports (docs/modules/supply.md §5 and §7). The supply officer's versions are in kilograms; the Admin and Operations
 * Manager's add the prices, costs and profit. `money` says which version is being built, and it is decided from the caller's role,
 * so a money column is never built for anyone else.
 */

export interface SupplyScope {
  from: string;
  to: string;
  money: boolean;
}
type Part = Pick<ReportResult, 'columns' | 'rows' | 'totals' | 'note'>;
const range = (s: SupplyScope) => ({ gte: bdToDate(s.from), lte: bdToDate(s.to) });
const num = (v: { toString(): string } | null | undefined) => Number(v?.toString() ?? 0);
const kg3 = (n: number) => n.toFixed(3);

/** The weekly sheet: one row for each collection in the period (docs/modules/supply.md §5). */
export async function weeklyTrackerReport(prisma: PrismaService, s: SupplyScope): Promise<Part> {
  const rows = await prisma.supplySourcing.findMany({
    where: { collectedAt: range(s), line: { supplyOrder: { status: { not: 'CANCELLED' } } } },
    include: {
      source: { select: { name: true } },
      line: {
        select: {
          product: { select: { name: true } },
          supplyOrder: {
            select: {
              number: true,
              destinationType: true,
              customer: { select: { name: true } },
              destinationLocationId: true,
            },
          },
        },
      },
    },
    orderBy: [{ collectedAt: 'asc' }, { createdAt: 'asc' }],
  });
  const stores = new Map(
    (
      await prisma.location.findMany({
        where: {
          id: {
            in: rows
              .map((r) => r.line.supplyOrder.destinationLocationId)
              .filter((x): x is string => x !== null),
          },
        },
        select: { id: true, name: true },
      })
    ).map((l) => [l.id, l.name]),
  );
  const columns: ReportColumn[] = [
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'order', label: 'Order', type: 'text' },
    { key: 'source', label: 'Source', type: 'text' },
    { key: 'vegetable', label: 'Vegetable', type: 'text' },
    { key: 'collectedKg', label: 'Collected (kg)', type: 'qty' },
    { key: 'wasteAtPickupKg', label: 'Waste at pickup (kg)', type: 'qty' },
    { key: 'goodKg', label: 'Good (kg)', type: 'qty' },
    { key: 'destination', label: 'Destination', type: 'text' },
  ];
  if (s.money)
    columns.push(
      { key: 'purchasePricePerKg', label: 'Price per kg', type: 'money' },
      { key: 'totalPurchaseCost', label: 'Purchase cost', type: 'money' },
    );
  const out = rows.map((r) => {
    const o = r.line.supplyOrder;
    const base: Record<string, Cell> = {
      date: dateToBd(r.collectedAt),
      order: o.number,
      source: r.source.name,
      vegetable: r.line.product.name,
      collectedKg: r.qtyCollectedKg.toString(),
      wasteAtPickupKg: r.wasteAtPickupKg.toString(),
      goodKg: kg3(num(r.qtyCollectedKg) - num(r.wasteAtPickupKg)),
      destination: o.customer?.name ?? stores.get(o.destinationLocationId ?? '') ?? '',
    };
    if (s.money) {
      base.purchasePricePerKg = r.purchasePricePerKg?.toString() ?? null;
      base.totalPurchaseCost = r.totalPurchaseCost?.toString() ?? null;
    }
    return base;
  });
  const total = (k: string) => out.reduce((a, r) => a + Number(r[k] ?? 0), 0);
  const totals: Record<string, Cell> = {
    source: 'Total',
    collectedKg: kg3(total('collectedKg')),
    wasteAtPickupKg: kg3(total('wasteAtPickupKg')),
    goodKg: kg3(total('goodKg')),
  };
  if (s.money) totals.totalPurchaseCost = toMoneyString(dec(total('totalPurchaseCost').toFixed(2)));
  return { columns, rows: out, totals };
}

/** What was lost, by stage: at pickup, on the road, in holding, and what buyers turned away. */
export async function wasteReport(prisma: PrismaService, s: SupplyScope): Promise<Part> {
  const [pickup, others, collected] = await Promise.all([
    prisma.supplySourcing.aggregate({
      where: { collectedAt: range(s), line: { supplyOrder: { status: { not: 'CANCELLED' } } } },
      _sum: { wasteAtPickupKg: true },
    }),
    prisma.supplyWaste.groupBy({
      by: ['stage'],
      where: { at: { gte: bdToDate(s.from), lt: new Date(bdToDate(s.to).getTime() + 86_400_000) } },
      _sum: { qtyKg: true },
      _count: true,
    }),
    prisma.supplySourcing.aggregate({
      where: { collectedAt: range(s), line: { supplyOrder: { status: { not: 'CANCELLED' } } } },
      _sum: { qtyCollectedKg: true },
    }),
  ]);
  const stage = (st: string) => others.find((o) => o.stage === st);
  const all: [string, string, number][] = [
    ['PICKUP', 'Sorted out at pickup', num(pickup._sum.wasteAtPickupKg)],
    ['TRANSIT', 'Lost on the road', num(stage('TRANSIT')?._sum.qtyKg)],
    ['HOLDING', 'Lost in holding', num(stage('HOLDING')?._sum.qtyKg)],
    ['DELIVERY_REJECT', 'Turned away by the buyer', num(stage('DELIVERY_REJECT')?._sum.qtyKg)],
  ];
  const totalCollected = num(collected._sum.qtyCollectedKg);
  const lost = all.reduce((a, x) => a + x[2], 0);
  return {
    columns: [
      { key: 'stage', label: 'Where it was lost', type: 'text' },
      { key: 'kg', label: 'Kilograms', type: 'qty' },
      { key: 'pct', label: 'Of what was collected', type: 'percent' },
    ],
    rows: all.map(([, label, n]) => ({
      stage: label,
      kg: kg3(n),
      pct: totalCollected > 0 ? ((n / totalCollected) * 100).toFixed(2) : null,
    })),
    totals: {
      stage: 'Total',
      kg: kg3(lost),
      pct: totalCollected > 0 ? ((lost / totalCollected) * 100).toFixed(2) : null,
    },
    note: `Collected in the period: ${kg3(totalCollected)} kg.`,
  };
}

/** Orders delivered in the period, against the date the buyer asked for. */
export async function deliveriesReport(prisma: PrismaService, s: SupplyScope): Promise<Part> {
  const orders = await prisma.supplyOrder.findMany({
    where: {
      acceptance: {
        is: {
          deliveredAt: {
            gte: bdToDate(s.from),
            lt: new Date(bdToDate(s.to).getTime() + 86_400_000),
          },
        },
      },
    },
    include: {
      acceptance: true,
      customer: { select: { name: true } },
      lines: { select: { qtyAcceptedKg: true, qtyRejectedKg: true } },
    },
    orderBy: { orderDate: 'asc' },
  });
  const rows = orders.map((o) => {
    const delivered = dateToBd(o.acceptance!.deliveredAt);
    const required = o.requiredDate ? dateToBd(o.requiredDate) : null;
    const late =
      required && delivered > required
        ? Math.round((Date.parse(delivered) - Date.parse(required)) / 86_400_000)
        : 0;
    return {
      order: o.number,
      buyer: o.customer?.name ?? 'Own store',
      required,
      delivered,
      daysLate: late,
      onTime: required ? (late === 0 ? 'Yes' : 'No') : '',
      acceptedKg: kg3(o.lines.reduce((a, l) => a + num(l.qtyAcceptedKg), 0)),
      rejectedKg: kg3(o.lines.reduce((a, l) => a + num(l.qtyRejectedKg), 0)),
    } as Record<string, Cell>;
  });
  return {
    columns: [
      { key: 'order', label: 'Order', type: 'text' },
      { key: 'buyer', label: 'Buyer', type: 'text' },
      { key: 'required', label: 'Wanted by', type: 'date' },
      { key: 'delivered', label: 'Delivered', type: 'date' },
      { key: 'daysLate', label: 'Days late', type: 'int' },
      { key: 'onTime', label: 'On time', type: 'text' },
      { key: 'acceptedKg', label: 'Accepted (kg)', type: 'qty' },
      { key: 'rejectedKg', label: 'Rejected (kg)', type: 'qty' },
    ],
    rows,
  };
}

/** Cost, revenue and profit of each order delivered in the period. Admin and Operations Manager only. */
export async function orderProfitReport(prisma: PrismaService, s: SupplyScope): Promise<Part> {
  const orders = await prisma.supplyOrder.findMany({
    where: {
      acceptance: {
        is: {
          deliveredAt: {
            gte: bdToDate(s.from),
            lt: new Date(bdToDate(s.to).getTime() + 86_400_000),
          },
        },
      },
    },
    include: {
      customer: { select: { name: true } },
      lines: { include: { sourcings: true } },
      trips: true,
      waste: true,
    },
    orderBy: { orderDate: 'asc' },
  });
  const rows = orders.map((o) => {
    const r = orderResult(o);
    return {
      order: o.number,
      buyer: o.customer?.name ?? 'Own store',
      acceptedKg: r.acceptedKg,
      totalCost: r.totalCost,
      costPerKg: r.costPerKgAccepted,
      revenue: r.revenue,
      profit: r.profit,
      wastePct: r.wastePct,
    } as Record<string, Cell>;
  });
  const sum = (k: string) =>
    toMoneyString(dec(rows.reduce((a, r) => a + Number(r[k] ?? 0), 0).toFixed(2)));
  return {
    columns: [
      { key: 'order', label: 'Order', type: 'text' },
      { key: 'buyer', label: 'Buyer', type: 'text' },
      { key: 'acceptedKg', label: 'Accepted (kg)', type: 'qty' },
      { key: 'totalCost', label: 'Total cost', type: 'money' },
      { key: 'costPerKg', label: 'Cost per kg accepted', type: 'money' },
      { key: 'revenue', label: 'Revenue', type: 'money' },
      { key: 'profit', label: 'Profit', type: 'money' },
      { key: 'wastePct', label: 'Waste %', type: 'percent' },
    ],
    rows,
    totals: {
      order: 'Total',
      totalCost: sum('totalCost'),
      revenue: sum('revenue'),
      profit: sum('profit'),
    },
    note: 'An order to our own store has no revenue; its produce reaches the store at cost.',
  };
}
