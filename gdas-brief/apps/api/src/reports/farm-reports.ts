import {
  type MoneyDecimal,
  businessDate,
  cycleYield,
  dec,
  germinationPct,
  plotHectares,
  startOfBusinessWeek,
  toQtyString,
  startOfBusinessDay,
} from '@gdas/shared';
import { bdToDate, dateToBd } from '../common/business-date';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { Cell, ReportResult } from './sales-reports';

/**
 * The farm reports (docs/modules/farms.md §9). Quantities and activities only: the farm manager runs these for their own farm,
 * the Admin and Operations Manager for both. Cost, income and profit of a crop cycle are a separate report for the last two.
 */

export interface FarmScope {
  from: string;
  to: string;
  /** Farm stores the caller may look at; `null` is every farm. */
  locationIds: string[] | null;
}
type Part = Pick<ReportResult, 'columns' | 'rows' | 'totals' | 'note'>;

const farmWhere = (s: FarmScope): Prisma.FarmWhereInput =>
  s.locationIds ? { locationId: { in: s.locationIds } } : {};
const range = (s: FarmScope) => ({ gte: bdToDate(s.from), lte: bdToDate(s.to) });
const kg = (v: { toString(): string } | null | undefined) => (v ? v.toString() : '0');

/** Crop cycles that were going at any time in the period, with what they have yielded so far. */
export async function cycleSummaryReport(prisma: PrismaService, s: FarmScope): Promise<Part> {
  const cycles = await prisma.cropCycle.findMany({
    where: {
      farm: farmWhere(s),
      startDate: { lte: bdToDate(s.to) },
      OR: [{ closedAt: null }, { closedAt: { gte: startOfBusinessDay(s.from) } }],
    },
    include: {
      crop: { select: { name: true } },
      plot: { select: { code: true, areaM2: true } },
      farm: { select: { name: true } },
      harvests: { select: { marketableQty: true, wasteQty: true } },
    },
    orderBy: [{ startDate: 'desc' }, { number: 'asc' }],
  });
  const rows = cycles.map((c) => {
    const marketable = c.harvests.reduce((a, h) => a + Number(h.marketableQty), 0);
    const waste = c.harvests.reduce((a, h) => a + Number(h.wasteQty), 0);
    const y = cycleYield({
      marketableQty: marketable.toFixed(3),
      wasteQty: waste.toFixed(3),
      plotAreasM2: [c.plot.areaM2.toString()],
    });
    return {
      cycle: c.number,
      farm: c.farm.name,
      plot: c.plot.code,
      crop: c.crop.name,
      status: c.status,
      startDate: dateToBd(c.startDate),
      expectedHarvest: c.expectedHarvestDate ? dateToBd(c.expectedHarvestDate) : null,
      marketableKg: y.totalMarketable,
      wasteKg: y.totalWaste,
      kgPerHectare: y.perHectare,
      wastePct: y.wastePct,
    } as Record<string, Cell>;
  });
  return {
    columns: [
      { key: 'cycle', label: 'Crop cycle', type: 'text' },
      { key: 'farm', label: 'Farm', type: 'text' },
      { key: 'plot', label: 'Plot', type: 'text' },
      { key: 'crop', label: 'Crop', type: 'text' },
      { key: 'status', label: 'Stage', type: 'text' },
      { key: 'startDate', label: 'Started', type: 'date' },
      { key: 'expectedHarvest', label: 'Expected harvest', type: 'date' },
      { key: 'marketableKg', label: 'Marketable (kg)', type: 'qty' },
      { key: 'wasteKg', label: 'Waste (kg)', type: 'qty' },
      { key: 'kgPerHectare', label: 'Kg per hectare', type: 'qty' },
      { key: 'wastePct', label: 'Waste %', type: 'percent' },
    ],
    rows,
  };
}

/** Yield by crop across the cycles harvested in the period: how much per hectare, and how much was wasted. */
export async function yieldReport(prisma: PrismaService, s: FarmScope): Promise<Part> {
  const harvests = await prisma.harvest.findMany({
    where: { date: range(s), cropCycle: { farm: farmWhere(s) } },
    include: {
      cropCycle: {
        select: {
          id: true,
          plotId: true,
          crop: { select: { name: true } },
          plot: { select: { areaM2: true } },
        },
      },
    },
  });
  const byCrop = new Map<
    string,
    { marketable: number; waste: number; cycles: Set<string>; plots: Map<string, string> }
  >();
  for (const h of harvests) {
    const name = h.cropCycle.crop.name;
    const g = byCrop.get(name) ?? { marketable: 0, waste: 0, cycles: new Set(), plots: new Map() };
    g.marketable += Number(h.marketableQty);
    g.waste += Number(h.wasteQty);
    g.cycles.add(h.cropCycle.id);
    g.plots.set(h.cropCycle.plotId, h.cropCycle.plot.areaM2.toString());
    byCrop.set(name, g);
  }
  const rows = [...byCrop.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([crop, g]) => {
      const y = cycleYield({
        marketableQty: g.marketable.toFixed(3),
        wasteQty: g.waste.toFixed(3),
        plotAreasM2: [...g.plots.values()],
      });
      const ha = [...g.plots.values()].reduce((a, m2) => a + Number(plotHectares(m2)), 0);
      return {
        crop,
        cycles: g.cycles.size,
        hectares: ha.toFixed(3),
        marketableKg: y.totalMarketable,
        wasteKg: y.totalWaste,
        kgPerHectare: y.perHectare,
        wastePct: y.wastePct,
      } as Record<string, Cell>;
    });
  return {
    columns: [
      { key: 'crop', label: 'Crop', type: 'text' },
      { key: 'cycles', label: 'Cycles', type: 'int' },
      { key: 'hectares', label: 'Hectares', type: 'qty' },
      { key: 'marketableKg', label: 'Marketable (kg)', type: 'qty' },
      { key: 'wasteKg', label: 'Waste (kg)', type: 'qty' },
      { key: 'kgPerHectare', label: 'Kg per hectare', type: 'qty' },
      { key: 'wastePct', label: 'Waste %', type: 'percent' },
    ],
    rows,
  };
}

/** Every treatment done in the period, with what was used. */
export async function treatmentsReport(prisma: PrismaService, s: FarmScope): Promise<Part> {
  const rows = await prisma.treatment.findMany({
    where: { status: 'DONE', appliedAt: range(s), cropCycle: { farm: farmWhere(s) } },
    include: {
      product: { select: { name: true, baseUom: true } },
      cropCycle: {
        select: {
          number: true,
          crop: { select: { name: true } },
          farm: { select: { name: true } },
        },
      },
    },
    orderBy: [{ appliedAt: 'desc' }, { number: 'asc' }],
  });
  return {
    columns: [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'number', label: 'Treatment', type: 'text' },
      { key: 'farm', label: 'Farm', type: 'text' },
      { key: 'cycle', label: 'Crop cycle', type: 'text' },
      { key: 'crop', label: 'Crop', type: 'text' },
      { key: 'product', label: 'Product', type: 'text' },
      { key: 'kind', label: 'Kind', type: 'text' },
      { key: 'qty', label: 'Quantity used', type: 'qty' },
      { key: 'uom', label: 'Unit', type: 'text' },
      { key: 'problem', label: 'Problem', type: 'text' },
      { key: 'operator', label: 'Operator', type: 'text' },
    ],
    rows: rows.map((t) => ({
      date: dateToBd(t.appliedAt),
      number: t.number,
      farm: t.cropCycle.farm.name,
      cycle: t.cropCycle.number,
      crop: t.cropCycle.crop.name,
      product: t.product.name,
      kind: t.kind,
      qty: kg(t.qtyUsedBase),
      uom: t.product.baseUom,
      problem: t.problemText,
      operator: t.operatorName,
    })),
  };
}

/** Where the harvests of the period went: store, supply, direct sale, waste, and what is still to be shared out. */
export async function harvestDestinationsReport(
  prisma: PrismaService,
  s: FarmScope,
): Promise<Part> {
  const harvests = await prisma.harvest.findMany({
    where: { date: range(s), cropCycle: { farm: farmWhere(s) } },
    include: {
      allocations: { select: { destination: true, qty: true } },
      cropCycle: { select: { crop: { select: { name: true } }, farm: { select: { name: true } } } },
    },
    orderBy: [{ date: 'desc' }, { number: 'asc' }],
  });
  // Quantities are exact decimals, never floating point (CLAUDE.md rule 3).
  const rows = harvests.map((h) => {
    const by = (d: string) =>
      h.allocations
        .filter((a) => a.destination === d)
        .reduce((a, x) => a.plus(x.qty.toString()), dec(0));
    const allocated = h.allocations.reduce((a, x) => a.plus(x.qty.toString()), dec(0));
    return {
      date: dateToBd(h.date),
      harvest: h.number,
      farm: h.cropCycle.farm.name,
      crop: h.cropCycle.crop.name,
      marketableKg: dec(h.marketableQty.toString()).toFixed(3),
      store: by('STORE').toFixed(3),
      supply: by('SUPPLY').toFixed(3),
      directSale: by('DIRECT_SALE').toFixed(3),
      waste: by('WASTE').toFixed(3),
      remaining: dec(h.marketableQty.toString()).minus(allocated).toFixed(3),
    } as Record<string, Cell>;
  });
  const sum = (k: string) => rows.reduce((a, r) => a.plus(String(r[k] ?? 0)), dec(0)).toFixed(3);
  return {
    columns: [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'harvest', label: 'Harvest', type: 'text' },
      { key: 'farm', label: 'Farm', type: 'text' },
      { key: 'crop', label: 'Crop', type: 'text' },
      { key: 'marketableKg', label: 'Marketable (kg)', type: 'qty' },
      { key: 'store', label: 'To stores (kg)', type: 'qty' },
      { key: 'supply', label: 'To supply (kg)', type: 'qty' },
      { key: 'directSale', label: 'Sold direct (kg)', type: 'qty' },
      { key: 'waste', label: 'Waste (kg)', type: 'qty' },
      { key: 'remaining', label: 'Still to share out (kg)', type: 'qty' },
    ],
    rows,
    totals: {
      harvest: 'Total',
      marketableKg: sum('marketableKg'),
      store: sum('store'),
      supply: sum('supply'),
      directSale: sum('directSale'),
      waste: sum('waste'),
      remaining: sum('remaining'),
    },
  };
}

/**
 * Harvest to sale, per crop cycle (docs/13 #7 and C8): what was harvested, sent to the stores and to supply, sold direct,
 * wasted and still to share out, so produce that goes missing between harvest and sale stands out. Sales recorded with
 * no harvest (Admin or Operations Manager, with a reason) are listed per farm and crop beneath, because nothing checks
 * them against what was grown. Quantities only.
 */
export async function harvestReconciliationReport(
  prisma: PrismaService,
  s: FarmScope,
): Promise<Part> {
  const harvests = await prisma.harvest.findMany({
    where: { date: range(s), cropCycle: { farm: farmWhere(s) } },
    include: {
      allocations: { select: { destination: true, qty: true } },
      cropCycle: {
        select: {
          id: true,
          number: true,
          crop: { select: { name: true } },
          farm: { select: { name: true } },
        },
      },
    },
  });
  type Acc = Record<
    'harvested' | 'store' | 'supply' | 'directSale' | 'waste',
    ReturnType<typeof dec>
  >;
  const cycles = new Map<string, { farm: string; cycle: string; crop: string; acc: Acc }>();
  for (const h of harvests) {
    const c = h.cropCycle;
    const row = cycles.get(c.id) ?? {
      farm: c.farm.name,
      cycle: c.number,
      crop: c.crop.name,
      acc: { harvested: dec(0), store: dec(0), supply: dec(0), directSale: dec(0), waste: dec(0) },
    };
    row.acc.harvested = row.acc.harvested.plus(h.marketableQty.toString());
    for (const a of h.allocations) {
      const k = (
        { STORE: 'store', SUPPLY: 'supply', DIRECT_SALE: 'directSale', WASTE: 'waste' } as const
      )[a.destination];
      if (k) row.acc[k] = row.acc[k].plus(a.qty.toString());
    }
    cycles.set(c.id, row);
  }
  const rows: Record<string, Cell>[] = [...cycles.values()]
    .sort((a, b) => a.farm.localeCompare(b.farm) || a.cycle.localeCompare(b.cycle))
    .map((r) => {
      const shared = r.acc.store.plus(r.acc.supply).plus(r.acc.directSale).plus(r.acc.waste);
      return {
        farm: r.farm,
        cycle: r.cycle,
        crop: r.crop,
        harvested: r.acc.harvested.toFixed(3),
        store: r.acc.store.toFixed(3),
        supply: r.acc.supply.toFixed(3),
        directSale: r.acc.directSale.toFixed(3),
        waste: r.acc.waste.toFixed(3),
        unallocated: r.acc.harvested.minus(shared).toFixed(3),
        noHarvestSales: null,
      };
    });
  const loose = await prisma.farmSale.findMany({
    where: { harvestId: null, status: { not: 'CANCELLED' }, date: range(s), farm: farmWhere(s) },
    select: { qtySold: true, farm: { select: { name: true } }, cropId: true },
  });
  const cropNames = new Map(
    (
      await prisma.crop.findMany({
        where: {
          id: { in: [...new Set(loose.map((x) => x.cropId).filter((x): x is string => !!x))] },
        },
        select: { id: true, name: true },
      })
    ).map((c) => [c.id, c.name]),
  );
  const looseBy = new Map<string, ReturnType<typeof dec>>();
  for (const x of loose) {
    const k = `${x.farm.name}|${x.cropId ? (cropNames.get(x.cropId) ?? '') : 'No crop given'}`;
    looseBy.set(k, (looseBy.get(k) ?? dec(0)).plus(x.qtySold.toString()));
  }
  for (const [k, v] of looseBy) {
    const [farm, crop] = k.split('|') as [string, string];
    rows.push({
      farm,
      cycle: 'Sold with no harvest',
      crop,
      harvested: null,
      store: null,
      supply: null,
      directSale: null,
      waste: null,
      unallocated: null,
      noHarvestSales: v.toFixed(3),
    });
  }
  const sum = (k: string) => rows.reduce((a, r) => a.plus(String(r[k] ?? 0)), dec(0)).toFixed(3);
  return {
    columns: [
      { key: 'farm', label: 'Farm', type: 'text' },
      { key: 'cycle', label: 'Crop cycle', type: 'text' },
      { key: 'crop', label: 'Crop', type: 'text' },
      { key: 'harvested', label: 'Harvested (kg)', type: 'qty' },
      { key: 'store', label: 'To stores (kg)', type: 'qty' },
      { key: 'supply', label: 'To supply (kg)', type: 'qty' },
      { key: 'directSale', label: 'Sold direct (kg)', type: 'qty' },
      { key: 'waste', label: 'Wasted (kg)', type: 'qty' },
      { key: 'unallocated', label: 'Not accounted for (kg)', type: 'qty' },
      { key: 'noHarvestSales', label: 'Sold with no harvest (kg)', type: 'qty' },
    ],
    rows,
    totals: {
      farm: 'Total',
      harvested: sum('harvested'),
      store: sum('store'),
      supply: sum('supply'),
      directSale: sum('directSale'),
      waste: sum('waste'),
      unallocated: sum('unallocated'),
      noHarvestSales: sum('noHarvestSales'),
    },
    note: 'Harvests dated in the period. "Not accounted for" is harvested produce not yet sent, sold or wasted; a gap that stays is worth asking about.',
  };
}

/** How well each sowing germinated. The percentage is worked out from the counts. */
export async function germinationReport(prisma: PrismaService, s: FarmScope): Promise<Part> {
  const batches = await prisma.nurseryBatch.findMany({
    where: { sowDate: range(s), farm: farmWhere(s) },
    include: { farm: { select: { name: true } } },
    orderBy: [{ sowDate: 'desc' }, { number: 'asc' }],
  });
  const crops = new Map(
    (
      await prisma.crop.findMany({
        where: { id: { in: [...new Set(batches.map((b) => b.cropId))] } },
        select: { id: true, name: true },
      })
    ).map((c) => [c.id, c.name]),
  );
  return {
    columns: [
      { key: 'sowDate', label: 'Sown', type: 'date' },
      { key: 'number', label: 'Batch', type: 'text' },
      { key: 'farm', label: 'Farm', type: 'text' },
      { key: 'crop', label: 'Crop', type: 'text' },
      { key: 'variety', label: 'Variety', type: 'text' },
      { key: 'sown', label: 'Sown', type: 'int' },
      { key: 'germinated', label: 'Germinated', type: 'int' },
      { key: 'germinationPct', label: 'Germination %', type: 'percent' },
    ],
    rows: batches.map((b) => ({
      sowDate: dateToBd(b.sowDate),
      number: b.number,
      farm: b.farm.name,
      crop: crops.get(b.cropId) ?? '',
      variety: b.varietyText,
      sown: b.qtySown,
      germinated: b.numberGerminated,
      germinationPct:
        b.numberGerminated === null ? null : germinationPct(b.numberGerminated, b.qtySown),
    })),
  };
}

/** Tasks still open on or before the end of the period, late ones first. */
export async function tasksReport(prisma: PrismaService, s: FarmScope): Promise<Part> {
  const today = businessDate();
  const rows = await prisma.farmTask.findMany({
    where: { status: 'OPEN', dueDate: { lte: bdToDate(s.to) }, farm: farmWhere(s) },
    include: { farm: { select: { name: true } } },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
  });
  return {
    columns: [
      { key: 'dueDate', label: 'Due', type: 'date' },
      { key: 'farm', label: 'Farm', type: 'text' },
      { key: 'title', label: 'Task', type: 'text' },
      { key: 'type', label: 'Kind', type: 'text' },
      { key: 'assignee', label: 'Assigned to', type: 'text' },
      { key: 'late', label: 'Late', type: 'text' },
    ],
    rows: rows.map((t) => ({
      dueDate: dateToBd(t.dueDate),
      farm: t.farm.name,
      title: t.title,
      type: t.type,
      assignee: t.assignedToName,
      late: dateToBd(t.dueDate) < today ? 'Yes' : '',
    })),
  };
}

/**
 * D40: water pumped onto the farms in the period, by day, week, month or farm. Voided entries are left out. Quantities only,
 * so the farm manager runs it for their own farm and the Admin and Operations Manager for every farm.
 */
export async function waterReport(
  prisma: PrismaService,
  s: FarmScope,
  groupBy: string = 'day',
): Promise<Part> {
  const rows = await prisma.waterPumping.findMany({
    where: { voidedAt: null, date: range(s), farm: farmWhere(s) },
    include: { farm: { select: { name: true } } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  });
  const keyOf = (r: (typeof rows)[number]): [string, string] => {
    const day = dateToBd(r.date);
    switch (groupBy) {
      case 'week':
        return [`${startOfBusinessWeek(day)}|${r.farmId}`, startOfBusinessWeek(day)];
      case 'month':
        return [`${day.slice(0, 7)}|${r.farmId}`, day.slice(0, 7)];
      case 'farm':
        return [r.farmId, ''];
      default:
        return [`${day}|${r.farmId}`, day];
    }
  };
  const groups = new Map<
    string,
    { period: string; farm: string; entries: number; minutes: number; litres: MoneyDecimal }
  >();
  for (const r of rows) {
    const [k, period] = keyOf(r);
    const g = groups.get(k) ?? {
      period,
      farm: r.farm.name,
      entries: 0,
      minutes: 0,
      litres: dec(0),
    };
    g.entries += 1;
    g.minutes += r.minutes;
    g.litres = g.litres.plus(r.volumeLitres.toString());
    groups.set(k, g);
  }
  const hours = (m: number) => dec(m).div(60).toDecimalPlaces(2).toFixed(2);
  const out = [...groups.values()];
  const totalLitres = out.reduce((a, g) => a.plus(g.litres), dec(0));
  const totalMinutes = out.reduce((a, g) => a + g.minutes, 0);
  const periodLabel =
    groupBy === 'week'
      ? 'Week from'
      : groupBy === 'month'
        ? 'Month'
        : groupBy === 'farm'
          ? ''
          : 'Day';
  return {
    columns: [
      ...(periodLabel
        ? [
            {
              key: 'period',
              label: periodLabel,
              type: (groupBy === 'month' ? 'text' : 'date') as 'text' | 'date',
            },
          ]
        : []),
      { key: 'farm', label: 'Farm', type: 'text' },
      { key: 'entries', label: 'Entries', type: 'int' },
      { key: 'hours', label: 'Hours pumped', type: 'qty' },
      { key: 'litres', label: 'Litres', type: 'qty' },
      { key: 'cubicMetres', label: 'Cubic metres (m³)', type: 'qty' },
    ],
    rows: out.map((g) => ({
      ...(periodLabel ? { period: g.period } : {}),
      farm: g.farm,
      entries: g.entries,
      hours: hours(g.minutes),
      litres: toQtyString(g.litres),
      cubicMetres: toQtyString(g.litres.div(1000)),
    })),
    totals: {
      ...(periodLabel ? { period: 'Total' } : { farm: 'Total' }),
      entries: rows.length,
      hours: hours(totalMinutes),
      litres: toQtyString(totalLitres),
      cubicMetres: toQtyString(totalLitres.div(1000)),
    },
    note: 'Volume is the pump rate times how long it ran, as recorded on the farm. Voided entries are left out.',
  };
}
