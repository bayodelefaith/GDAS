import { dec, priceVariance, toMoneyString } from '@gdas/shared';
import { dateToBd } from '../common/business-date';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * What the purchase order screen shows beyond the order itself (docs/design/screen-behaviour.md §5): the price last paid for each line, a
 * flag when today's price has risen, the people and times in the order's history, and where it will be sent. All of it is for
 * the Admin and Operations Manager: it carries prices and contact details.
 */

/** The phone number as shown on screen: the start and the last four digits, nothing in between. */
export function maskPhone(raw: string): string {
  // Stored in international form; shown the way people write it here: +234 803 ... as 0803 ...
  const digits = raw.replace(/[\s-]/g, '').replace(/^\+234(?=\d{10}$)/, '0');
  if (digits.length < 9) return '***';
  return `${digits.slice(0, digits.startsWith('+') ? 5 : 4)} *** ${digits.slice(-4)}`;
}

const TRAIL: Record<string, string> = {
  PO_CREATED: 'created the draft',
  PO_UPDATED: 'changed the order',
  PO_PRICED: 'entered the prices',
  PO_SUBMITTED: 'sent it for approval',
  PO_APPROVED: 'approved it',
  PO_APPROVAL_WITHDRAWN: 'withdrew the request for approval',
  PO_SENT: 'sent it to the vendor',
  PO_RESENT: 'sent it to the vendor again',
  PO_CANCELLED: 'cancelled it',
  PO_CONFIRMED: "recorded the vendor's confirmation",
  PO_AMENDED: 'amended it',
  PO_CANCELLATION_NOTICE_SENT: 'told the vendor it is cancelled',
};

/** The words for one recorded action, or null for anything that is not part of the order's story. */
export function trailText(action: string, reason?: string | null): string | null {
  const text = TRAIL[action];
  if (!text) return null;
  const why = reason?.trim();
  return why ? `${text}: ${why}` : text;
}

/**
 * The last price this vendor billed for each (product, pack), from vendor invoices that were not cancelled, newest first. It is
 * what "last paid" means on the order: the figure to compare today's price with.
 */
export async function lastPaid(
  prisma: PrismaService,
  vendorId: string,
  keys: { productId: string; packId: string }[],
): Promise<Map<string, { price: string; on: string }>> {
  const out = new Map<string, { price: string; on: string }>();
  if (keys.length === 0) return out;
  const rows = await prisma.vendorInvoiceLine.findMany({
    where: {
      invoice: { vendorId, cancelledAt: null },
      OR: keys.map((k) => ({ productId: k.productId, packId: k.packId })),
    },
    include: { invoice: { select: { invoiceDate: true } } },
    orderBy: [{ invoice: { invoiceDate: 'desc' } }, { id: 'desc' }],
  });
  for (const r of rows) {
    const k = `${r.productId}|${r.packId}`;
    if (!out.has(k))
      out.set(k, {
        price: toMoneyString(r.unitPrice.toString()),
        on: dateToBd(r.invoice.invoiceDate),
      });
  }
  return out;
}

/** True when today's price is higher than the last one paid by more than the allowed fraction (setting, 0.0200 = 2%). */
export function priceHasRisen(price: string, last: string, tolerance: string): boolean {
  const v = priceVariance({ agreed: last, actual: price, tolerance });
  return v !== null && v.beyond && dec(v.pct).gt(0);
}

type Db = Pick<PrismaService, 'auditLog' | 'approvalRequest' | 'user'>;

/** Who did what and when, oldest first. Plain words only: the audit rows' before and after are never passed on. */
export async function orderTrail(
  db: Db,
  orderId: string,
): Promise<{ at: Date; actor: string; text: string }[]> {
  const [logs, rejections] = await Promise.all([
    db.auditLog.findMany({
      where: { entityType: 'PurchaseOrder', entityId: orderId, action: { in: Object.keys(TRAIL) } },
      select: { at: true, actorId: true, action: true, reason: true },
    }),
    db.approvalRequest.findMany({
      where: { entityType: 'PurchaseOrder', entityId: orderId, status: 'REJECTED' },
      select: { decidedAt: true, decidedById: true, decisionNote: true },
    }),
  ]);
  const ids = [
    ...new Set(
      [...logs.map((l) => l.actorId), ...rejections.map((r) => r.decidedById)].filter(
        (id): id is string => Boolean(id),
      ),
    ),
  ];
  const people = await db.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  const name = new Map(people.map((p: { id: string; name: string }) => [p.id, p.name]));
  const entries = [
    ...logs.flatMap((l) => {
      const text = trailText(l.action, l.reason);
      return text
        ? [{ at: l.at, actor: (l.actorId && name.get(l.actorId)) || 'The system', text }]
        : [];
    }),
    ...rejections.flatMap((r) =>
      r.decidedAt
        ? [
            {
              at: r.decidedAt,
              actor: (r.decidedById && name.get(r.decidedById)) || 'Someone',
              text: `rejected it${r.decisionNote?.trim() ? `: ${r.decisionNote.trim()}` : ''}`,
            },
          ]
        : [],
    ),
  ];
  return entries.sort((a, b) => a.at.getTime() - b.at.getTime());
}
