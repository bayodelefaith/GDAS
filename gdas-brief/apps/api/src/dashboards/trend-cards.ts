import { type BusinessDate, dec, toMoneyString, trendDays } from '@gdas/shared';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

const sql = Prisma.sql;

export interface SalesTrend {
  /** The business days on the x axis, oldest first. */
  days: BusinessDate[];
  /**
   * One line per store: money in (after returns) for each day, as decimal strings in the same order as `days`. `unitCode` is
   * the store's business unit (CATHEDRAL, ODA ...), which the web app uses to give each store its own colour.
   */
  series: { locationId: string; unitCode: string | null; name: string; values: string[] }[];
}

interface Row {
  day: string;
  locationId: string;
  amount: Prisma.Decimal | string | number | null;
}

/**
 * Money in (after returns) for each of the last `n` business days, one line per store, for the sales trend chart. It uses the
 * same definition as the "Money in" figure (completed sales on their business date, less completed returns on theirs), so the
 * chart and the card never disagree. `locationIds` is the person's scope; null means every store.
 *
 * Selling prices only: no cost or profit is read here, so attendants may have it for their own store.
 */
export async function salesTrend(
  prisma: PrismaService,
  o: { today: BusinessDate; days: number; locationIds: string[] | null },
): Promise<SalesTrend> {
  const days = trendDays(o.today, o.days);
  const from = days[0]!;
  const to = days[days.length - 1]!;
  const place = (col: Prisma.Sql) =>
    o.locationIds ? sql`AND ${col} IN (${Prisma.join(o.locationIds)})` : sql``;
  const empty = o.locationIds !== null && o.locationIds.length === 0;
  const [sold, returned] = empty
    ? [[], []]
    : await Promise.all([
        prisma.$queryRaw<Row[]>(sql`
          SELECT s."businessDate"::text AS "day", s."locationId", SUM(s."total") AS "amount"
          FROM "sales" s
          WHERE s."status" = 'COMPLETED' AND s."businessDate" BETWEEN ${from}::date AND ${to}::date ${place(sql`s."locationId"`)}
          GROUP BY 1, 2`),
        prisma.$queryRaw<Row[]>(sql`
          SELECT r."businessDate"::text AS "day", r."locationId", SUM(r."refundAmount") AS "amount"
          FROM "sale_returns" r
          WHERE r."status" = 'COMPLETED' AND r."businessDate" BETWEEN ${from}::date AND ${to}::date ${place(sql`r."locationId"`)}
          GROUP BY 1, 2`),
      ]);

  const net = new Map<string, ReturnType<typeof dec>>();
  const add = (r: Row, sign: 1 | -1) => {
    const k = `${r.locationId}|${r.day}`;
    const v = dec(String(r.amount ?? 0));
    net.set(k, (net.get(k) ?? dec(0)).plus(sign === 1 ? v : v.negated()));
  };
  sold.forEach((r) => add(r, 1));
  returned.forEach((r) => add(r, -1));

  // A person who looks after one store always sees its line, even on a quiet fortnight; a manager sees the stores that sold.
  const ids = new Set<string>([
    ...(o.locationIds ?? []),
    ...[...net.keys()].map((k) => k.split('|')[0]!),
  ]);
  const places = new Map(
    (
      await prisma.location.findMany({
        where: { id: { in: [...ids] } },
        select: { id: true, name: true, unit: { select: { code: true } } },
      })
    ).map((l) => [l.id, { name: l.name, unitCode: l.unit?.code ?? null }]),
  );
  const series = [...ids]
    .map((locationId) => {
      const values = days.map((d) => net.get(`${locationId}|${d}`) ?? dec(0));
      return {
        locationId,
        unitCode: places.get(locationId)?.unitCode ?? null,
        name: places.get(locationId)?.name ?? locationId,
        total: values.reduce((a, v) => a.plus(v), dec(0)),
        values: values.map((v) => toMoneyString(v)),
      };
    })
    // Biggest first, so the store with the most sales sits at the bottom of each stacked bar.
    .sort((a, b) => b.total.comparedTo(a.total) || a.name.localeCompare(b.name))
    .slice(0, 6)
    .map(({ locationId, unitCode, name, values }) => ({ locationId, unitCode, name, values }));
  return { days, series };
}
