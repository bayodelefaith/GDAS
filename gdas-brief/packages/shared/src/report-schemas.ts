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

export const DASHBOARD_PERIODS = ['today', 'week', 'month', 'custom'] as const;
/** Longest stretch a custom dashboard period may cover, in days. */
export const DASHBOARD_MAX_DAYS = 366;
/**
 * The dashboard's period. `custom` (Admin and Operations Manager) takes `from` and `to`, both business dates, at most
 * DASHBOARD_MAX_DAYS apart; the server also refuses a `to` after today.
 */
export const dashboardQuerySchema = z
  .object({
    period: z.enum(DASHBOARD_PERIODS).default('today'),
    locationId: idStr.optional(),
    from: businessDateStr.optional(),
    to: businessDateStr.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.period !== 'custom') {
      if (v.from || v.to)
        ctx.addIssue({
          code: 'custom',
          path: ['from'],
          message: 'Dates are only for a custom period.',
        });
      return;
    }
    if (!v.from || !v.to) {
      ctx.addIssue({
        code: 'custom',
        path: ['from'],
        message: 'Choose both a start and an end date.',
      });
      return;
    }
    if (v.from > v.to)
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: 'The end date cannot be before the start date.',
      });
    const days = (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 + 1;
    if (days > DASHBOARD_MAX_DAYS)
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `Choose ${DASHBOARD_MAX_DAYS} days or fewer.`,
      });
  });
export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;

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
