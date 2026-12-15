import { Role } from '@gdas/shared';
import type { AuthUser } from '../common/request-context';

/**
 * Who does what in purchasing.
 * - Admin and Operations Manager: everything, including LPOs, payment tracking (D41) and orders for the piggery.
 * - Sales Manager (D42): buys for their own stores like an Operations Manager (price, approve and Send up to the PO
 *   threshold, D21), but never sees LPOs or payment, and never orders for the piggery.
 * - Everyone else: their own draft orders, without prices.
 */
export const isPoManager = (u: Pick<AuthUser, 'role'>): boolean =>
  u.role === Role.ADMIN || u.role === Role.OPS_MANAGER;

export const isBuyer = (u: Pick<AuthUser, 'role'>): boolean =>
  isPoManager(u) || u.role === Role.SALES_MANAGER;

/** Whether the user may see and act on this order at all. A Sales Manager: orders to their stores, and their own. */
export function inPoScope(
  u: Pick<AuthUser, 'id' | 'role' | 'locationIds'>,
  po: { createdById: string; deliveryLocationId: string | null; deliverToPiggery: boolean },
): boolean {
  if (isPoManager(u)) return true;
  if (po.createdById === u.id) return true;
  return (
    u.role === Role.SALES_MANAGER &&
    !po.deliverToPiggery &&
    po.deliveryLocationId !== null &&
    u.locationIds.includes(po.deliveryLocationId)
  );
}
