import { dec, ErrorCode, toMoneyString, ZERO, type MoneyDecimal } from '@gdas/shared';
import { AppError } from '../common/app-error';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * The sales queries behind the reports and the dashboards, so both always agree. Everything is read from the books of
 * record (completed sales, their lines, completed returns); nothing is cached. Money is summed in Postgres as NUMERIC and
 * handled here as exact decimals, never as floating point (CLAUDE.md rule 3).
 */

export type ColumnType = 'text' | 'money' | 'qty' | 'int' | 'date' | 'percent';
export interface ReportColumn {
  key: string;
  label: string;
  type: ColumnType;
}
export type Cell = string | number | null;
export interface ReportResult {
  key: string;
  title: string;
  from?: string;
  to?: string;
  columns: ReportColumn[];
  rows: Record<string, Cell>[];
  totals?: Record<string, Cell>;
  note?: string;
}

/** What to look at. `locationIds` is already narrowed to what the caller may see; `null` means every store. */
export interface SalesScope {
  from: string;
  to: string;
  locationIds: string[] | null;
  cashierId?: string | undefined;
  customerId?: string | undefined;
}

type Raw = Record<string, unknown>;
const D = (v: unknown): MoneyDecimal => dec(String(v ?? 0));
const M = (v: unknown): string => toMoneyString(D(v));
const sql = Prisma.sql;

const inList = (col: Prisma.Sql, ids: string[]): Prisma.Sql =>
  ids.length > 0 ? sql`${col} IN (${Prisma.join(ids)})` : sql`FALSE`;

/** Completed sales in the period (alias `s`). */
const saleWhere = (s: SalesScope): Prisma.Sql =>
  Prisma.join(
    [
      sql`s."status" = 'COMPLETED'`,
      sql`s."businessDate" BETWEEN ${s.from}::date AND ${s.to}::date`,
      ...(s.locationIds ? [inList(sql`s."locationId"`, s.locationIds)] : []),
      ...(s.cashierId ? [sql`s."cashierId" = ${s.cashierId}`] : []),
      ...(s.customerId ? [sql`s."customerId" = ${s.customerId}`] : []),
    ],
    ' AND ',
  );

/** Completed returns made in the period (alias `r`), filtered by the original sale (alias `os`) for cashier and customer. */
const returnWhere = (s: SalesScope): Prisma.Sql =>
  Prisma.join(
    [
      sql`r."status" = 'COMPLETED'`,
      sql`r."businessDate" BETWEEN ${s.from}::date AND ${s.to}::date`,
      ...(s.locationIds ? [inList(sql`r."locationId"`, s.locationIds)] : []),
      ...(s.cashierId ? [sql`os."cashierId" = ${s.cashierId}`] : []),
      ...(s.customerId ? [sql`os."customerId" = ${s.customerId}`] : []),
    ],
    ' AND ',
  );

const sum = (rows: Record<string, Cell>[], key: string): MoneyDecimal =>
  rows.reduce((a, r) => a.plus(D(r[key])), ZERO);
const sumInt = (rows: Record<string, Cell>[], key: string): number =>
  rows.reduce((a, r) => a + Number(r[key] ?? 0), 0);

// ---------------------------------------------------------------------------------------------------------------------
// Sales by day, week, store, cashier, payment method or category
// ---------------------------------------------------------------------------------------------------------------------

type TimeGroup = 'day' | 'week' | 'store' | 'cashier';
const DIMS: Record<
  TimeGroup,
  {
    key: Prisma.Sql;
    label: Prisma.Sql;
    joins: Prisma.Sql;
    rKey: Prisma.Sql;
    rLabel: Prisma.Sql;
    rJoins: Prisma.Sql;
    head: string;
  }
> = {
  day: {
    key: sql`s."businessDate"::text`,
    label: sql`s."businessDate"::text`,
    joins: sql``,
    rKey: sql`r."businessDate"::text`,
    rLabel: sql`r."businessDate"::text`,
    rJoins: sql``,
    head: 'Day',
  },
  week: {
    key: sql`date_trunc('week', s."businessDate")::date::text`,
    label: sql`date_trunc('week', s."businessDate")::date::text`,
    joins: sql``,
    rKey: sql`date_trunc('week', r."businessDate")::date::text`,
    rLabel: sql`date_trunc('week', r."businessDate")::date::text`,
    rJoins: sql``,
    head: 'Week starting',
  },
  store: {
    key: sql`s."locationId"`,
    label: sql`lo."name"`,
    joins: sql`JOIN "locations" lo ON lo."id" = s."locationId"`,
    rKey: sql`r."locationId"`,
    rLabel: sql`lo."name"`,
    rJoins: sql`JOIN "locations" lo ON lo."id" = r."locationId"`,
    head: 'Store',
  },
  cashier: {
    key: sql`s."cashierId"`,
    label: sql`COALESCE(u."name", s."cashierId")`,
    joins: sql`LEFT JOIN "users" u ON u."id" = s."cashierId"`,
    // A return is credited to whoever processed it.
    rKey: sql`r."processedById"`,
    rLabel: sql`COALESCE(u."name", r."processedById")`,
    rJoins: sql`LEFT JOIN "users" u ON u."id" = r."processedById"`,
    head: 'Cashier',
  },
};

export async function salesBy(
  prisma: PrismaService,
  group: TimeGroup | 'method' | 'category',
  s: SalesScope,
): Promise<Pick<ReportResult, 'columns' | 'rows' | 'totals'>> {
  if (group === 'method') {
    const rows = await prisma.$queryRaw<Raw[]>(sql`
      SELECT p."method"::text AS "key", p."method"::text AS "label", COUNT(DISTINCT s."id")::int AS "sales", COALESCE(SUM(p."amount"), 0) AS "amount"
      FROM "sale_payments" p JOIN "sales" s ON s."id" = p."saleId"
      WHERE ${saleWhere(s)} GROUP BY 1, 2 ORDER BY 4 DESC`);
    const out = rows.map((r) => ({
      label: String(r.label),
      sales: Number(r.sales),
      amount: M(r.amount),
    }));
    return {
      columns: [
        { key: 'label', label: 'Payment method', type: 'text' },
        { key: 'sales', label: 'Sales', type: 'int' },
        { key: 'amount', label: 'Amount', type: 'money' },
      ],
      rows: out,
      totals: { label: 'Total', amount: toMoneyString(sum(out, 'amount')) },
    };
  }

  if (group === 'category') {
    const rows = await prisma.$queryRaw<Raw[]>(sql`
      SELECT c."id" AS "key", c."name" AS "label", COUNT(DISTINCT s."id")::int AS "sales", COALESCE(SUM(l."lineTotal"), 0) AS "amount"
      FROM "sale_lines" l JOIN "sales" s ON s."id" = l."saleId"
        JOIN "products" p ON p."id" = l."productId" JOIN "categories" c ON c."id" = p."categoryId"
      WHERE ${saleWhere(s)} GROUP BY 1, 2 ORDER BY 4 DESC`);
    const out = rows.map((r) => ({
      label: String(r.label),
      sales: Number(r.sales),
      amount: M(r.amount),
    }));
    return {
      columns: [
        { key: 'label', label: 'Category', type: 'text' },
        { key: 'sales', label: 'Sales containing it', type: 'int' },
        { key: 'amount', label: 'Amount', type: 'money' },
      ],
      rows: out,
      totals: { label: 'Total', amount: toMoneyString(sum(out, 'amount')) },
    };
  }

  const d = DIMS[group];
  const [sold, returned] = await Promise.all([
    prisma.$queryRaw<Raw[]>(sql`
      SELECT ${d.key} AS "key", ${d.label} AS "label", COUNT(*)::int AS "sales",
        COALESCE(SUM(s."subtotal"), 0) AS "gross", COALESCE(SUM(s."discountTotal"), 0) AS "discounts", COALESCE(SUM(s."total"), 0) AS "net"
      FROM "sales" s ${d.joins} WHERE ${saleWhere(s)} GROUP BY 1, 2 ORDER BY 1`),
    prisma.$queryRaw<Raw[]>(sql`
      SELECT ${d.rKey} AS "key", ${d.rLabel} AS "label", COUNT(*)::int AS "returns", COALESCE(SUM(r."refundAmount"), 0) AS "returned"
      FROM "sale_returns" r JOIN "sales" os ON os."id" = r."saleId" ${d.rJoins} WHERE ${returnWhere(s)} GROUP BY 1, 2 ORDER BY 1`),
  ]);

  const byKey = new Map<string, Record<string, Cell>>();
  for (const r of sold) {
    byKey.set(String(r.key), {
      label: String(r.label),
      sales: Number(r.sales),
      gross: M(r.gross),
      discounts: M(r.discounts),
      net: M(r.net),
      returns: '0.00',
    });
  }
  for (const r of returned) {
    const row = byKey.get(String(r.key)) ?? {
      label: String(r.label),
      sales: 0,
      gross: '0.00',
      discounts: '0.00',
      net: '0.00',
      returns: '0.00',
    };
    row.returns = M(r.returned);
    byKey.set(String(r.key), row);
  }
  const out = [...byKey.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, row]) => ({
      ...row,
      netAfterReturns: toMoneyString(D(row.net).minus(D(row.returns))),
    }));
  return {
    columns: [
      { key: 'label', label: d.head, type: 'text' },
      { key: 'sales', label: 'Sales', type: 'int' },
      { key: 'gross', label: 'Before discounts', type: 'money' },
      { key: 'discounts', label: 'Discounts', type: 'money' },
      { key: 'net', label: 'Sales', type: 'money' },
      { key: 'returns', label: 'Returns', type: 'money' },
      { key: 'netAfterReturns', label: 'After returns', type: 'money' },
    ],
    rows: out,
    totals: {
      label: 'Total',
      sales: sumInt(out, 'sales'),
      gross: toMoneyString(sum(out, 'gross')),
      discounts: toMoneyString(sum(out, 'discounts')),
      net: toMoneyString(sum(out, 'net')),
      returns: toMoneyString(sum(out, 'returns')),
      netAfterReturns: toMoneyString(sum(out, 'netAfterReturns')),
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Rankings
// ---------------------------------------------------------------------------------------------------------------------

export async function topProducts(
  prisma: PrismaService,
  s: SalesScope,
  limit: number,
): Promise<Pick<ReportResult, 'columns' | 'rows' | 'totals'>> {
  const sold = await prisma.$queryRaw<Raw[]>(sql`
    SELECT p."id" AS "key", p."name" AS "label", p."baseUom"::text AS "uom",
      COALESCE(SUM(l."qtyBase"), 0) AS "qty", COALESCE(SUM(l."lineTotal"), 0) AS "revenue"
    FROM "sale_lines" l JOIN "sales" s ON s."id" = l."saleId" JOIN "products" p ON p."id" = l."productId"
    WHERE ${saleWhere(s)} GROUP BY 1, 2, 3 ORDER BY 5 DESC, 2 ASC LIMIT ${limit}`);
  const ids = sold.map((r) => String(r.key));
  const returned = ids.length
    ? await prisma.$queryRaw<Raw[]>(sql`
        SELECT l."productId" AS "key", COALESCE(SUM(rl."qtyBase"), 0) AS "qty", COALESCE(SUM(rl."amount"), 0) AS "amount"
        FROM "sale_return_lines" rl JOIN "sale_returns" r ON r."id" = rl."returnId"
          JOIN "sale_lines" l ON l."id" = rl."saleLineId" JOIN "sales" os ON os."id" = r."saleId"
        WHERE ${returnWhere(s)} AND l."productId" IN (${Prisma.join(ids)}) GROUP BY 1`)
    : [];
  const ret = new Map(returned.map((r) => [String(r.key), r]));
  const rows = sold.map((r) => {
    const x = ret.get(String(r.key));
    return {
      label: String(r.label),
      uom: String(r.uom),
      qty: D(r.qty).toFixed(3),
      revenue: M(r.revenue),
      returnedQty: D(x?.qty).toFixed(3),
      returnedAmount: M(x?.amount),
      netRevenue: toMoneyString(D(r.revenue).minus(D(x?.amount))),
    };
  });
  return {
    columns: [
      { key: 'label', label: 'Product', type: 'text' },
      { key: 'uom', label: 'Unit', type: 'text' },
      { key: 'qty', label: 'Quantity sold', type: 'qty' },
      { key: 'revenue', label: 'Sales', type: 'money' },
      { key: 'returnedQty', label: 'Quantity returned', type: 'qty' },
      { key: 'returnedAmount', label: 'Returned', type: 'money' },
      { key: 'netRevenue', label: 'After returns', type: 'money' },
    ],
    rows,
    totals: {
      label: 'Total',
      revenue: toMoneyString(sum(rows, 'revenue')),
      returnedAmount: toMoneyString(sum(rows, 'returnedAmount')),
      netRevenue: toMoneyString(sum(rows, 'netRevenue')),
    },
  };
}

export async function topCustomers(
  prisma: PrismaService,
  s: SalesScope,
  limit: number,
): Promise<Pick<ReportResult, 'columns' | 'rows' | 'totals'>> {
  const spent = await prisma.$queryRaw<Raw[]>(sql`
    SELECT cu."id" AS "key", cu."name" AS "label", COUNT(*)::int AS "sales", COALESCE(SUM(s."total"), 0) AS "spent"
    FROM "sales" s JOIN "customers" cu ON cu."id" = s."customerId"
    WHERE ${saleWhere(s)} GROUP BY 1, 2 ORDER BY 4 DESC, 2 ASC LIMIT ${limit}`);
  const ids = spent.map((r) => String(r.key));
  const returned = ids.length
    ? await prisma.$queryRaw<Raw[]>(sql`
        SELECT os."customerId" AS "key", COALESCE(SUM(r."refundAmount"), 0) AS "amount"
        FROM "sale_returns" r JOIN "sales" os ON os."id" = r."saleId"
        WHERE ${returnWhere(s)} AND os."customerId" IN (${Prisma.join(ids)}) GROUP BY 1`)
    : [];
  const ret = new Map(returned.map((r) => [String(r.key), r.amount]));
  const rows = spent.map((r) => ({
    label: String(r.label),
    sales: Number(r.sales),
    spent: M(r.spent),
    returned: M(ret.get(String(r.key))),
    net: toMoneyString(D(r.spent).minus(D(ret.get(String(r.key))))),
  }));
  return {
    columns: [
      { key: 'label', label: 'Customer', type: 'text' },
      { key: 'sales', label: 'Sales', type: 'int' },
      { key: 'spent', label: 'Spent', type: 'money' },
      { key: 'returned', label: 'Returned', type: 'money' },
      { key: 'net', label: 'After returns', type: 'money' },
    ],
    rows,
    totals: {
      label: 'Total',
      sales: sumInt(rows, 'sales'),
      spent: toMoneyString(sum(rows, 'spent')),
      returned: toMoneyString(sum(rows, 'returned')),
      net: toMoneyString(sum(rows, 'net')),
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Profit (Admin and Operations Manager only)
// ---------------------------------------------------------------------------------------------------------------------

type ProfitGroup = 'product' | 'category' | 'store' | 'cashier';
const PROFIT_DIMS: Record<
  ProfitGroup,
  { key: Prisma.Sql; label: Prisma.Sql; joins: Prisma.Sql; head: string }
> = {
  product: {
    key: sql`p."id"`,
    label: sql`p."name"`,
    joins: sql`JOIN "products" p ON p."id" = l."productId"`,
    head: 'Product',
  },
  category: {
    key: sql`c."id"`,
    label: sql`c."name"`,
    joins: sql`JOIN "products" p ON p."id" = l."productId" JOIN "categories" c ON c."id" = p."categoryId"`,
    head: 'Category',
  },
  store: {
    key: sql`s."locationId"`,
    label: sql`lo."name"`,
    joins: sql`JOIN "locations" lo ON lo."id" = s."locationId"`,
    head: 'Store',
  },
  cashier: {
    key: sql`s."cashierId"`,
    label: sql`COALESCE(u."name", s."cashierId")`,
    joins: sql`LEFT JOIN "users" u ON u."id" = s."cashierId"`,
    head: 'Cashier',
  },
};

/**
 * What the sales were worth and what they cost, after returns. Revenue is what customers paid after discounts. Cost is the
 * average cost of the goods when they were sold. A return takes back its refund from revenue; goods put back on the shelf
 * also take their cost back, but goods written off as damaged do not, so that loss stays in the figures.
 */
export async function profitBy(
  prisma: PrismaService,
  group: ProfitGroup,
  s: SalesScope,
): Promise<Pick<ReportResult, 'columns' | 'rows' | 'totals'>> {
  const d = PROFIT_DIMS[group];
  const [sold, returned] = await Promise.all([
    prisma.$queryRaw<Raw[]>(sql`
      SELECT ${d.key} AS "key", ${d.label} AS "label", COALESCE(SUM(l."lineTotal"), 0) AS "revenue", COALESCE(SUM(l."lineCost"), 0) AS "cost"
      FROM "sale_lines" l JOIN "sales" s ON s."id" = l."saleId" ${d.joins}
      WHERE ${saleWhere(s)} GROUP BY 1, 2`),
    // Returns are grouped by the ORIGINAL sale, so a refund lands against the product, store and cashier that made the sale.
    prisma.$queryRaw<Raw[]>(sql`
      SELECT ${d.key} AS "key", ${d.label} AS "label", COALESCE(SUM(rl."amount"), 0) AS "refunds",
        COALESCE(SUM(CASE WHEN rl."restock" THEN rl."qtyBase" * l."unitCost" ELSE 0 END), 0) AS "restockedCost"
      FROM "sale_return_lines" rl JOIN "sale_returns" r ON r."id" = rl."returnId"
        JOIN "sale_lines" l ON l."id" = rl."saleLineId" JOIN "sales" s ON s."id" = l."saleId" JOIN "sales" os ON os."id" = s."id" ${d.joins}
      WHERE ${returnWhere(s)} GROUP BY 1, 2`),
  ]);

  const byKey = new Map<
    string,
    {
      label: string;
      revenue: MoneyDecimal;
      cost: MoneyDecimal;
      refunds: MoneyDecimal;
      restocked: MoneyDecimal;
    }
  >();
  const slot = (key: string, label: string) =>
    byKey.get(key) ?? { label, revenue: ZERO, cost: ZERO, refunds: ZERO, restocked: ZERO };
  for (const r of sold)
    byKey.set(String(r.key), {
      ...slot(String(r.key), String(r.label)),
      revenue: D(r.revenue),
      cost: D(r.cost),
    });
  for (const r of returned)
    byKey.set(String(r.key), {
      ...slot(String(r.key), String(r.label)),
      refunds: D(r.refunds),
      restocked: D(r.restockedCost),
    });

  const rows = [...byKey.values()]
    .map((x) => {
      const netRevenue = x.revenue.minus(x.refunds);
      const netCost = x.cost.minus(x.restocked);
      const profit = netRevenue.minus(netCost);
      return {
        label: x.label,
        revenue: toMoneyString(x.revenue),
        refunds: toMoneyString(x.refunds),
        netRevenue: toMoneyString(netRevenue),
        totalCost: toMoneyString(netCost),
        grossProfit: toMoneyString(profit),
        marginPct: netRevenue.isZero()
          ? null
          : profit.div(netRevenue).times(100).toDecimalPlaces(1).toFixed(1),
      };
    })
    .sort(
      (a, b) => D(b.grossProfit).comparedTo(D(a.grossProfit)) || a.label.localeCompare(b.label),
    );
  const tRevenue = sum(rows, 'netRevenue');
  const tProfit = sum(rows, 'grossProfit');
  return {
    columns: [
      { key: 'label', label: d.head, type: 'text' },
      { key: 'revenue', label: 'Sales', type: 'money' },
      { key: 'refunds', label: 'Refunds', type: 'money' },
      { key: 'netRevenue', label: 'After refunds', type: 'money' },
      { key: 'totalCost', label: 'Cost of goods', type: 'money' },
      { key: 'grossProfit', label: 'Gross profit', type: 'money' },
      { key: 'marginPct', label: 'Margin %', type: 'percent' },
    ],
    rows,
    totals: {
      label: 'Total',
      revenue: toMoneyString(sum(rows, 'revenue')),
      refunds: toMoneyString(sum(rows, 'refunds')),
      netRevenue: toMoneyString(tRevenue),
      totalCost: toMoneyString(sum(rows, 'totalCost')),
      grossProfit: toMoneyString(tProfit),
      marginPct: tRevenue.isZero()
        ? null
        : tProfit.div(tRevenue).times(100).toDecimalPlaces(1).toFixed(1),
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Discounts, voids and returns by cashier (Admin and Operations Manager only)
// ---------------------------------------------------------------------------------------------------------------------

export async function discountsVoidsReturns(
  prisma: PrismaService,
  s: SalesScope,
): Promise<Pick<ReportResult, 'columns' | 'rows' | 'totals'>> {
  const [disc, voids, rets] = await Promise.all([
    prisma.$queryRaw<Raw[]>(sql`
      SELECT s."cashierId" AS "key", COUNT(*)::int AS "sales", COUNT(*) FILTER (WHERE s."discountTotal" > 0)::int AS "discounted",
        COALESCE(SUM(s."discountTotal"), 0) AS "discounts", COALESCE(SUM(s."subtotal"), 0) AS "subtotal"
      FROM "sales" s WHERE ${saleWhere(s)} GROUP BY 1`),
    prisma.$queryRaw<Raw[]>(sql`
      SELECT s."cashierId" AS "key", COUNT(*)::int AS "voids" FROM "sales" s
      WHERE s."status" = 'VOIDED' AND (s."voidedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Lagos')::date BETWEEN ${s.from}::date AND ${s.to}::date
        ${s.locationIds ? sql`AND ${inList(sql`s."locationId"`, s.locationIds)}` : sql``}
        ${s.cashierId ? sql`AND s."cashierId" = ${s.cashierId}` : sql``}
      GROUP BY 1`),
    prisma.$queryRaw<Raw[]>(sql`
      SELECT r."processedById" AS "key", COUNT(*)::int AS "returns", COALESCE(SUM(r."refundAmount"), 0) AS "returned"
      FROM "sale_returns" r JOIN "sales" os ON os."id" = r."saleId" WHERE ${returnWhere(s)} GROUP BY 1`),
  ]);
  const ids = [...new Set([...disc, ...voids, ...rets].map((r) => String(r.key)))];
  const users = ids.length
    ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
    : [];
  const name = new Map(users.map((u) => [u.id, u.name]));
  const by = <T extends Raw>(rows: T[]) => new Map(rows.map((r) => [String(r.key), r]));
  const dm = by(disc);
  const vm = by(voids);
  const rm = by(rets);

  const rows = ids
    .map((id) => {
      const d = dm.get(id);
      const subtotal = D(d?.subtotal);
      return {
        label: name.get(id) ?? id,
        sales: Number(d?.sales ?? 0),
        discountedSales: Number(d?.discounted ?? 0),
        discounts: M(d?.discounts),
        discountPct: subtotal.isZero()
          ? null
          : D(d?.discounts).div(subtotal).times(100).toDecimalPlaces(1).toFixed(1),
        voids: Number(vm.get(id)?.voids ?? 0),
        returns: Number(rm.get(id)?.returns ?? 0),
        returned: M(rm.get(id)?.returned),
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
  return {
    columns: [
      { key: 'label', label: 'Cashier', type: 'text' },
      { key: 'sales', label: 'Sales', type: 'int' },
      { key: 'discountedSales', label: 'Sales with a discount', type: 'int' },
      { key: 'discounts', label: 'Discounts given', type: 'money' },
      { key: 'discountPct', label: 'Discount % of sales', type: 'percent' },
      { key: 'voids', label: 'Carts voided', type: 'int' },
      { key: 'returns', label: 'Returns', type: 'int' },
      { key: 'returned', label: 'Value returned', type: 'money' },
    ],
    rows,
    totals: {
      label: 'Total',
      sales: sumInt(rows, 'sales'),
      discountedSales: sumInt(rows, 'discountedSales'),
      discounts: toMoneyString(sum(rows, 'discounts')),
      voids: sumInt(rows, 'voids'),
      returns: sumInt(rows, 'returns'),
      returned: toMoneyString(sum(rows, 'returned')),
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Period totals for the dashboards
// ---------------------------------------------------------------------------------------------------------------------

export interface PeriodTotals {
  sales: number;
  revenue: string;
  discounts: string;
  returns: string;
  netRevenue: string;
  byMethod: Record<string, string>;
}

/** Sales, discounts, returns and takings by payment method for one period: the numbers on a store dashboard. */
export async function periodTotals(prisma: PrismaService, s: SalesScope): Promise<PeriodTotals> {
  const [[t], [rt], methods] = await Promise.all([
    prisma.$queryRaw<Raw[]>(sql`
      SELECT COUNT(*)::int AS "sales", COALESCE(SUM(s."total"), 0) AS "revenue", COALESCE(SUM(s."discountTotal"), 0) AS "discounts"
      FROM "sales" s WHERE ${saleWhere(s)}`),
    prisma.$queryRaw<Raw[]>(sql`
      SELECT COALESCE(SUM(r."refundAmount"), 0) AS "returned" FROM "sale_returns" r JOIN "sales" os ON os."id" = r."saleId" WHERE ${returnWhere(s)}`),
    prisma.$queryRaw<Raw[]>(sql`
      SELECT p."method"::text AS "method", COALESCE(SUM(p."amount"), 0) AS "amount"
      FROM "sale_payments" p JOIN "sales" s ON s."id" = p."saleId" WHERE ${saleWhere(s)} GROUP BY 1`),
  ]);
  const by: Record<string, string> = {
    CASH: '0.00',
    TRANSFER: '0.00',
    CARD: '0.00',
    CREDIT: '0.00',
  };
  for (const m of methods) by[String(m.method)] = M(m.amount);
  return {
    sales: Number(t?.sales ?? 0),
    revenue: M(t?.revenue),
    discounts: M(t?.discounts),
    returns: M(rt?.returned),
    netRevenue: toMoneyString(D(t?.revenue).minus(D(rt?.returned))),
    byMethod: by,
  };
}

/** The most weeks the weekly product report shows side by side; more would not fit a page. */
export const PRODUCT_WEEKLY_MAX_WEEKS = 13;

/** The Mondays of the weeks that touch the period (weeks run Monday to Sunday, as everywhere else). */
export function mondaysBetween(from: string, to: string): string[] {
  const day = (s: string) => new Date(`${s}T00:00:00Z`);
  const start = day(from);
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  const out: string[] = [];
  for (const d = start; d <= day(to); d.setUTCDate(d.getUTCDate() + 7))
    out.push(d.toISOString().slice(0, 10));
  return out;
}

const SHORT_MONTH = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/**
 * Product sales by week, with stock left (GDAS feedback, 3 Dec 2026): for each product, how many were sold each week
 * (after returns made that week) and how many are in stock now, at the stores in scope. Quantities only, never money, so
 * every role with sales may run it for the stores it may see. A product shows when it sold in the period or has stock.
 * The weeks are clipped to the period: the first and last may be part-weeks.
 */
export async function productWeekly(
  prisma: PrismaService,
  s: SalesScope,
): Promise<Pick<ReportResult, 'columns' | 'rows' | 'totals' | 'note'>> {
  const weeks = mondaysBetween(s.from, s.to);
  if (weeks.length > PRODUCT_WEEKLY_MAX_WEEKS)
    throw new AppError(
      ErrorCode.VALIDATION_FAILED,
      `Choose a period of ${PRODUCT_WEEKLY_MAX_WEEKS} weeks or less for this report.`,
    );
  const week = (v: unknown) => String(v);
  const sold = await prisma.$queryRaw<Raw[]>(sql`
    SELECT l."productId" AS "key", date_trunc('week', s."businessDate")::date::text AS "week",
      COALESCE(SUM(l."qtyBase"), 0) AS "qty"
    FROM "sale_lines" l JOIN "sales" s ON s."id" = l."saleId"
    WHERE ${saleWhere(s)} GROUP BY 1, 2`);
  const returned = await prisma.$queryRaw<Raw[]>(sql`
    SELECT l."productId" AS "key", date_trunc('week', r."businessDate")::date::text AS "week",
      COALESCE(SUM(rl."qtyBase"), 0) AS "qty"
    FROM "sale_return_lines" rl JOIN "sale_returns" r ON r."id" = rl."returnId"
      JOIN "sale_lines" l ON l."id" = rl."saleLineId" JOIN "sales" os ON os."id" = r."saleId"
    WHERE ${returnWhere(s)} GROUP BY 1, 2`);
  // Stock now at the stores in scope (every active store when the scope is all of them).
  const stock = await prisma.$queryRaw<Raw[]>(sql`
    SELECT b."productId" AS "key", COALESCE(SUM(b."qtyOnHand"), 0) AS "qty"
    FROM "stock_balances" b JOIN "locations" lo ON lo."id" = b."locationId"
    WHERE ${s.locationIds ? inList(sql`b."locationId"`, s.locationIds) : sql`lo."type" = 'STORE' AND lo."isActive"`}
    GROUP BY 1 HAVING SUM(b."qtyOnHand") <> 0`);

  const net = new Map<string, Map<string, MoneyDecimal>>();
  const add = (key: string, w: string, q: MoneyDecimal) => {
    const m = net.get(key) ?? new Map<string, MoneyDecimal>();
    m.set(w, (m.get(w) ?? ZERO).plus(q));
    net.set(key, m);
  };
  for (const r of sold) add(String(r.key), week(r.week), D(r.qty));
  for (const r of returned) add(String(r.key), week(r.week), D(r.qty).negated());
  const onHand = new Map(stock.map((r) => [String(r.key), D(r.qty)]));
  const ids = [...new Set([...net.keys(), ...onHand.keys()])];
  const products = ids.length
    ? await prisma.product.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, baseUom: true },
      })
    : [];

  const label = (monday: string) => {
    const [, m, d] = monday.split('-');
    return `Week of ${Number(d)} ${SHORT_MONTH[Number(m) - 1]}`;
  };
  const rows = products
    .map((p) => {
      const perWeek = net.get(p.id) ?? new Map<string, MoneyDecimal>();
      const total = weeks.reduce((a, w) => a.plus(perWeek.get(w) ?? ZERO), ZERO);
      return {
        label: p.name,
        uom: p.baseUom.toLowerCase(),
        ...Object.fromEntries(weeks.map((w) => [`w${w}`, (perWeek.get(w) ?? ZERO).toFixed(3)])),
        total: total.toFixed(3),
        onHand: (onHand.get(p.id) ?? ZERO).toFixed(3),
      } as Record<string, Cell>;
    })
    // Best sellers first, then what is sitting on the shelf.
    .sort(
      (a, b) => D(b.total).comparedTo(D(a.total)) || String(a.label).localeCompare(String(b.label)),
    );
  return {
    columns: [
      { key: 'label', label: 'Product', type: 'text' },
      { key: 'uom', label: 'Unit', type: 'text' },
      // A part-week at the start is named from the first day it covers, not the Monday before the period.
      ...weeks.map((w) => ({
        key: `w${w}`,
        label: label(w < s.from ? s.from : w),
        type: 'qty' as const,
      })),
      { key: 'total', label: 'Sold in period', type: 'qty' },
      { key: 'onHand', label: 'In stock now', type: 'qty' },
    ],
    rows,
    note: 'Sold is after returns made that week. In stock now is today, at the stores shown, not at the end of the period.',
  };
}
