import { z } from 'zod';

const idStr = z.string().min(1).max(40);
const businessDateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** The reports in docs/modules/dashboards-reports §3 that exist so far. */
export const REPORT_KEYS = [
  'sales.daily',
  'sales.weekly',
  'sales.top-products',
  'sales.top-customers',
  'sales.profit',
  'sales.discounts-voids-returns',
  'sales.cash-reconciliation',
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
  'farm.germination',
  'farm.tasks',
  'farm.cycle-money',
  'supply.weekly-tracker',
  'supply.waste',
  'supply.deliveries',
  'supply.order-profit',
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
