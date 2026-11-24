import { Injectable } from '@nestjs/common';
import { dec } from '@gdas/shared';
import type { Prisma } from '../generated/prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * Keeps the low-stock alert rows in step with the stock (docs/05 §6). It only writes `AlertState` rows, inside the
 * transaction of the stock write that caused the change, so a rolled-back sale never leaves an alert behind. It sends
 * nothing: people are told afterwards by the dispatcher, so a stock write never waits on email.
 */
@Injectable()
export class AlertStateService {
  /** Called by the stock ledger after every movement. A product with no reorder setting at that place has no alert. */
  async onBalanceChanged(
    tx: Tx,
    productId: string,
    locationId: string,
    qtyOnHand: Prisma.Decimal | string,
  ): Promise<void> {
    const setting = await tx.reorderSetting.findUnique({
      where: { productId_locationId: { productId, locationId } },
      select: { minLevel: true },
    });
    if (!setting) return;
    await this.apply(tx, productId, locationId, qtyOnHand, setting.minLevel);
  }

  /**
   * At or below the minimum: fire (once; a second attempt hits the open-alert unique index and is skipped). Above it:
   * resolve any open alert. Returns what changed so the daily scan can report it.
   */
  async apply(
    tx: Tx,
    productId: string,
    locationId: string,
    qtyOnHand: Prisma.Decimal | string,
    minLevel: Prisma.Decimal | string,
  ): Promise<'FIRED' | 'RESOLVED' | 'UNCHANGED'> {
    if (dec(qtyOnHand.toString()).lte(minLevel.toString())) {
      const res = await tx.alertState.createMany({
        data: [{ type: 'LOW_STOCK', productId, locationId }],
        skipDuplicates: true,
      });
      return res.count > 0 ? 'FIRED' : 'UNCHANGED';
    }
    const res = await tx.alertState.updateMany({
      where: { type: 'LOW_STOCK', productId, locationId, resolvedAt: null },
      data: { resolvedAt: new Date() },
    });
    return res.count > 0 ? 'RESOLVED' : 'UNCHANGED';
  }
}
