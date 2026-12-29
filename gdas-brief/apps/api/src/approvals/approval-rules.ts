import { FieldClass, Role, fieldVisibility } from '@gdas/shared';

export type ApprovalTypeName =
  | 'DISCOUNT'
  | 'REFUND'
  | 'CREDIT_EXCEPTION'
  | 'RESTRICTED_PRODUCT'
  | 'REQUISITION'
  | 'TRANSFER'
  | 'ISSUE_TO_PIGGERY'
  | 'STOCK_ADJUSTMENT'
  | 'WRITE_OFF'
  | 'COUNT_VARIANCE'
  | 'PO'
  | 'EXPENSE'
  | 'PAYROLL_RUN'
  | 'CLOSED_DAY_EDIT'
  | 'CASH_VARIANCE'
  | 'REMINDER_BATCH'
  | 'BANK_DETAIL_REVIEW'
  | 'FARM_STOCK_REQUEST'
  | 'FARM_PRODUCE_REQUEST'
  | 'CYCLE_ABANDONMENT';

export interface Thresholds {
  /** purchasing.poApprovalThreshold */
  po: string;
  /** finance.expenseApprovalThreshold */
  expense: string;
}

export type Approver = 'ADMIN' | 'ADMIN_OR_OPS';

const ADMIN_ONLY: ReadonlySet<ApprovalTypeName> = new Set([
  'CREDIT_EXCEPTION',
  'RESTRICTED_PRODUCT',
  'PAYROLL_RUN',
  'CLOSED_DAY_EDIT',
  'REMINDER_BATCH',
  'BANK_DETAIL_REVIEW',
  // D31: a store's request of a farm is the Admin's to approve.
  'FARM_STOCK_REQUEST',
  'FARM_PRODUCE_REQUEST',
]);

/**
 * D42: what a Sales Manager decides, for their own stores only (see `canDecide`): store sales (discounts, refunds, cash
 * variances), store stock (transfers, adjustments, write-offs, count variances) and purchase orders within the threshold.
 */
export const SALES_MANAGER_TYPES: ReadonlySet<ApprovalTypeName> = new Set([
  'DISCOUNT',
  'REFUND',
  'CASH_VARIANCE',
  'TRANSFER',
  'STOCK_ADJUSTMENT',
  'WRITE_OFF',
  'COUNT_VARIANCE',
  'PO',
]);

/**
 * What kind of money a request's amount is (docs/03 §4). Every type is listed, so a new one cannot be added without saying.
 * Types that carry no amount today are given the class one would have.
 */
const AMOUNT_CLASS: Readonly<Record<ApprovalTypeName, FieldClass>> = {
  DISCOUNT: FieldClass.SELLING_PRICE_STORE,
  REFUND: FieldClass.SELLING_PRICE_STORE,
  RESTRICTED_PRODUCT: FieldClass.SELLING_PRICE_STORE,
  CASH_VARIANCE: FieldClass.SELLING_PRICE_STORE,
  CLOSED_DAY_EDIT: FieldClass.SELLING_PRICE_STORE,
  REMINDER_BATCH: FieldClass.SELLING_PRICE_STORE,
  CREDIT_EXCEPTION: FieldClass.CREDIT_CONTROL,
  STOCK_ADJUSTMENT: FieldClass.COST,
  WRITE_OFF: FieldClass.COST,
  COUNT_VARIANCE: FieldClass.COST,
  TRANSFER: FieldClass.COST,
  REQUISITION: FieldClass.COST,
  ISSUE_TO_PIGGERY: FieldClass.COST,
  FARM_STOCK_REQUEST: FieldClass.COST,
  FARM_PRODUCE_REQUEST: FieldClass.COST,
  PO: FieldClass.VENDOR_PRICE,
  EXPENSE: FieldClass.FARM_MONEY,
  CYCLE_ABANDONMENT: FieldClass.FARM_MONEY,
  PAYROLL_RUN: FieldClass.PAYROLL,
  BANK_DETAIL_REVIEW: FieldClass.PAYROLL,
};

/**
 * A request as `role` may receive it: the amount is removed when they may not see that kind of money, on their own requests
 * too. The response filter cannot do this by name, because "amount" is a cost on one request and a selling price on another.
 */
export function visibleTo<T extends { type: string; amount: unknown }>(
  request: T,
  role: Role,
): Omit<T, 'amount'> & Partial<Pick<T, 'amount'>> {
  const cls = AMOUNT_CLASS[request.type as ApprovalTypeName] as FieldClass | undefined;
  if (cls && fieldVisibility(role, cls) !== 'NONE') return request;
  const { amount: _hidden, ...rest } = request;
  return rest;
}

/** A Sales Manager may decide only when the request names a place and every place it names is one of theirs. */
export function withinPlaces(
  places: { locationId: string | null; toLocationId: string | null },
  mine: readonly string[],
): boolean {
  if (!places.locationId || !mine.includes(places.locationId)) return false;
  return places.toLocationId === null || mine.includes(places.toLocationId);
}

/**
 * Who may decide an approval (docs/03 §3, single source). Amount-sensitive types escalate above their threshold.
 * Amounts are strings; comparison is exact (decimal strings of the same scale never go through floats).
 */
export function requiredApprover(
  type: ApprovalTypeName,
  amount: string | null,
  t: Thresholds,
): Approver {
  if (ADMIN_ONLY.has(type)) return 'ADMIN';
  if (type === 'PO' && amount !== null && gt(amount, t.po)) return 'ADMIN';
  if (type === 'EXPENSE' && amount !== null && gt(amount, t.expense)) return 'ADMIN';
  return 'ADMIN_OR_OPS';
}

/** Exact decimal "a > b" for non-negative decimal strings without using floating point. */
export function gt(a: string, b: string): boolean {
  const [ai = '0', af = ''] = a.split('.');
  const [bi = '0', bf = ''] = b.split('.');
  const x = ai.replace(/^0+(?=\d)/, '');
  const y = bi.replace(/^0+(?=\d)/, '');
  if (x.length !== y.length) return x.length > y.length;
  if (x !== y) return x > y;
  const n = Math.max(af.length, bf.length);
  return af.padEnd(n, '0') > bf.padEnd(n, '0');
}

export interface DecisionContext {
  type: ApprovalTypeName;
  amount: string | null;
  requestedById: string;
  approver: { id: string; role: Role; locationIds?: readonly string[] };
  /** The places the request concerns (D42). */
  places?: { locationId: string | null; toLocationId: string | null };
  /** Set when the approver acts through an active delegation from an ADMIN. */
  delegation?: { fromUserId: string; poLimit: string | null } | null;
  thresholds: Thresholds;
}

export type DecisionResult =
  { allowed: true; onBehalfOfId?: string } | { allowed: false; reason: string };

/**
 * Decides whether `approver` may approve now: role vs required approver, self-approval rule, delegation limits.
 * Self-approval is refused for everyone except ADMIN; an OPS_MANAGER may approve their own PO within the threshold
 * (decision D19: Ops Manager has full PO rights within threshold), and so may a SALES_MANAGER for their stores (D42).
 * A SALES_MANAGER decides only the kinds in SALES_MANAGER_TYPES, below the Admin's thresholds, for their own places.
 */
export function canDecide(c: DecisionContext): DecisionResult {
  const required = requiredApprover(c.type, c.amount, c.thresholds);
  const { approver } = c;
  const isAdmin = approver.role === Role.ADMIN;
  const isOps = approver.role === Role.OPS_MANAGER;
  const isSales =
    approver.role === Role.SALES_MANAGER &&
    SALES_MANAGER_TYPES.has(c.type) &&
    withinPlaces(c.places ?? { locationId: null, toLocationId: null }, approver.locationIds ?? []);

  let onBehalfOfId: string | undefined;
  let allowedByRole = required === 'ADMIN' ? isAdmin : isAdmin || isOps || isSales;

  if (!allowedByRole && c.delegation) {
    // A delegate stands in for an ADMIN, so they may decide anything an Admin may, up to the PO limit if one is set.
    const limited =
      c.type === 'PO' &&
      c.delegation.poLimit !== null &&
      c.amount !== null &&
      gt(c.amount, c.delegation.poLimit);
    if (limited)
      return { allowed: false, reason: 'This purchase order is above your delegated limit.' };
    allowedByRole = true;
    onBehalfOfId = c.delegation.fromUserId;
  }
  if (!allowedByRole) {
    return {
      allowed: false,
      reason:
        required === 'ADMIN'
          ? 'Only an Admin can decide this request.'
          : approver.role === Role.SALES_MANAGER
            ? 'A Sales Manager decides only store requests for their own stores.'
            : 'Only an Admin or Operations Manager can decide this request.',
    };
  }

  if (c.requestedById === approver.id && !isAdmin) {
    const opsOwnPo = (isOps || isSales) && c.type === 'PO' && required === 'ADMIN_OR_OPS';
    if (!opsOwnPo) return { allowed: false, reason: 'You cannot approve your own request.' };
  }
  return { allowed: true, onBehalfOfId };
}
