import { AlertStateService } from './alert-state.service';
import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  InsufficientStockError,
  allocateFefo,
  applyInbound,
  applyOutbound,
  businessDate,
  dec,
  round2,
  round3,
  round4,
} from '@gdas/shared';
import { AppError } from '../common/app-error';
import { requestContext } from '../common/request-context';
import { type MovementType, Prisma, type StockMovement } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { ClosedPeriodService } from '../finance/closed-period.service';
import { dateToBd } from '../common/business-date';

type Tx = Prisma.TransactionClient;

/** Movement types that may take stock out of a blocked batch (docs/modules/inventory section 9). */
const BLOCKED_BATCH_OUTBOUND: ReadonlySet<MovementType> = new Set([
  'RETURN_TO_VENDOR',
  'WASTE',
  'EXPIRY_WRITE_OFF',
  'DAMAGE_WRITE_OFF',
  'REVERSAL',
]);
/** Movement types that may take stock out of an expired batch (expired stock can only be written off or returned). */
const EXPIRED_BATCH_OUTBOUND: ReadonlySet<MovementType> = new Set([
  'RETURN_TO_VENDOR',
  'WASTE',
  'EXPIRY_WRITE_OFF',
  'DAMAGE_WRITE_OFF',
  'REVERSAL',
  'ADJUSTMENT_OUT',
]);
/** Inbound types whose cost is not supplied by the caller: they use the current average (docs/05 section 4). */
const AVG_COST_INBOUND: ReadonlySet<MovementType> = new Set(['ADJUSTMENT_IN']);
const RECEIPT_TYPES: MovementType[] = [
  'PURCHASE_RECEIPT',
  'OPENING',
  'SUPPLY_RECEIPT',
  'HARVEST_IN',
];

export interface PostMovementInput {
  type: MovementType;
  productId: string;
  locationId: string;
  batchId?: string | null;
  /** Signed, in base units: positive in, negative out. */
  qty: Prisma.Decimal | string;
  /** Required for inbound movements except ADJUSTMENT_IN. */
  unitCost?: Prisma.Decimal | string | null;
  refType: string;
  refId: string;
  refLineId?: string | null;
  reason?: string | null;
  createdById: string;
  /** Defaults to today in Africa/Lagos. */
  businessDate?: Date;
  /** Overrides inventory.allowNegativeStock, for reversals that must always be possible. */
  allowNegative?: boolean;
  reversalOfId?: string;
}

export interface IssueInput extends Omit<PostMovementInput, 'qty' | 'batchId'> {
  /** Positive quantity to take out, in base units. */
  qty: Prisma.Decimal | string;
  /** When set, take from exactly this batch (write-offs, vendor returns). Otherwise FEFO. */
  batchId?: string | null;
}

const toBusinessDate = (d?: Date): Date =>
  new Date(`${businessDate(d ?? new Date())}T00:00:00.000Z`);

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly alerts: AlertStateService,
    private readonly closed: ClosedPeriodService,
  ) {}

  /** Months already checked in a transaction, so a twenty-line document asks once, not twenty times. */
  private readonly checkedMonths = new WeakMap<Tx, Set<string>>();

  /**
   * Every stock document (adjustments, write-offs, counts, transfers, receipts, issues, sales, returns) writes through
   * here, so this is where a movement dated in a closed month is stopped (docs/13 #13). Background jobs and seeds, which
   * have no signed-in person, are not stopped.
   */
  private async assertMonthOpen(tx: Tx, bDate: Date): Promise<void> {
    const user = requestContext.user();
    if (!user) return;
    const day = dateToBd(bDate);
    const seen = this.checkedMonths.get(tx) ?? new Set<string>();
    if (seen.has(day.slice(0, 7))) return;
    await this.closed.assertOpen(day, user, { what: 'Stock movement' }, tx);
    seen.add(day.slice(0, 7));
    this.checkedMonths.set(tx, seen);
  }

  /** The single entry point that writes the stock ledger. Always call inside a transaction. */
  async post(tx: Tx, input: PostMovementInput): Promise<StockMovement> {
    const qty = round3(input.qty.toString());
    if (qty.isZero())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A stock movement cannot be zero.');
    const inbound = qty.gt(0);

    const product = await tx.product.findUnique({ where: { id: input.productId } });
    if (!product) throw new AppError(ErrorCode.NOT_FOUND, 'Product not found.');
    if (product.type === 'SERVICE')
      throw new AppError(ErrorCode.INVALID_STATE, `${product.name} is a service and has no stock.`);
    if (!product.allowDecimalQty && !qty.isInteger()) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        `${product.name} can only be counted in whole units.`,
      );
    }
    const location = await tx.location.findUnique({
      where: { id: input.locationId },
      select: { id: true },
    });
    if (!location) throw new AppError(ErrorCode.NOT_FOUND, 'Location not found.');

    const allowNegative =
      input.allowNegative ??
      (await this.settings.getBoolean('inventory.allowNegativeStock', undefined, tx));
    const bDate = toBusinessDate(input.businessDate);
    await this.assertMonthOpen(tx, bDate);

    // 1. Lock the balance row (create it first so there is always something to lock).
    await tx.stockBalance.createMany({
      data: [{ productId: input.productId, locationId: input.locationId }],
      skipDuplicates: true,
    });
    const [bal] = await tx.$queryRaw<
      { id: string; qtyOnHand: Prisma.Decimal; avgCost: Prisma.Decimal }[]
    >`
      SELECT "id", "qtyOnHand", "avgCost" FROM "stock_balances"
      WHERE "productId" = ${input.productId} AND "locationId" = ${input.locationId} FOR UPDATE`;

    // 2. Batch rules and lock.
    let batchRow: { id: string; qty: Prisma.Decimal } | undefined;
    if (product.tracksBatch) {
      if (!input.batchId)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `${product.name} is batch tracked: choose a batch.`,
        );
      const batch = await tx.batch.findUnique({ where: { id: input.batchId } });
      if (!batch || batch.productId !== product.id)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'That batch does not belong to this product.',
        );
      if (!inbound) {
        if (batch.isBlocked && !BLOCKED_BATCH_OUTBOUND.has(input.type)) {
          throw new AppError(
            ErrorCode.INVALID_STATE,
            `Batch ${batch.batchNo} is blocked. It can only be returned to the vendor or written off.`,
          );
        }
        if (
          batch.expiryDate &&
          batch.expiryDate < bDate &&
          !EXPIRED_BATCH_OUTBOUND.has(input.type)
        ) {
          throw new AppError(
            ErrorCode.INVALID_STATE,
            `Batch ${batch.batchNo} has expired. It can only be written off or returned to the vendor.`,
          );
        }
      }
      await tx.batchBalance.createMany({
        data: [{ batchId: batch.id, locationId: input.locationId }],
        skipDuplicates: true,
      });
      const [bb] = await tx.$queryRaw<{ id: string; qty: Prisma.Decimal }[]>`
        SELECT "id", "qty" FROM "batch_balances" WHERE "batchId" = ${batch.id} AND "locationId" = ${input.locationId} FOR UPDATE`;
      batchRow = bb;
    } else if (input.batchId) {
      throw new AppError(ErrorCode.VALIDATION_FAILED, `${product.name} does not track batches.`);
    }

    // 3. Price the movement.
    const before = { qtyOnHand: bal!.qtyOnHand.toString(), avgCost: bal!.avgCost.toString() };
    let after: { qtyOnHand: ReturnType<typeof dec>; avgCost: ReturnType<typeof dec> };
    let unitCost: ReturnType<typeof dec>;
    let totalCost: ReturnType<typeof dec>;
    try {
      if (inbound) {
        let cost =
          input.unitCost !== undefined && input.unitCost !== null
            ? round4(input.unitCost.toString())
            : null;
        if (cost === null) {
          if (!AVG_COST_INBOUND.has(input.type))
            throw new AppError(
              ErrorCode.VALIDATION_FAILED,
              'An inbound movement needs a unit cost.',
            );
          cost = dec(before.avgCost).gt(0)
            ? round4(before.avgCost)
            : await this.lastReceiptCost(tx, input.productId);
        }
        after = applyInbound(before, qty, cost);
        unitCost = cost;
        totalCost = round2(qty.times(cost));
      } else {
        const out = applyOutbound(before, qty.abs(), { allowNegative });
        after = out;
        unitCost =
          input.unitCost !== undefined && input.unitCost !== null && input.type === 'REVERSAL'
            ? round4(input.unitCost.toString())
            : out.unitCost;
        totalCost = round2(qty.abs().times(unitCost));
      }
    } catch (e) {
      if (e instanceof InsufficientStockError) {
        throw new AppError(ErrorCode.INSUFFICIENT_STOCK, `Not enough ${product.name} in stock.`, {
          productId: product.id,
          locationId: input.locationId,
          available: before.qtyOnHand,
          required: qty.abs().toString(),
        });
      }
      throw e;
    }
    if (batchRow && !inbound && !allowNegative && batchRow.qty.lt(qty.abs().toString())) {
      throw new AppError(
        ErrorCode.INSUFFICIENT_STOCK,
        `Not enough of that batch of ${product.name}.`,
        {
          productId: product.id,
          batchId: input.batchId,
          available: batchRow.qty.toString(),
          required: qty.abs().toString(),
        },
      );
    }

    // 4. Write the ledger row and update the caches in the same transaction.
    const movement = await tx.stockMovement.create({
      data: {
        businessDate: bDate,
        type: input.type,
        productId: input.productId,
        locationId: input.locationId,
        batchId: input.batchId ?? null,
        qty: qty.toFixed(3),
        unitCost: unitCost.toFixed(4),
        totalCost: totalCost.toFixed(2),
        balanceAfter: after.qtyOnHand.toFixed(3),
        avgCostAfter: after.avgCost.toFixed(4),
        refType: input.refType,
        refId: input.refId,
        refLineId: input.refLineId ?? null,
        reversalOfId: input.reversalOfId ?? null,
        reason: input.reason ?? null,
        createdById: input.createdById,
      },
    });
    await tx.stockBalance.update({
      where: { id: bal!.id },
      data: {
        qtyOnHand: after.qtyOnHand.toFixed(3),
        avgCost: after.avgCost.toFixed(4),
        lastMovementAt: movement.at,
      },
    });
    if (batchRow) {
      await tx.batchBalance.update({
        where: { id: batchRow.id },
        data: { qty: new Prisma.Decimal(batchRow.qty).plus(qty.toFixed(3)).toFixed(3) },
      });
    }
    // Low-stock alert rows follow the stock in the same transaction; nobody is told from here (see AlertStateService).
    await this.alerts.onBalanceChanged(
      tx,
      input.productId,
      input.locationId,
      after.qtyOnHand.toFixed(3),
    );
    return movement;
  }

  /**
   * Takes stock out. Batch-tracked products without an explicit batch are allocated first-expiry-first-out across
   * the location's batches (docs/05 section 5); one movement is written per batch used.
   */
  async issue(tx: Tx, input: IssueInput): Promise<StockMovement[]> {
    const qty = round3(input.qty.toString());
    if (qty.lte(0))
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Quantity must be greater than zero.');
    const product = await tx.product.findUnique({ where: { id: input.productId } });
    if (!product) throw new AppError(ErrorCode.NOT_FOUND, 'Product not found.');

    if (!product.tracksBatch || input.batchId) {
      return [
        await this.post(tx, {
          ...input,
          qty: qty.negated().toFixed(3),
          batchId: input.batchId ?? null,
        }),
      ];
    }

    // Lock the balance row first: it serialises everyone competing for this product at this location.
    await tx.stockBalance.createMany({
      data: [{ productId: input.productId, locationId: input.locationId }],
      skipDuplicates: true,
    });
    await tx.$queryRaw`SELECT "id" FROM "stock_balances" WHERE "productId" = ${input.productId} AND "locationId" = ${input.locationId} FOR UPDATE`;

    const rows = await tx.batchBalance.findMany({
      where: {
        locationId: input.locationId,
        qty: { gt: 0 },
        batch: { productId: input.productId },
      },
      include: { batch: true },
    });
    let allocations;
    try {
      allocations = allocateFefo(
        rows.map((r) => ({
          batchId: r.batchId,
          batchNo: r.batch.batchNo,
          qty: r.qty.toString(),
          expiryDate: r.batch.expiryDate,
          receivedAt: r.batch.receivedAt,
          isBlocked: r.batch.isBlocked,
        })),
        qty,
        toBusinessDate(input.businessDate),
      );
    } catch (e) {
      if (e instanceof InsufficientStockError) {
        // Negative stock cannot be assigned to a batch, so batch-tracked items stay strict whatever the setting says.
        throw new AppError(
          ErrorCode.INSUFFICIENT_STOCK,
          `Not enough usable ${product.name} in stock (blocked and expired batches cannot be used).`,
          {
            productId: product.id,
            locationId: input.locationId,
            required: qty.toString(),
          },
        );
      }
      throw e;
    }
    const out: StockMovement[] = [];
    for (const a of allocations) {
      out.push(
        await this.post(tx, { ...input, batchId: a.batchId, qty: a.qty.negated().toFixed(3) }),
      );
    }
    return out;
  }

  /**
   * Fixes a mistake with an exact opposite movement (CLAUDE.md rule 2). The original is never touched.
   * Reversing stock that has already left (or arrived and been used) fails with INSUFFICIENT_STOCK.
   */
  async reverse(
    tx: Tx,
    movementId: string,
    opts: { reason: string; createdById: string },
  ): Promise<StockMovement> {
    const original = await tx.stockMovement.findUnique({ where: { id: movementId } });
    if (!original) throw new AppError(ErrorCode.NOT_FOUND, 'Movement not found.');
    if (original.type === 'REVERSAL')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'A reversal cannot be reversed. Post a new movement instead.',
      );
    if (
      await tx.stockMovement.findFirst({
        where: { reversalOfId: movementId },
        select: { id: true },
      })
    ) {
      throw new AppError(ErrorCode.INVALID_STATE, 'This movement has already been reversed.');
    }
    const qty = original.qty.negated();
    return this.post(tx, {
      type: 'REVERSAL',
      productId: original.productId,
      locationId: original.locationId,
      batchId: original.batchId,
      qty,
      unitCost: original.unitCost,
      refType: original.refType,
      refId: original.refId,
      refLineId: original.refLineId,
      reason: opts.reason,
      createdById: opts.createdById,
      reversalOfId: original.id,
      allowNegative: false,
    });
  }

  private async lastReceiptCost(tx: Tx, productId: string) {
    const last = await tx.stockMovement.findFirst({
      where: { productId, type: { in: RECEIPT_TYPES } },
      orderBy: { at: 'desc' },
      select: { unitCost: true },
    });
    return round4(last?.unitCost.toString() ?? '0');
  }

  /** Locks several balance rows in a fixed order so two documents touching the same items cannot deadlock. */
  async lockBalances(tx: Tx, keys: { productId: string; locationId: string }[]): Promise<void> {
    const unique = [
      ...new Map(keys.map((k) => [`${k.productId}|${k.locationId}`, k])).values(),
    ].sort((a, b) => (a.productId + a.locationId).localeCompare(b.productId + b.locationId));
    for (const k of unique) {
      await tx.stockBalance.createMany({
        data: [{ productId: k.productId, locationId: k.locationId }],
        skipDuplicates: true,
      });
      await tx.$queryRaw`SELECT "id" FROM "stock_balances" WHERE "productId" = ${k.productId} AND "locationId" = ${k.locationId} FOR UPDATE`;
    }
  }

  /** The caller's current user id for ledger rows, when a request is in flight. */
  currentUserId(): string {
    const id = requestContext.user()?.id;
    if (!id) throw new AppError(ErrorCode.UNAUTHENTICATED, 'Please sign in to continue.');
    return id;
  }
}
