import { dec } from '@gdas/shared';
import type { Prisma } from '../generated/prisma/client';

/** What a requisition's status should be from its lines: nothing sent, some sent, or all that was approved sent. */
export function requisitionStatusFromLines(
  lines: { qtyApproved: { toString(): string } | null; qtyIssued: { toString(): string } }[],
): 'APPROVED' | 'PARTIALLY_ISSUED' | 'ISSUED' {
  const wanted = lines.filter((l) => l.qtyApproved && dec(l.qtyApproved.toString()).gt(0));
  const anyIssued = lines.some((l) => dec(l.qtyIssued.toString()).gt(0));
  if (
    wanted.length > 0 &&
    wanted.every((l) => dec(l.qtyIssued.toString()).gte(l.qtyApproved!.toString()))
  )
    return 'ISSUED';
  return anyIssued ? 'PARTIALLY_ISSUED' : 'APPROVED';
}

/**
 * Gives back to a requisition what a transfer did not take: when the transfer is cancelled before it is sent, or the source sends
 * less than was asked. The quantities can then be issued again. Lives apart from the services so the transfers module does not
 * depend on the requisitions one.
 */
export async function releaseRequisitionQty(
  tx: Prisma.TransactionClient,
  requisitionId: string | null,
  byProduct: Map<string, string>,
): Promise<void> {
  if (!requisitionId || byProduct.size === 0) return;
  const req = await tx.requisition.findUnique({
    where: { id: requisitionId },
    include: { lines: true },
  });
  if (!req || !['APPROVED', 'PARTIALLY_ISSUED', 'ISSUED'].includes(req.status)) return;
  for (const l of req.lines) {
    const back = byProduct.get(l.productId);
    if (!back || dec(back).lte(0)) continue;
    const next = dec(l.qtyIssued.toString()).minus(back);
    await tx.requisitionLine.update({
      where: { id: l.id },
      data: { qtyIssued: (next.lt(0) ? dec(0) : next).toFixed(3) },
    });
  }
  const fresh = await tx.requisitionLine.findMany({ where: { requisitionId } });
  await tx.requisition.update({
    where: { id: requisitionId },
    data: { status: requisitionStatusFromLines(fresh) },
  });
}
