import type { Prisma } from '../generated/prisma/client';

/**
 * Keeps a supply order in step with its invoice. Receivables calls this when a payment changes the invoice or the invoice is
 * cancelled. It lives apart from the supply services so receivables does not depend on them.
 */
export async function syncSupplyOrderFromInvoice(
  tx: Prisma.TransactionClient,
  inv: { id: string; supplyOrderId: string | null; status: string },
): Promise<void> {
  if (!inv.supplyOrderId) return;
  if (inv.status === 'CANCELLED') {
    // The invoice is void: the order can be invoiced again, so the link is released.
    await tx.supplyOrder.update({
      where: { id: inv.supplyOrderId },
      data: { status: 'DELIVERED', invoiceId: null, version: { increment: 1 } },
    });
    await tx.invoice.update({ where: { id: inv.id }, data: { supplyOrderId: null } });
    return;
  }
  const status = inv.status === 'PAID' ? 'PAID' : 'INVOICED';
  await tx.supplyOrder.updateMany({
    where: { id: inv.supplyOrderId, status: { in: ['INVOICED', 'PAID'] }, NOT: { status } },
    data: { status, version: { increment: 1 } },
  });
}
