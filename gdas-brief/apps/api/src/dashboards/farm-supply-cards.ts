import {
  allocationCheck,
  dec,
  formatBusinessDate,
  nextServiceDue,
  progressPct,
  startOfBusinessDay,
  endOfBusinessDay,
} from '@gdas/shared';
import { bdToDate, dateToBd } from '../common/business-date';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * The farm and supply parts of the dashboards (decision D25). Counts and kilograms only: nothing here carries a price, a cost or
 * a profit, so the same cards serve the farm manager, the supply officer and the managers. Worked out when asked for.
 */

export interface CardAttention {
  key: string;
  label: string;
  count: number;
  link: string;
  severity: 'info' | 'warning' | 'critical';
}

const addDays = (bd: string, n: number): string => {
  const d = bdToDate(bd);
  d.setUTCDate(d.getUTCDate() + n);
  return dateToBd(d);
};
const kg = (n: number) => n.toFixed(3);

export async function farmCard(
  prisma: PrismaService,
  opts: {
    locationIds: string[] | null;
    managers: boolean;
    userId: string;
    from: string;
    to: string;
    today: string;
  },
) {
  const farm = opts.locationIds ? { locationId: { in: opts.locationIds } } : {};
  const cycleFarm = { farm };
  const [cycles, tasks, planned, equipment, harvests, requisitions, queried, awaiting] =
    await Promise.all([
      prisma.cropCycle.groupBy({
        by: ['status'],
        where: { ...cycleFarm, status: { notIn: ['CLOSED', 'ABANDONED'] } },
        _count: true,
      }),
      prisma.farmTask.findMany({
        where: { farm, status: 'OPEN', dueDate: { lte: bdToDate(addDays(opts.today, 7)) } },
        select: { dueDate: true },
      }),
      prisma.treatment.count({
        where: {
          status: 'PLANNED',
          cropCycle: cycleFarm,
          appliedAt: {
            gte: startOfBusinessDay(opts.today),
            lt: endOfBusinessDay(addDays(opts.today, 7)),
          },
        },
      }),
      prisma.equipment.findMany({
        where: { farm, status: { not: 'RETIRED' }, serviceIntervalDays: { not: null } },
        select: { lastServicedAt: true, serviceIntervalDays: true },
      }),
      prisma.harvest.findMany({
        where: { cropCycle: cycleFarm, date: { gte: bdToDate(opts.from), lte: bdToDate(opts.to) } },
        include: { allocations: { select: { qty: true } } },
      }),
      prisma.requisition.count({
        where: {
          requestingLocationId: opts.locationIds ? { in: opts.locationIds } : undefined,
          status: opts.managers
            ? 'SUBMITTED'
            : { in: ['SUBMITTED', 'APPROVED', 'PARTIALLY_ISSUED'] },
        },
      }),
      prisma.expense.count({ where: { submittedById: opts.userId, status: 'QUERIED' } }),
      opts.managers ? prisma.expense.count({ where: { status: 'SUBMITTED' } }) : Promise.resolve(0),
    ]);
  const overdue = tasks.filter((t) => dateToBd(t.dueDate) < opts.today).length;
  const dueToday = tasks.filter((t) => dateToBd(t.dueDate) === opts.today).length;
  const serviceDue = equipment.filter((e) => {
    const due = nextServiceDue(
      e.lastServicedAt ? dateToBd(e.lastServicedAt) : null,
      e.serviceIntervalDays,
    );
    return due !== null && due <= opts.today;
  }).length;
  const harvestedKg = harvests.reduce((a, h) => a + Number(h.marketableQty), 0);
  const toShareOut = harvests.reduce(
    (a, h) =>
      a +
      Number(
        allocationCheck(
          h.marketableQty.toString(),
          h.allocations.map((x) => x.qty.toString()),
        ).remaining,
      ),
    0,
  );
  const card = {
    activeCycles: cycles.reduce((a, c) => a + c._count, 0),
    cyclesByStage: Object.fromEntries(cycles.map((c) => [c.status, c._count])),
    tasksDueToday: dueToday,
    tasksOverdue: overdue,
    treatmentsPlannedThisWeek: planned,
    equipmentDueForService: serviceDue,
    harvestedKg: kg(harvestedKg),
    toShareOutKg: kg(toShareOut),
    // How much of what was harvested has been shared out to a store, supply or a direct sale: the bar on the dashboard.
    sharedOutPct: progressPct(dec(kg(harvestedKg)).minus(kg(toShareOut)), kg(harvestedKg)),
    requisitionsOpen: requisitions,
    ...(opts.managers ? { expenseReportsToConfirm: awaiting } : { expenseReportsQueried: queried }),
  };
  const attention: CardAttention[] = [];
  const add = (
    key: string,
    label: string,
    count: number,
    link: string,
    severity: CardAttention['severity'],
  ) => {
    if (count > 0) attention.push({ key, label, count, link, severity });
  };
  add(
    'farmTasksOverdue',
    'Farm tasks that are late',
    overdue,
    '/farms/tasks?overdue=true',
    'warning',
  );
  add(
    'equipmentService',
    'Equipment due for service',
    serviceDue,
    '/farms/equipment?dueForService=true',
    'info',
  );
  add(
    'harvestToShareOut',
    'Harvested produce not yet shared out (kg)',
    Math.round(toShareOut),
    '/farms/harvests',
    'info',
  );
  if (opts.managers) {
    // Sales nobody has priced never become revenue (docs/13 #5): say how many, and how old the oldest is.
    const unpriced = await prisma.farmSale.aggregate({
      where: { status: 'RECORDED' },
      _count: true,
      _min: { date: true },
    });
    if (unpriced._count > 0 && unpriced._min.date)
      add(
        'farmSalesUnpriced',
        `Farm sales waiting for a price (oldest ${formatBusinessDate(dateToBd(unpriced._min.date))})`,
        unpriced._count,
        '/farms/sales?status=RECORDED',
        'warning',
      );
  }
  if (opts.managers)
    add(
      'expenseReports',
      'Expense reports waiting for an amount',
      awaiting,
      '/finance/expenses?status=SUBMITTED',
      'warning',
    );
  else
    add(
      'expenseQueried',
      'Your expense reports that were queried',
      queried,
      '/finance/expenses?status=QUERIED',
      'warning',
    );
  add(
    'requisitions',
    opts.managers ? 'Requisitions waiting for approval' : 'Your requisitions in progress',
    requisitions,
    '/inventory/requisitions',
    'info',
  );
  return { card, attention };
}

export async function supplyCard(
  prisma: PrismaService,
  opts: { managers: boolean; from: string; to: string; today: string },
) {
  const tomorrow = addDays(opts.today, 1);
  const [
    open,
    dueSoon,
    notSourcedTomorrow,
    available,
    delivered,
    waste,
    collected,
    unpriced,
    noTripCost,
    notInvoiced,
  ] = await Promise.all([
    prisma.supplyOrder.groupBy({
      by: ['status'],
      where: { status: { in: ['ORDERED', 'SOURCED', 'DISPATCHED'] } },
      _count: true,
    }),
    prisma.supplyOrder.count({
      where: {
        status: { in: ['ORDERED', 'SOURCED', 'DISPATCHED'] },
        requiredDate: { gte: bdToDate(opts.today), lte: bdToDate(tomorrow) },
      },
    }),
    prisma.supplyOrder.count({
      where: { status: 'ORDERED', requiredDate: { lte: bdToDate(tomorrow) } },
    }),
    prisma.harvestAllocation.aggregate({
      where: { destination: 'SUPPLY', supplySourcingId: null },
      _sum: { qty: true },
    }),
    prisma.supplyOrderLine.aggregate({
      where: {
        supplyOrder: {
          acceptance: {
            is: {
              deliveredAt: {
                gte: startOfBusinessDay(opts.from),
                lt: endOfBusinessDay(opts.to),
              },
            },
          },
        },
      },
      _sum: { qtyAcceptedKg: true },
    }),
    prisma.supplyWaste.aggregate({
      where: {
        at: { gte: startOfBusinessDay(opts.from), lt: endOfBusinessDay(opts.to) },
      },
      _sum: { qtyKg: true },
    }),
    prisma.supplySourcing.aggregate({
      where: {
        collectedAt: { gte: startOfBusinessDay(opts.from), lt: endOfBusinessDay(opts.to) },
        line: { supplyOrder: { status: { not: 'CANCELLED' } } },
      },
      _sum: { qtyCollectedKg: true, wasteAtPickupKg: true },
    }),
    opts.managers
      ? prisma.supplySourcing.count({
          where: {
            purchasePricePerKg: null,
            source: { type: 'EXTERNAL' },
            line: { supplyOrder: { status: { not: 'CANCELLED' } } },
          },
        })
      : Promise.resolve(0),
    opts.managers ? prisma.deliveryTrip.count({ where: { cost: null } }) : Promise.resolve(0),
    opts.managers
      ? prisma.supplyOrder.count({
          where: { status: 'DELIVERED', destinationType: 'EXTERNAL_BUYER' },
        })
      : Promise.resolve(0),
  ]);
  const collectedKg = Number(collected._sum.qtyCollectedKg ?? 0);
  const lostKg = Number(collected._sum.wasteAtPickupKg ?? 0) + Number(waste._sum.qtyKg ?? 0);
  const by = (s: string) => open.find((o) => o.status === s)?._count ?? 0;
  const card = {
    ordersOrdered: by('ORDERED'),
    ordersSourced: by('SOURCED'),
    ordersOut: by('DISPATCHED'),
    deliveriesDueTodayOrTomorrow: dueSoon,
    notSourcedForTomorrow: notSourcedTomorrow,
    availableFromFarmsKg: kg(Number(available._sum.qty ?? 0)),
    suppliedKg: kg(Number(delivered._sum.qtyAcceptedKg ?? 0)),
    wasteKg: kg(lostKg),
    wastePct: collectedKg > 0 ? ((lostKg / collectedKg) * 100).toFixed(2) : null,
    ...(opts.managers
      ? {
          collectionsMissingPrice: unpriced,
          tripsMissingCost: noTripCost,
          deliveredNotInvoiced: notInvoiced,
        }
      : {}),
  };
  const attention: CardAttention[] = [];
  const add = (
    key: string,
    label: string,
    count: number,
    link: string,
    severity: CardAttention['severity'],
  ) => {
    if (count > 0) attention.push({ key, label, count, link, severity });
  };
  add('supplyDue', 'Supply orders due today or tomorrow', dueSoon, '/supply/orders', 'warning');
  add(
    'supplyNotSourced',
    'Orders due by tomorrow and not yet sourced',
    notSourcedTomorrow,
    '/supply/orders?status=ORDERED',
    'critical',
  );
  if (opts.managers) {
    add('supplyUnpriced', 'Collections with no price yet', unpriced, '/supply/orders', 'warning');
    add('supplyTripCost', 'Trips with no cost yet', noTripCost, '/supply/trips', 'warning');
    add(
      'supplyNotInvoiced',
      'Delivered orders not yet invoiced',
      notInvoiced,
      '/supply/orders?status=DELIVERED',
      'warning',
    );
  }
  return { card, attention };
}
