import { z } from 'zod';

const idStr = z.string().min(1).max(40);
const businessDateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** The reports in docs/modules/dashboards-reports §3 that exist so far. */
export const REPORT_KEYS = [
  'sales.daily',
  'sales.weekly',
  'sales.top-products',
  'sales.product-weekly',
  'sales.top-customers',
  'sales.profit',
  'sales.discounts-voids-returns',
  'sales.cash-reconciliation',
  'sales.cash-variance-by-cashier',
  'sales.referrals',
  'receivables.aging',
  'receivables.statement',
  'advisory.problems',
  'advisory.products',
  'advisory.conversion',
  'advisory.outcomes',
  'advisory.review',
  'farm.cycle-summary',
  'farm.yield',
  'farm.treatments',
  'farm.harvest-destinations',
  'farm.harvest-reconciliation',
  'farm.germination',
  'farm.tasks',
  'farm.water',
  'farm.cycle-money',
  'supply.weekly-tracker',
  'supply.waste',
  'supply.deliveries',
  'supply.order-profit',
  'finance.revenue',
  'finance.unit-pnl',
  'finance.consolidated-pnl',
  'finance.cash-position',
  'finance.expenses',
  'piggery.summary',
  'payroll.summary',
  'payroll.cost-by-unit',
  'payroll.remittance',
  'payroll.advances',
  'payroll.ytd',
  'payroll.overtime',
  'payroll.revenue-ratio',
] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];

export const REPORT_GROUPS = [
  'day',
  'week',
  'store',
  'cashier',
  'method',
  'category',
  'product',
  'month',
  'farm',
] as const;

/** Filters shared by every report; each report uses the ones that make sense for it and ignores the rest. */
export const reportQuerySchema = z
  .object({
    from: businessDateStr.optional(),
    to: businessDateStr.optional(),
    locationId: idStr.optional(),
    cashierId: idStr.optional(),
    customerId: idStr.optional(),
    groupBy: z.enum(REPORT_GROUPS).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();
export type ReportQuery = z.infer<typeof reportQuerySchema>;

export const DASHBOARD_PERIODS = ['today', 'week', 'month'] as const;
export const dashboardQuerySchema = z
  .object({ period: z.enum(DASHBOARD_PERIODS).default('today'), locationId: idStr.optional() })
  .strict();

/** The cashier's counter screen: one store, the signed-in person's own till and sales for today. */
export const counterQuerySchema = z.object({ locationId: idStr.optional() }).strict();

/** The dashboard cards a person may hide or move. "Needs your attention" and the top tiles are always shown. */
export const DASHBOARD_SECTIONS = [
  'sales',
  'byStore',
  'receivables',
  'finance',
  'payroll',
  'farm',
  'supply',
  'advisory',
  'myShift',
  'overdueCredit',
  'salesTrend',
  'stockAlerts',
] as const;
export type DashboardSection = (typeof DASHBOARD_SECTIONS)[number];
export const dashboardPreferenceSchema = z
  .object({
    hidden: z.array(z.enum(DASHBOARD_SECTIONS)).max(DASHBOARD_SECTIONS.length),
    order: z.array(z.enum(DASHBOARD_SECTIONS)).max(DASHBOARD_SECTIONS.length),
  })
  .strict();
export type DashboardPreference = z.infer<typeof dashboardPreferenceSchema>;
