import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  allocateReturnToBatches,
  businessDate,
  dec,
  ErrorCode,
  refundNeedsApproval,
  returnLineAmount,
  Role,
  round3,
  splitRefund,
  toMoneyString,
  ZERO,
  type RefundMethodValue,
} from '@gdas/shared';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { InventoryService } from '../inventory/inventory.service';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReceivablesService } from '../receivables/receivables.service';
import { SequencesService } from '../settings/sequences.service';
import { SettingsService } from '../settings/settings.service';
import { ClosedPeriodService } from '../finance/closed-period.service';

type Tx = Prisma.TransactionClient;

// D42: the Sales Manager steps in at their own stores like an Operations Manager (every path checks the store too).
const MANAGERS: readonly string[] = [Role.ADMIN, Role.OPS_MANAGER, Role.SALES_MANAGER];

const returnInclude = {
  sale: {
    select: {
      id: true,
      number: true,
      locationId: true,
      customerId: true,
      paidNow: true,
      status: true,
    },
  },
  lines: {
    include: {
      saleLine: { select: { productName: true, packName: true, unitPrice: true, qty: true } },
    },
  },
} satisfies Prisma.SaleReturnInclude;
type ReturnFull = Prisma.SaleReturnGetPayload<{ include: typeof returnInclude }>;

@Injectable()
export class ReturnsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly sequences: SequencesService,
    private readonly inventory: InventoryService,
    private readonly approvals: ApprovalsService,
    private readonly receivables: ReceivablesService,
    private readonly closed: ClosedPeriodService,
  ) {}

  onModuleInit(): void {
    this.approvals.register('REFUND', {
      // Approval does not hand over money: the cashier presses Complete, so the cash comes out of THEIR open shift.
      onApproved: async () => undefined,
      onRejected: async (tx, req) => {
        await tx.saleReturn.updateMany({
          where: { id: req.entityId, status: 'PENDING_APPROVAL' },
          data: { status: 'REJECTED', version: { increment: 1 } },
        });
      },
      onCancelled: async (tx, req) => {
        await tx.saleReturn.updateMany({
          where: { id: req.entityId, status: 'PENDING_APPROVAL' },
          data: { status: 'DRAFT', approvalId: null, version: { increment: 1 } },
        });
      },
    });
  }

  // ------------------------------------------------------------------ access and loading

  private assertLocation(user: AuthUser, locationId: string): void {
    const scope = locationScope(user);
    if (scope && !scope.includes(locationId)) {
      throw new AppError(ErrorCode.FORBIDDEN, 'You can only work at your own store.');
    }
  }

  private async lockReturn(tx: Tx, id: string): Promise<ReturnFull> {
    await tx.$queryRaw`SELECT "id" FROM "sale_returns" WHERE "id" = ${id} FOR UPDATE`;
    const r = await tx.saleReturn.findUnique({ where: { id }, include: returnInclude });
    if (!r) throw new AppError(ErrorCode.NOT_FOUND, 'Return not found.');
    return r;
  }

  /** Returns of one sale are worked one at a time, so two returns cannot both take the last unit. */
  private async lockSale(tx: Tx, saleId: string) {
    await tx.$queryRaw`SELECT "id" FROM "sales" WHERE "id" = ${saleId} FOR UPDATE`;
  }

  // ------------------------------------------------------------------ what has already come back

  private async priorReturns(
    tx: Tx,
    saleLineIds: string[],
    excludeReturnId: string | null,
    statuses: ('COMPLETED' | 'PENDING_APPROVAL')[],
  ) {
    const rows = await tx.saleReturnLine.findMany({
      where: {
        saleLineId: { in: saleLineIds },
        return: {
          status: { in: statuses },
          ...(excludeReturnId ? { id: { not: excludeReturnId } } : {}),
        },
      },
      select: { saleLineId: true, qty: true, qtyBase: true, amount: true },
    });
    const byLine = new Map<
      string,
      { qty: Prisma.Decimal; qtyBase: Prisma.Decimal; amount: Prisma.Decimal }
    >();
    for (const r of rows) {
      const cur = byLine.get(r.saleLineId) ?? {
        qty: new Prisma.Decimal(0),
        qtyBase: new Prisma.Decimal(0),
        amount: new Prisma.Decimal(0),
      };
      byLine.set(r.saleLineId, {
        qty: cur.qty.plus(r.qty),
        qtyBase: cur.qtyBase.plus(r.qtyBase),
        amount: cur.amount.plus(r.amount),
      });
    }
    return byLine;
  }

  /** Works out each line's base quantity and refund, given what has already been returned. Throws AppError on any problem. */
  private priceLines(
    saleLines: Map<
      string,
      {
        id: string;
        qty: Prisma.Decimal;
        qtyBase: Prisma.Decimal;
        lineTotal: Prisma.Decimal;
        productName: string;
      }
    >,
    wanted: { saleLineId: string; qty: string }[],
    prior: Map<string, { qty: Prisma.Decimal; qtyBase: Prisma.Decimal; amount: Prisma.Decimal }>,
  ) {
    return wanted.map((w) => {
      const line = saleLines.get(w.saleLineId);
      if (!line)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'A returned line does not belong to this sale.',
        );
      const done = prior.get(line.id) ?? {
        qty: new Prisma.Decimal(0),
        qtyBase: new Prisma.Decimal(0),
        amount: new Prisma.Decimal(0),
      };
      let amount;
      try {
        amount = returnLineAmount({
          lineTotal: line.lineTotal.toString(),
          qtySold: line.qty.toString(),
          qtyAlreadyReturned: done.qty.toString(),
          qtyReturning: w.qty,
          amountAlreadyRefunded: done.amount.toString(),
        });
      } catch (e) {
        if (e instanceof RangeError)
          throw new AppError(ErrorCode.VALIDATION_FAILED, `${line.productName}: ${e.message}.`);
        throw e;
      }
      const remaining = line.qty.minus(done.qty);
      const qtyBase = dec(w.qty).eq(remaining.toString())
        ? dec(line.qtyBase.toString()).minus(done.qtyBase.toString())
        : round3(dec(line.qtyBase.toString()).times(w.qty).div(line.qty.toString()));
      return { saleLineId: line.id, qty: dec(w.qty), qtyBase, amount };
    });
  }

  // ------------------------------------------------------------------ create

  async create(
    user: AuthUser,
    input: {
      saleId: string;
      reason: string;
      refundMethod: RefundMethodValue;
      lines: { saleLineId: string; qty: string; restock: boolean }[];
    },
  ) {
    const id = await this.prisma.$transaction(async (tx) => {
      await this.lockSale(tx, input.saleId);
      const sale = await tx.sale.findUnique({
        where: { id: input.saleId },
        include: { lines: true, payments: true },
      });
      if (!sale) throw new AppError(ErrorCode.NOT_FOUND, 'Sale not found.');
      this.assertLocation(user, sale.locationId);
      if (sale.status !== 'COMPLETED') {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Only a completed sale can have goods returned.',
        );
      }
      const paidMethods = new Set(
        sale.payments.filter((p) => p.method !== 'CREDIT').map((p) => p.method as string),
      );
      if (input.refundMethod === 'CREDIT_NOTE') {
        if (!sale.customerId) {
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'A credit note needs a customer on the sale.',
          );
        }
      } else if (!paidMethods.has(input.refundMethod)) {
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'A refund goes back the way the customer paid, or as a credit note.',
        );
      }
      const seen = new Set<string>();
      for (const l of input.lines) {
        if (seen.has(l.saleLineId))
          throw new AppError(ErrorCode.VALIDATION_FAILED, 'A line is listed twice.');
        seen.add(l.saleLineId);
      }
      const prior = await this.priorReturns(tx, [...seen], null, ['PENDING_APPROVAL', 'COMPLETED']);
      const priced = this.priceLines(new Map(sale.lines.map((l) => [l.id, l])), input.lines, prior);
      const total = priced.reduce((s, p) => s.plus(p.amount), ZERO);
      if (total.lte(0))
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'There is nothing to refund.');

      const ret = await tx.saleReturn.create({
        data: {
          saleId: sale.id,
          locationId: sale.locationId,
          reason: input.reason,
          refundMethod: input.refundMethod,
          refundAmount: toMoneyString(total),
          processedById: user.id,
          lines: {
            create: priced.map((p, i) => ({
              saleLineId: p.saleLineId,
              qty: p.qty.toFixed(3),
              qtyBase: p.qtyBase.toFixed(3),
              restock: input.lines[i]!.restock,
              amount: toMoneyString(p.amount),
            })),
          },
        },
      });
      await this.audit.record(
        {
          action: 'RETURN_CREATED',
          entityType: 'SaleReturn',
          entityId: ret.id,
          after: { ...ret, saleNumber: sale.number },
          reason: input.reason,
        },
        tx,
      );
      return ret.id;
    });
    return this.get(user, id);
  }

  // ------------------------------------------------------------------ submit / complete

  /** Sends a draft return on its way: completes it at once, or asks a manager when the refund is above the threshold. */
  async submit(user: AuthUser, id: string) {
    const threshold = await this.settings.get<string | number>('sales.refundApprovalThreshold');
    await this.prisma.$transaction(
      async (tx) => {
        const first = await this.lockReturn(tx, id);
        await this.lockSale(tx, first.saleId);
        const ret = await this.lockReturn(tx, id);
        this.assertLocation(user, ret.locationId);
        this.assertOwner(user, ret);
        if (ret.status !== 'DRAFT')
          throw new AppError(ErrorCode.INVALID_STATE, 'This return has already been submitted.');
        const isManager = MANAGERS.includes(user.role);
        if (
          refundNeedsApproval({
            refundAmount: ret.refundAmount.toString(),
            threshold: String(threshold),
            isManager,
          })
        ) {
          const req = await this.approvals.request(
            {
              type: 'REFUND',
              entityType: 'SaleReturn',
              entityId: id,
              amount: ret.refundAmount.toString(),
              payload: {
                saleId: ret.saleId,
                saleNumber: ret.sale.number,
                locationId: ret.locationId,
              },
              locationId: ret.locationId,
              summary:
                `Refund of ₦${toMoneyString(ret.refundAmount.toString())} on receipt ${ret.sale.number ?? ''}`.trim(),
            },
            user,
            tx,
          );
          await tx.saleReturn.update({
            where: { id },
            data: { status: 'PENDING_APPROVAL', approvalId: req.id, version: { increment: 1 } },
          });
          await this.audit.record(
            {
              action: 'RETURN_SUBMITTED',
              entityType: 'SaleReturn',
              entityId: id,
              after: { status: 'PENDING_APPROVAL', approvalId: req.id },
            },
            tx,
          );
          return;
        }
        await this.process(tx, user, ret);
      },
      { maxWait: 15_000, timeout: 60_000 },
    );
    return this.get(user, id);
  }

  /** After approval, the cashier presses Complete: the goods go back to stock (or are written off) and the money is paid out. */
  async complete(user: AuthUser, id: string) {
    await this.prisma.$transaction(
      async (tx) => {
        const first = await this.lockReturn(tx, id);
        await this.lockSale(tx, first.saleId);
        const ret = await this.lockReturn(tx, id);
        this.assertLocation(user, ret.locationId);
        this.assertOwner(user, ret);
        if (ret.status !== 'PENDING_APPROVAL') {
          throw new AppError(
            ErrorCode.INVALID_STATE,
            ret.status === 'COMPLETED'
              ? 'This return is already complete.'
              : 'This return is not waiting to be completed.',
          );
        }
        const approval = await tx.approvalRequest.findFirst({
          where: { entityType: 'SaleReturn', entityId: id, type: 'REFUND', status: 'APPROVED' },
          orderBy: { decidedAt: 'desc' },
        });
        if (!approval) {
          throw new AppError(
            ErrorCode.APPROVAL_REQUIRED,
            'A manager has not approved this refund yet.',
            { type: 'REFUND' },
          );
        }
        await this.process(tx, user, ret, approval.amount ?? undefined);
      },
      { maxWait: 15_000, timeout: 60_000 },
    );
    return this.get(user, id);
  }

  private assertOwner(user: AuthUser, ret: { processedById: string }): void {
    if (ret.processedById !== user.id && !MANAGERS.includes(user.role)) {
      throw new AppError(ErrorCode.FORBIDDEN, 'This return belongs to another cashier.');
    }
  }

  /**
   * Does the work of a return, inside the caller's transaction with the sale and return rows locked: re-checks what has
   * come back, posts the stock, pays out the money the customer paid, gives credit for the part that was never paid,
   * and numbers the return.
   */
  private async process(
    tx: Tx,
    user: AuthUser,
    ret: ReturnFull,
    approvedAmount?: Prisma.Decimal,
  ): Promise<void> {
    const sale = await tx.sale.findUniqueOrThrow({
      where: { id: ret.saleId },
      include: {
        lines: { include: { batches: true, product: { select: { type: true, name: true } } } },
      },
    });
    const saleLines = new Map(sale.lines.map((l) => [l.id, l]));

    // Only completed returns count now; a pending one that loses the race for the last unit must fail here.
    const prior = await this.priorReturns(
      tx,
      ret.lines.map((l) => l.saleLineId),
      ret.id,
      ['COMPLETED'],
    );
    const priced = this.priceLines(
      saleLines,
      ret.lines.map((l) => ({ saleLineId: l.saleLineId, qty: l.qty.toString() })),
      prior,
    );
    const total = priced.reduce((s, p) => s.plus(p.amount), ZERO);
    if (approvedAmount !== undefined && total.gt(approvedAmount.toString())) {
      throw new AppError(
        ErrorCode.APPROVAL_REQUIRED,
        'The refund is now more than the manager approved. Ask again.',
        { type: 'REFUND' },
      );
    }

    const completedBefore = await tx.saleReturn.findMany({
      where: { saleId: ret.saleId, status: 'COMPLETED', id: { not: ret.id } },
      select: { refundMoney: true },
    });
    const moneyBefore = completedBefore.reduce((s, r) => s.plus(r.refundMoney.toString()), ZERO);
    const split = splitRefund({
      refundAmount: total,
      method: ret.refundMethod as RefundMethodValue,
      paidNow: sale.paidNow.toString(),
      alreadyRefundedMoney: moneyBefore,
    });

    // Cash goes out of the cashier's own till, so it needs their open shift (managers may refund without one).
    let shiftId: string | null = null;
    if (ret.refundMethod === 'CASH' && split.money.gt(0)) {
      const shift = await tx.shift.findFirst({
        where: { userId: user.id, locationId: ret.locationId, status: 'OPEN' },
      });
      if (!shift && !MANAGERS.includes(user.role)) {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Open a shift at this store before paying out cash.',
          { needsShift: true },
        );
      }
      shiftId = shift?.id ?? null;
    }

    const today = businessDate();
    await this.closed.assertOpen(today, user, { what: 'Return' }, tx);
    const number = await this.sequences.next(tx, 'saleReturn');
    const reasonText = `Return ${number}`;

    for (const [i, p] of priced.entries()) {
      const line = saleLines.get(p.saleLineId)!;
      if (line.product.type === 'SERVICE') continue; // no stock behind a service
      const restock = ret.lines[i]!.restock;
      // Which batches this line was sold from, less what earlier returns already put back.
      const back = await tx.stockMovement.findMany({
        where: { refType: 'SaleReturn', refLineId: line.id, type: 'SALE_RETURN' },
        select: { batchId: true, qty: true },
      });
      const backBy = new Map<string, string>();
      for (const b of back)
        if (b.batchId)
          backBy.set(
            b.batchId,
            dec(backBy.get(b.batchId) ?? 0)
              .plus(b.qty.toString())
              .toString(),
          );
      let parts;
      try {
        parts = allocateReturnToBatches(
          line.batches.map((b) => ({ batchId: b.batchId, qtyBase: b.qtyBase.toString() })),
          backBy,
          p.qtyBase,
        );
      } catch (e) {
        if (e instanceof RangeError)
          throw new AppError(ErrorCode.VALIDATION_FAILED, `${line.productName}: ${e.message}.`);
        throw e;
      }
      for (const part of parts) {
        await this.inventory.post(tx, {
          type: 'SALE_RETURN',
          productId: line.productId,
          locationId: ret.locationId,
          batchId: part.batchId,
          qty: part.qtyBase.toFixed(3),
          unitCost: line.unitCost.toString(), // the cost it left at (docs/05 §4)
          refType: 'SaleReturn',
          refId: ret.id,
          refLineId: line.id,
          reason: reasonText,
          createdById: user.id,
          businessDate: bdToDate(today),
        });
        if (!restock) {
          // Opened or unsellable goods: they come back on the books and are written off in the same breath, at cost.
          await this.inventory.issue(tx, {
            type: 'DAMAGE_WRITE_OFF',
            productId: line.productId,
            locationId: ret.locationId,
            batchId: part.batchId,
            qty: part.qtyBase.toFixed(3),
            refType: 'SaleReturn',
            refId: ret.id,
            refLineId: line.id,
            reason: `${reasonText}: returned and not restocked`,
            createdById: user.id,
            businessDate: bdToDate(today),
          });
        }
      }
    }

    if (split.creditNote.gt(0)) {
      if (!sale.customerId) {
        throw new AppError(ErrorCode.INVALID_STATE, 'This credit needs a customer on the sale.');
      }
      await this.receivables.applyCreditNote(tx, {
        customerId: sale.customerId,
        amount: split.creditNote.toFixed(2),
        returnNumber: number,
        saleId: sale.id,
        locationId: ret.locationId,
        userId: user.id,
      });
    }

    // Amounts may differ from the draft if another return completed first; the stored lines follow the final figures.
    for (const [i, p] of priced.entries()) {
      await tx.saleReturnLine.update({
        where: { id: ret.lines[i]!.id },
        data: { qtyBase: p.qtyBase.toFixed(3), amount: toMoneyString(p.amount) },
      });
    }
    const done = await tx.saleReturn.update({
      where: { id: ret.id },
      data: {
        status: 'COMPLETED',
        number,
        shiftId,
        refundAmount: toMoneyString(total),
        refundMoney: toMoneyString(split.money),
        creditNoteAmount: toMoneyString(split.creditNote),
        completedAt: new Date(),
        businessDate: bdToDate(today),
        processedById: ret.processedById,
        version: { increment: 1 },
      },
    });
    await this.audit.record(
      {
        action: 'RETURN_COMPLETED',
        entityType: 'SaleReturn',
        entityId: ret.id,
        before: { status: ret.status },
        after: {
          number,
          saleNumber: sale.number,
          refundAmount: done.refundAmount,
          refundMethod: done.refundMethod,
          refundMoney: done.refundMoney,
          creditNoteAmount: done.creditNoteAmount,
          lines: ret.lines.map((l, i) => ({
            saleLineId: l.saleLineId,
            qty: l.qty,
            restock: l.restock,
            amount: priced[i]!.amount.toFixed(2),
          })),
        },
        reason: ret.reason,
      },
      tx,
    );
  }

  // ------------------------------------------------------------------ approve / reject wrappers

  /** `POST /sale-returns/:id/approve|reject`: decides the open REFUND request for the return. */
  async decide(user: AuthUser, id: string, decision: 'APPROVED' | 'REJECTED', note: string) {
    const ret = await this.prisma.saleReturn.findUnique({ where: { id } });
    if (!ret) throw new AppError(ErrorCode.NOT_FOUND, 'Return not found.');
    const req = await this.prisma.approvalRequest.findFirst({
      where: { entityType: 'SaleReturn', entityId: id, type: 'REFUND', status: 'PENDING' },
    });
    if (!req)
      throw new AppError(ErrorCode.INVALID_STATE, 'This return is not waiting for approval.');
    await this.approvals.decide(user, req.id, decision, { note });
    return this.get(user, id);
  }

  // ------------------------------------------------------------------ reading

  async get(user: AuthUser, id: string) {
    const ret = await this.prisma.saleReturn.findUnique({ where: { id }, include: returnInclude });
    if (!ret) throw new AppError(ErrorCode.NOT_FOUND, 'Return not found.');
    this.assertLocation(user, ret.locationId);
    return ret;
  }

  async list(
    user: AuthUser,
    q: { saleId?: string; locationId?: string; status?: string; page: number; pageSize: number },
  ) {
    const scope = locationScope(user);
    if (q.locationId) this.assertLocation(user, q.locationId);
    const where: Prisma.SaleReturnWhereInput = {
      ...(q.saleId ? { saleId: q.saleId } : {}),
      ...(q.locationId ? { locationId: q.locationId } : scope ? { locationId: { in: scope } } : {}),
      ...(q.status ? { status: q.status as never } : {}),
    };
    const [total, items] = await Promise.all([
      this.prisma.saleReturn.count({ where }),
      this.prisma.saleReturn.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { sale: { select: { number: true } } },
      }),
    ]);
    return { items, page: q.page, pageSize: q.pageSize, total };
  }
}
