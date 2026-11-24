import { businessDate, cycleYield, germinationPct, plotHectares } from '@gdas/shared';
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
      OR: [{ closedAt: null }, { closedAt: { gte: bdToDate(s.from) } }],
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
  const rows = harvests.map((h) => {
    const by = (d: string) =>
      h.allocations.filter((a) => a.destination === d).reduce((a, x) => a + Number(x.qty), 0);
    const allocated = h.allocations.reduce((a, x) => a + Number(x.qty), 0);
    return {
      date: dateToBd(h.date),
      harvest: h.number,
      farm: h.cropCycle.farm.name,
      crop: h.cropCycle.crop.name,
      marketableKg: Number(h.marketableQty).toFixed(3),
      store: by('STORE').toFixed(3),
      supply: by('SUPPLY').toFixed(3),
      directSale: by('DIRECT_SALE').toFixed(3),
      waste: by('WASTE').toFixed(3),
      remaining: (Number(h.marketableQty) - allocated).toFixed(3),
    } as Record<string, Cell>;
  });
  const sum = (k: string) => rows.reduce((a, r) => a + Number(r[k] ?? 0), 0).toFixed(3);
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
