import { Injectable } from '@nestjs/common';
import { ErrorCode, dec } from '@gdas/shared';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import type { AuthUser } from '../common/request-context';
import type { Prisma } from '../generated/prisma/client';
import { AdjustmentsService } from '../inventory/adjustments.service';
import { releaseRequisitionQty } from '../inventory/requisition-sync';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;
const STOCK_TYPES = ['STORE', 'FARM', 'SUPPLY_HOLDING', 'CENTRAL', 'PIGGERY'] as const;
const OPEN_TRANSFER = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'] as const;
const OPEN_COUNT = ['OPEN', 'SUBMITTED'] as const;
const OPEN_ADJUSTMENT = ['DRAFT', 'PENDING_APPROVAL'] as const;

interface ZeroLine {
  productId: string;
  batchId: string | null;
  qtyChange: string;
}

/**
 * Resetting one store, farm, supply business or piggery (GDAS, 4 Dec 2026: "zero stock, keep history"). Nothing is
 * deleted. Its open stock documents are cancelled, and one approved adjustment per stock location brings every product
 * to zero, booked as a loss like any adjustment. Stock on its way to or from the place must arrive first.
 */
@Injectable()
export class PlaceResetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adjustments: AdjustmentsService,
    private readonly approvals: ApprovalsService,
    private readonly audit: AuditService,
  ) {}

  private async place(db: PrismaService | Tx, unitId: string) {
    const unit = await db.unit.findUnique({
      where: { id: unitId },
      include: {
        locations: {
          where: { type: { in: [...STOCK_TYPES] } },
          select: { id: true, name: true, code: true, type: true },
          orderBy: { name: 'asc' },
        },
      },
    });
    if (!unit) throw new AppError(ErrorCode.NOT_FOUND, 'Place not found.');
    return unit;
  }

  /** What resetting would change, so the Admin can see it before pressing the button. */
  async preview(unitId: string) {
    const unit = await this.place(this.prisma, unitId);
    const ids = unit.locations.map((l) => l.id);
    const balances = await this.prisma.stockBalance.findMany({
      where: { locationId: { in: ids }, NOT: { qtyOnHand: 0 } },
      select: { locationId: true, qtyOnHand: true, avgCost: true },
    });
    const [inTransit, transfers, counts, adjustments] = await Promise.all([
      this.prisma.transfer.findMany({
        where: {
          status: 'DISPATCHED',
          OR: [{ fromLocationId: { in: ids } }, { toLocationId: { in: ids } }],
        },
        select: { id: true, number: true },
      }),
      this.prisma.transfer.count({
        where: {
          status: { in: [...OPEN_TRANSFER] },
          OR: [{ fromLocationId: { in: ids } }, { toLocationId: { in: ids } }],
        },
      }),
      this.prisma.stockCount.count({
        where: { locationId: { in: ids }, status: { in: [...OPEN_COUNT] } },
      }),
      this.prisma.stockAdjustment.count({
        where: { locationId: { in: ids }, status: { in: [...OPEN_ADJUSTMENT] } },
      }),
    ]);
    return {
      unit: { id: unit.id, name: unit.name, type: unit.type },
      locations: unit.locations.map((l) => {
        const mine = balances.filter((b) => b.locationId === l.id);
        return {
          id: l.id,
          name: l.name,
          type: l.type,
          products: mine.length,
          value: mine
            .reduce((s, b) => s.plus(b.qtyOnHand.abs().times(b.avgCost)), dec(0))
            .toFixed(2),
        };
      }),
      inTransit,
      willCancel: { transfers, counts, adjustments },
    };
  }

  async reset(user: AuthUser, unitId: string, reason: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const unit = await this.place(tx, unitId);
        const ids = unit.locations.map((l) => l.id);
        if (ids.length === 0)
          throw new AppError(ErrorCode.INVALID_STATE, `${unit.name} holds no stock.`);
        await tx.$queryRaw`SELECT "id" FROM "locations" WHERE "id" = ANY(${ids}::text[]) FOR UPDATE`;
        const why = `Reset of ${unit.name}: ${reason}`;

        const moving = await tx.transfer.findMany({
          where: {
            status: 'DISPATCHED',
            OR: [{ fromLocationId: { in: ids } }, { toLocationId: { in: ids } }],
          },
          select: { number: true },
        });
        if (moving.length)
          throw new AppError(
            ErrorCode.INVALID_STATE,
            `Stock is on its way to or from ${unit.name} (${moving.map((m) => m.number).join(', ')}). Receive ${moving.length === 1 ? 'it' : 'them'} first, then reset.`,
          );

        const cancelled = {
          transfers: await this.cancelTransfers(tx, ids, why, user.id),
          counts: await this.cancelCounts(tx, ids, why, user.id),
          adjustments: await this.cancelAdjustments(tx, ids, why, user.id),
        };

        const made: { location: string; number: string; lines: number }[] = [];
        for (const loc of unit.locations) {
          const lines = await this.zeroLines(tx, loc.id);
          if (lines.length === 0) continue;
          const a = await this.adjustments.createApproved(tx, {
            locationId: loc.id,
            reason: why,
            lines,
            by: user.id,
          });
          made.push({ location: loc.name, number: a.number, lines: lines.length });
        }

        await this.audit.record(
          {
            action: 'PLACE_RESET',
            entityType: 'Unit',
            entityId: unit.id,
            actorId: user.id,
            after: { adjustments: made, cancelled },
            reason,
          },
          tx,
        );
        return { unit: { id: unit.id, name: unit.name }, adjustments: made, cancelled };
      },
      { timeout: 5 * 60_000, maxWait: 30_000 },
    );
  }

  /** The lines that bring a location to zero: by batch for batch-tracked products, otherwise by product. */
  private async zeroLines(tx: Tx, locationId: string): Promise<ZeroLine[]> {
    const balances = await tx.stockBalance.findMany({
      where: { locationId, NOT: { qtyOnHand: 0 } },
      include: { product: { select: { tracksBatch: true, type: true } } },
    });
    const lines: ZeroLine[] = [];
    for (const b of balances) {
      if (b.product.type === 'SERVICE') continue;
      if (!b.product.tracksBatch) {
        lines.push({
          productId: b.productId,
          batchId: null,
          qtyChange: b.qtyOnHand.neg().toFixed(3),
        });
        continue;
      }
      const batches = await tx.batchBalance.findMany({
        where: { locationId, batch: { productId: b.productId }, qty: { gt: 0 } },
        select: { batchId: true, qty: true },
      });
      for (const bb of batches)
        lines.push({
          productId: b.productId,
          batchId: bb.batchId,
          qtyChange: bb.qty.neg().toFixed(3),
        });
    }
    return lines;
  }

  private async cancelTransfers(tx: Tx, ids: string[], why: string, by: string): Promise<number> {
    const open = await tx.transfer.findMany({
      where: {
        status: { in: [...OPEN_TRANSFER] },
        OR: [{ fromLocationId: { in: ids } }, { toLocationId: { in: ids } }],
      },
      include: { lines: true },
    });
    for (const t of open) {
      await this.approvals.cancelForEntity(tx, 'Transfer', t.id);
      await releaseRequisitionQty(
        tx,
        t.kind === 'REQUISITION_RETURN' ? null : t.requisitionId,
        new Map(t.lines.map((l) => [l.productId, l.qtyRequested.toString()] as const)),
      );
      await tx.transfer.update({
        where: { id: t.id },
        data: {
          status: 'CANCELLED',
          notes: [t.notes, `Cancelled: ${why}`].filter(Boolean).join('\n'),
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: 'TRANSFER_CANCELLED',
          entityType: 'Transfer',
          entityId: t.id,
          actorId: by,
          before: { status: t.status },
          after: { status: 'CANCELLED' },
          reason: why,
        },
        tx,
      );
    }
    return open.length;
  }

  private async cancelCounts(tx: Tx, ids: string[], why: string, by: string): Promise<number> {
    const open = await tx.stockCount.findMany({
      where: { locationId: { in: ids }, status: { in: [...OPEN_COUNT] } },
      select: { id: true, status: true, notes: true },
    });
    for (const c of open) {
      await this.approvals.cancelForEntity(tx, 'StockCount', c.id);
      await tx.stockCount.update({
        where: { id: c.id },
        data: {
          status: 'CANCELLED',
          notes: [c.notes, `Cancelled: ${why}`].filter(Boolean).join('\n'),
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: 'STOCK_COUNT_CANCELLED',
          entityType: 'StockCount',
          entityId: c.id,
          actorId: by,
          before: { status: c.status },
          reason: why,
        },
        tx,
      );
    }
    return open.length;
  }

  /** An adjustment has no cancelled state; one not yet approved is closed as rejected, with the reason. */
  private async cancelAdjustments(tx: Tx, ids: string[], why: string, by: string): Promise<number> {
    const open = await tx.stockAdjustment.findMany({
      where: { locationId: { in: ids }, status: { in: [...OPEN_ADJUSTMENT] } },
      select: { id: true, status: true },
    });
    for (const a of open) {
      await this.approvals.cancelForEntity(tx, 'StockAdjustment', a.id);
      await tx.stockAdjustment.update({
        where: { id: a.id },
        data: { status: 'REJECTED', version: { increment: 1 } },
      });
      await this.audit.record(
        {
          action: 'STOCK_ADJUSTMENT_CANCELLED',
          entityType: 'StockAdjustment',
          entityId: a.id,
          actorId: by,
          before: { status: a.status },
          after: { status: 'REJECTED' },
          reason: why,
        },
        tx,
      );
    }
    return open.length;
  }
}
