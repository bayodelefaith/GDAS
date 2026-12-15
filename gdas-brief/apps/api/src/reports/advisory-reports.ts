import { businessDate, dec, outcomeRates } from '@gdas/shared';
import { bdToDate, dateToBd } from '../common/business-date';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { ReportResult } from './sales-reports';

/**
 * The advisory reports and dashboard numbers (docs/modules/advisory.md §6). Like the sales reports, everything is read from
 * the records themselves when asked for: consultations, issued prescriptions, completed sales and recorded follow-ups. A
 * consultation counts on the business day (Africa/Lagos) it was started, a prescription on the day it was issued.
 */

export interface AdvisoryScope {
  from: string;
  to: string;
  /** Already narrowed to what the caller may see; `null` means every place. */
  locationIds: string[] | null;
}

type Raw = Record<string, unknown>;
type Part = Pick<ReportResult, 'columns' | 'rows' | 'totals' | 'note'>;
const sql = Prisma.sql;
const N = (v: unknown): number => Number(v ?? 0);
const pct = (num: number, den: number): string | null =>
  den === 0 ? null : dec(num).div(den).times(100).toDecimalPlaces(1).toFixed(1);

const inList = (col: Prisma.Sql, ids: string[]): Prisma.Sql =>
  ids.length > 0 ? sql`${col} IN (${Prisma.join(ids)})` : sql`FALSE`;
const placeIs = (col: Prisma.Sql, s: AdvisoryScope): Prisma.Sql =>
  s.locationIds ? inList(col, s.locationIds) : sql`TRUE`;
// Timestamps are stored as UTC in `timestamp` (no time zone) columns: read them as UTC first, then take the Lagos date.
const lagosDay = (col: Prisma.Sql): Prisma.Sql =>
  sql`(${col} AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Lagos')::date`;

const addDays = (bd: string, n: number): string => {
  const d = bdToDate(bd);
  d.setUTCDate(d.getUTCDate() + n);
  return dateToBd(d);
};

// ------------------------------------------------------------------------------------------------ problems

/**
 * The problems advisors dealt with, most first, with a demand signal: how many in the last seven days against the average
 * week of the four before that (helps stocking). Counts a consultation once a problem is confirmed, unless it was cancelled.
 */
export async function problemsReport(
  prisma: PrismaService,
  s: AdvisoryScope,
  limit: number,
): Promise<Part> {
  const base = (from: string, to: string) => sql`
    c."confirmedProblemId" IS NOT NULL AND c."status" <> 'CANCELLED'
    AND ${lagosDay(sql`c."createdAt"`)} BETWEEN ${from}::date AND ${to}::date AND ${placeIs(sql`c."locationId"`, s)}`;
  const rows = await prisma.$queryRaw<Raw[]>(sql`
    SELECT pr."id" AS pid, COALESCE(cr."id", sp."id") AS hid, pr."name" AS problem, COALESCE(cr."name", sp."name", '') AS host,
      COUNT(*) AS consultations, COUNT(*) FILTER (WHERE c."status" = 'PRESCRIBED') AS prescribed
    FROM "consultations" c JOIN "problems" pr ON pr."id" = c."confirmedProblemId"
      LEFT JOIN "crops" cr ON cr."id" = c."cropId" LEFT JOIN "animal_species" sp ON sp."id" = c."speciesId"
    WHERE ${base(s.from, s.to)} GROUP BY 1, 2, 3, 4 ORDER BY 5 DESC, 3 ASC LIMIT ${limit}`);
  const week = (from: string, to: string) =>
    prisma.$queryRaw<Raw[]>(sql`
      SELECT c."confirmedProblemId" AS pid, COALESCE(c."cropId", c."speciesId") AS hid, COUNT(*) AS n
      FROM "consultations" c WHERE ${base(from, to)} GROUP BY 1, 2`);
  const [recent, before] = await Promise.all([
    week(addDays(s.to, -6), s.to),
    week(addDays(s.to, -34), addDays(s.to, -7)),
  ]);
  const at = (list: Raw[], pid: unknown, hid: unknown) =>
    N(list.find((r) => r.pid === pid && r.hid === hid)?.n);
  const out = rows.map((r) => {
    const thisWeek = at(recent, r.pid, r.hid);
    const average = at(before, r.pid, r.hid) / 4;
    return {
      problem: String(r.problem),
      host: String(r.host),
      consultations: N(r.consultations),
      prescribed: N(r.prescribed),
      thisWeek,
      weeklyAverage: average.toFixed(1),
      trend: thisWeek > average ? 'Up' : thisWeek < average ? 'Down' : 'Steady',
    };
  });
  return {
    columns: [
      { key: 'problem', label: 'Problem', type: 'text' },
      { key: 'host', label: 'Crop or animal', type: 'text' },
      { key: 'consultations', label: 'Consultations', type: 'int' },
      { key: 'prescribed', label: 'Prescriptions issued', type: 'int' },
      { key: 'thisWeek', label: 'Last 7 days', type: 'int' },
      { key: 'weeklyAverage', label: 'Weekly average, 4 weeks before', type: 'qty' },
      { key: 'trend', label: 'Trend', type: 'text' },
    ],
    rows: out,
    totals: {
      problem: 'Total',
      consultations: out.reduce((n, r) => n + r.consultations, 0),
      prescribed: out.reduce((n, r) => n + r.prescribed, 0),
    },
    note: 'The last seven days and the four weeks before them are counted back from the end date.',
  };
}

// ------------------------------------------------------------------------------------------------ products

/** What was prescribed, and how much of it was then bought (completed sales linked to the prescription). */
export async function productsReport(
  prisma: PrismaService,
  s: AdvisoryScope,
  limit: number,
): Promise<Part> {
  const rows = await prisma.$queryRaw<Raw[]>(sql`
    WITH l AS (
      SELECT pl."productId", pl."packsToBuy",
        COALESCE((SELECT SUM(sl."qtyBase") FROM "sale_lines" sl JOIN "sales" sa ON sa."id" = sl."saleId" AND sa."status" = 'COMPLETED'
          WHERE sl."prescriptionLineId" = pl."id"), 0)
          / COALESCE(NULLIF((pl."doseSnapshot"->'pack'->>'unitsPerPack')::numeric, 0), 1) AS bought
      FROM "prescription_lines" pl JOIN "prescriptions" p ON p."id" = pl."prescriptionId" AND p."status" = 'ISSUED'
        JOIN "consultations" c ON c."id" = p."consultationId"
      WHERE ${lagosDay(sql`p."issuedAt"`)} BETWEEN ${s.from}::date AND ${s.to}::date AND ${placeIs(sql`c."locationId"`, s)})
    SELECT pr."name" AS product, COUNT(*) AS prescriptions, SUM(l."packsToBuy") AS packs, SUM(LEAST(l.bought, l."packsToBuy")) AS bought
    FROM l JOIN "products" pr ON pr."id" = l."productId" GROUP BY 1 ORDER BY 3 DESC, 1 ASC LIMIT ${limit}`);
  const out = rows.map((r) => ({
    product: String(r.product),
    prescriptions: N(r.prescriptions),
    packsPrescribed: N(r.packs),
    packsBought: dec(String(r.bought ?? 0))
      .toDecimalPlaces(3)
      .toString(),
  }));
  return {
    columns: [
      { key: 'product', label: 'Product', type: 'text' },
      { key: 'prescriptions', label: 'Prescriptions', type: 'int' },
      { key: 'packsPrescribed', label: 'Packs prescribed', type: 'int' },
      { key: 'packsBought', label: 'Packs bought afterwards', type: 'qty' },
    ],
    rows: out,
    totals: {
      product: 'Total',
      prescriptions: out.reduce((n, r) => n + r.prescriptions, 0),
      packsPrescribed: out.reduce((n, r) => n + r.packsPrescribed, 0),
    },
  };
}

// ------------------------------------------------------------------------------------------------ conversion

/** How many prescriptions led to a sale, and what those sales came to at selling prices, by place. */
export async function conversionReport(prisma: PrismaService, s: AdvisoryScope): Promise<Part> {
  const [consultations, prescriptions] = await Promise.all([
    prisma.$queryRaw<Raw[]>(sql`
      SELECT c."locationId" AS id, COUNT(*) AS n FROM "consultations" c
      WHERE c."status" <> 'CANCELLED' AND ${lagosDay(sql`c."createdAt"`)} BETWEEN ${s.from}::date AND ${s.to}::date
        AND ${placeIs(sql`c."locationId"`, s)} GROUP BY 1`),
    prisma.$queryRaw<Raw[]>(sql`
      SELECT c."locationId" AS id, COUNT(*) AS issued, COUNT(*) FILTER (WHERE x.sales > 0) AS sold, COALESCE(SUM(x.total), 0) AS total
      FROM "prescriptions" p JOIN "consultations" c ON c."id" = p."consultationId"
        LEFT JOIN LATERAL (SELECT COUNT(*) AS sales, SUM(sa."total") AS total FROM "sales" sa
          WHERE sa."prescriptionId" = p."id" AND sa."status" = 'COMPLETED') x ON TRUE
      WHERE p."status" = 'ISSUED' AND ${lagosDay(sql`p."issuedAt"`)} BETWEEN ${s.from}::date AND ${s.to}::date
        AND ${placeIs(sql`c."locationId"`, s)} GROUP BY 1`),
  ]);
  const ids = [...new Set([...consultations, ...prescriptions].map((r) => String(r.id)))];
  const places = ids.length
    ? await prisma.location.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      })
    : [];
  const rows = places
    .map((p) => {
      const c = N(consultations.find((r) => r.id === p.id)?.n);
      const x = prescriptions.find((r) => r.id === p.id);
      const issued = N(x?.issued);
      const sold = N(x?.sold);
      return {
        store: p.name,
        consultations: c,
        prescriptions: issued,
        withSale: sold,
        conversionPct: pct(sold, issued),
        salesValue: dec(String(x?.total ?? 0)).toFixed(2),
      };
    })
    .sort((a, b) => a.store.localeCompare(b.store, 'en'));
  const issued = rows.reduce((n, r) => n + r.prescriptions, 0);
  const sold = rows.reduce((n, r) => n + r.withSale, 0);
  return {
    columns: [
      { key: 'store', label: 'Place', type: 'text' },
      { key: 'consultations', label: 'Consultations', type: 'int' },
      { key: 'prescriptions', label: 'Prescriptions issued', type: 'int' },
      { key: 'withSale', label: 'With a completed sale', type: 'int' },
      { key: 'conversionPct', label: 'Led to a sale %', type: 'percent' },
      { key: 'salesValue', label: 'Sales from them', type: 'money' },
    ],
    rows,
    totals: {
      store: 'Total',
      consultations: rows.reduce((n, r) => n + r.consultations, 0),
      prescriptions: issued,
      withSale: sold,
      conversionPct: pct(sold, issued),
      salesValue: rows.reduce((t, r) => t.plus(r.salesValue), dec(0)).toFixed(2),
    },
    note: 'A prescription counts as having led to a sale when at least one completed sale is linked to it.',
  };
}

// ------------------------------------------------------------------------------------------------ outcomes

/** How each protocol worked out, from the follow-ups recorded on prescriptions issued in the period. */
export async function outcomesReport(
  prisma: PrismaService,
  s: AdvisoryScope,
  limit: number,
): Promise<Part> {
  const rows = await prisma.$queryRaw<Raw[]>(sql`
    SELECT pr."name" AS problem, COALESCE(cr."name", sp."name", '') AS host, prod."name" AS product, COUNT(*) AS prescribed,
      COUNT(*) FILTER (WHERE f."status" = 'DONE' AND f."outcome" = 'RESOLVED') AS resolved,
      COUNT(*) FILTER (WHERE f."status" = 'DONE' AND f."outcome" = 'IMPROVED') AS improved,
      COUNT(*) FILTER (WHERE f."status" = 'DONE' AND f."outcome" = 'NO_CHANGE') AS no_change,
      COUNT(*) FILTER (WHERE f."status" = 'DONE' AND f."outcome" = 'WORSE') AS worse,
      COUNT(*) FILTER (WHERE f."status" = 'SKIPPED') AS skipped,
      COUNT(*) FILTER (WHERE f."status" = 'DUE') AS waiting
    FROM "prescription_lines" pl JOIN "prescriptions" p ON p."id" = pl."prescriptionId" AND p."status" = 'ISSUED'
      JOIN "consultations" c ON c."id" = p."consultationId" JOIN "protocols" pt ON pt."id" = pl."protocolId"
      JOIN "problems" pr ON pr."id" = pt."problemId" JOIN "products" prod ON prod."id" = pt."productId"
      LEFT JOIN "crops" cr ON cr."id" = pt."cropId" LEFT JOIN "animal_species" sp ON sp."id" = pt."speciesId"
      LEFT JOIN "follow_ups" f ON f."prescriptionId" = p."id"
    WHERE ${lagosDay(sql`p."issuedAt"`)} BETWEEN ${s.from}::date AND ${s.to}::date AND ${placeIs(sql`c."locationId"`, s)}
    GROUP BY pl."protocolId", 1, 2, 3 ORDER BY 4 DESC, 1 ASC, 3 ASC LIMIT ${limit}`);
  const out = rows.map((r) => {
    const counts = {
      resolved: N(r.resolved),
      improved: N(r.improved),
      noChange: N(r.no_change),
      worse: N(r.worse),
    };
    const rate = outcomeRates(counts);
    return {
      problem: String(r.problem),
      host: String(r.host),
      product: String(r.product),
      prescribed: N(r.prescribed),
      recorded: rate.recorded,
      ...counts,
      percentGood: rate.percentGood === null ? null : String(rate.percentGood),
      skipped: N(r.skipped),
      waiting: N(r.waiting),
    };
  });
  return {
    columns: [
      { key: 'problem', label: 'Problem', type: 'text' },
      { key: 'host', label: 'Crop or animal', type: 'text' },
      { key: 'product', label: 'Product', type: 'text' },
      { key: 'prescribed', label: 'Prescribed', type: 'int' },
      { key: 'recorded', label: 'Outcomes recorded', type: 'int' },
      { key: 'resolved', label: 'Resolved', type: 'int' },
      { key: 'improved', label: 'Improved', type: 'int' },
      { key: 'noChange', label: 'No change', type: 'int' },
      { key: 'worse', label: 'Worse', type: 'int' },
      { key: 'percentGood', label: 'Resolved or improved %', type: 'percent' },
      { key: 'skipped', label: 'Skipped', type: 'int' },
      { key: 'waiting', label: 'Still to follow up', type: 'int' },
    ],
    rows: out,
    note: 'Percentages are of the outcomes recorded. An outcome belongs to the whole prescription, so each product on it shares it.',
  };
}

// ------------------------------------------------------------------------------------------------ review

/** Protocols past their review date, with how many flags are open against each. Not a period report: it is what is overdue now. */
export async function reviewReport(
  prisma: PrismaService,
  today: string = businessDate(),
): Promise<Part> {
  const protocols = await prisma.protocol.findMany({
    where: { isActive: true, nextReviewDue: { lt: bdToDate(today) } },
    include: {
      problem: { select: { name: true } },
      crop: { select: { name: true } },
      species: { select: { name: true } },
      product: { select: { name: true } },
    },
    orderBy: { nextReviewDue: 'asc' },
    take: 500,
  });
  const flags = await prisma.protocolFlag.groupBy({
    by: ['protocolId'],
    where: { status: 'OPEN', protocolId: { in: protocols.map((p) => p.id) } },
    _count: { _all: true },
  });
  const openTotal = await prisma.protocolFlag.count({ where: { status: 'OPEN' } });
  const rows = protocols.map((p) => ({
    problem: p.problem.name,
    host: p.crop?.name ?? p.species?.name ?? '',
    product: p.product.name,
    reviewedAt: p.reviewedAt ? dateToBd(p.reviewedAt) : null,
    nextReviewDue: dateToBd(p.nextReviewDue!),
    daysOverdue: Math.round((bdToDate(today).getTime() - p.nextReviewDue!.getTime()) / 86_400_000),
    openFlags: flags.find((f) => f.protocolId === p.id)?._count._all ?? 0,
  }));
  return {
    columns: [
      { key: 'problem', label: 'Problem', type: 'text' },
      { key: 'host', label: 'Crop or animal', type: 'text' },
      { key: 'product', label: 'Product', type: 'text' },
      { key: 'reviewedAt', label: 'Last reviewed', type: 'date' },
      { key: 'nextReviewDue', label: 'Review was due', type: 'date' },
      { key: 'daysOverdue', label: 'Days overdue', type: 'int' },
      { key: 'openFlags', label: 'Open flags', type: 'int' },
    ],
    rows,
    totals: {
      problem: 'Overdue protocols',
      daysOverdue: null,
      openFlags: rows.reduce((n, r) => n + r.openFlags, 0),
    },
    note: `${openTotal} flag${openTotal === 1 ? ' is' : 's are'} open in all.`,
  };
}
