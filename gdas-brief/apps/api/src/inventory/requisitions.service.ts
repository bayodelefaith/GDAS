import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  type CreateRequisitionInput,
  ErrorCode,
  type ReturnRequisitionInput,
  Role,
  type UpdateRequisitionInput,
  businessDate,
  dec,
  round3,
} from '@gdas/shared';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';
import { requisitionStatusFromLines } from './requisition-sync';
import { TransfersService } from './transfers.service';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;
const INCLUDE = { lines: { orderBy: { createdAt: 'asc' } } } satisfies Prisma.RequisitionInclude;
type Full = Prisma.RequisitionGetPayload<{ include: typeof INCLUDE }>;

const REQUESTABLE_FROM = ['STORE', 'CENTRAL'];

const isOverseer = (u: Pick<AuthUser, 'role'>) =>
  u.role === Role.ADMIN || u.role === Role.OPS_MANAGER;

/**
 * Farm requisitions (docs/modules/inventory.md §5): a farm manager asks a store for inputs, the Admin or Operations Manager
 * approves what is sent (less than asked if need be), and the source issues it as a transfer the farm then receives. Quantities
 * only; nothing here carries a price or a cost.
 */
@Injectable()
export class RequisitionsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    private readonly sequences: SequencesService,
    private readonly transfers: TransfersService,
  ) {}

  onModuleInit(): void {
    this.approvals.register('REQUISITION', {
      onApproved: async (tx, req, by) => {
        const r = await tx.requisition.findUnique({
          where: { id: req.entityId },
          include: INCLUDE,
        });
        if (!r || r.status !== 'SUBMITTED') return;
        // A line the approver did not change is approved as asked.
        for (const l of r.lines)
          if (l.qtyApproved === null)
            await tx.requisitionLine.update({
              where: { id: l.id },
              data: { qtyApproved: l.qtyRequested },
            });
        await tx.requisition.update({
          where: { id: r.id },
          data: { status: 'APPROVED', approvedById: by, version: { increment: 1 } },
        });
        await this.audit.record(
          {
            action: 'REQUISITION_APPROVED',
            entityType: 'Requisition',
            entityId: r.id,
            actorId: by,
            before: { status: 'SUBMITTED' },
            after: { status: 'APPROVED' },
            reason: req.decisionNote,
          },
          tx,
        );
      },
      onRejected: async (tx, req, by) => {
        const done = await tx.requisition.updateMany({
          where: { id: req.entityId, status: 'SUBMITTED' },
          data: { status: 'REJECTED', version: { increment: 1 } },
        });
        if (done.count === 1)
          await this.audit.record(
            {
              action: 'REQUISITION_REJECTED',
              entityType: 'Requisition',
              entityId: req.entityId,
              actorId: by,
              before: { status: 'SUBMITTED' },
              after: { status: 'REJECTED' },
              reason: req.decisionNote,
            },
            tx,
          );
      },
      onCancelled: async () => undefined,
    });
  }

  // ------------------------------------------------------------------------------------------------ views and access

  private async view(r: Full, db: Db = this.prisma) {
    const { lines, neededBy, ...rest } = r;
    const [products, places, transfers] = await Promise.all([
      db.product.findMany({
        where: { id: { in: lines.map((l) => l.productId) } },
        select: { id: true, name: true, baseUom: true, tracksBatch: true },
      }),
      db.location.findMany({
        where: { id: { in: [r.requestingLocationId, r.sourceLocationId] } },
        select: { id: true, name: true },
      }),
      db.transfer.findMany({
        where: { requisitionId: r.id },
        select: { id: true, number: true, status: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const returned = await this.returnedByProduct(r.id, db);
    return {
      ...rest,
      neededBy: neededBy ? dateToBd(neededBy) : null,
      requestingLocationName: places.find((p) => p.id === r.requestingLocationId)?.name ?? null,
      sourceLocationName: places.find((p) => p.id === r.sourceLocationId)?.name ?? null,
      lines: lines.map((l) => {
        const p = products.find((x) => x.id === l.productId);
        const back = returned.get(l.productId) ?? dec(0);
        return {
          ...l,
          productName: p?.name ?? null,
          baseUom: p?.baseUom ?? null,
          tracksBatch: p?.tracksBatch ?? false,
          // Sent back to the store (docs/13 #2), and what the farm has kept of what was issued.
          qtyReturned: back.toFixed(3),
          qtyNet: dec(l.qtyIssued.toString()).minus(back).toFixed(3),
        };
      }),
      transfers,
    };
  }

  /**
   * What is on its way back or already back at the store, per product, from the requisition's returns that are not
   * cancelled: what arrived if it has, else what was sent, else what was asked.
   */
  private async returnedByProduct(requisitionId: string, db: Db = this.prisma) {
    const lines = await db.transferLine.findMany({
      where: {
        transfer: {
          requisitionId,
          kind: 'REQUISITION_RETURN',
          status: { not: 'CANCELLED' },
        },
      },
      select: { productId: true, qtyRequested: true, qtySent: true, qtyReceived: true },
    });
    const out = new Map<string, ReturnType<typeof dec>>();
    for (const l of lines) {
      const q = l.qtyReceived ?? l.qtySent ?? l.qtyRequested;
      out.set(l.productId, (out.get(l.productId) ?? dec(0)).plus(q.toString()));
    }
    return out;
  }

  /**
   * The farm sends unused requisitioned items back to the store (docs/13 #2), as a transfer of kind REQUISITION_RETURN
   * linked to the requisition, from the farm to the store it came from. It then follows the normal transfer flow:
   * approval when the setting asks for it, dispatch at the farm, receipt at the store. A line cannot send back more than
   * was issued less what is already returning; expired or blocked batches go to a write-off, not back on the shelf.
   */
  async createReturn(id: string, input: ReturnRequisitionInput, user: AuthUser) {
    const transferId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "requisitions" WHERE "id" = ${id} FOR UPDATE`;
      const r = await this.load(id, user, tx);
      this.assertRequester(user, r);
      if (!['PARTIALLY_ISSUED', 'ISSUED'].includes(r.status))
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Only a requisition that has been issued can have items sent back.',
        );
      const back = await this.returnedByProduct(id, tx);
      const today = new Date(`${businessDate()}T00:00:00.000Z`);
      const lines: { productId: string; batchId: string | null; qtyRequested: string }[] = [];
      for (const given of input.lines) {
        const line = r.lines.find((l) => l.id === given.lineId);
        if (!line)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'One of the lines is not on this requisition.',
          );
        const product = await tx.product.findUniqueOrThrow({ where: { id: line.productId } });
        const qty = round3(given.qty);
        const left = dec(line.qtyIssued.toString()).minus(back.get(line.productId) ?? 0);
        if (qty.gt(left))
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `Only ${left.toFixed(3).replace(/\.?0+$/, '')} of ${product.name} can be sent back: that is what was issued, less what is already returning.`,
          );
        if (product.tracksBatch && !given.batchId)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `${product.name} is batch tracked: choose the batch.`,
          );
        if (given.batchId) {
          const b = await tx.batch.findUnique({ where: { id: given.batchId } });
          if (!b || b.productId !== product.id)
            throw new AppError(
              ErrorCode.VALIDATION_FAILED,
              'That batch does not belong to the product.',
            );
          if (b.isBlocked || (b.expiryDate && b.expiryDate < today))
            throw new AppError(
              ErrorCode.VALIDATION_FAILED,
              `Batch ${b.batchNo} of ${product.name} is ${b.isBlocked ? 'blocked' : 'expired'}: write it off at the farm instead of sending it back to the shelf.`,
            );
        }
        back.set(line.productId, (back.get(line.productId) ?? dec(0)).plus(qty));
        lines.push({
          productId: line.productId,
          batchId: given.batchId ?? null,
          qtyRequested: qty.toFixed(3),
        });
      }
      const t = await tx.transfer.create({
        data: {
          number: await this.sequences.next(tx, 'transfer'),
          kind: 'REQUISITION_RETURN',
          requisitionId: id,
          fromLocationId: r.requestingLocationId,
          toLocationId: r.sourceLocationId,
          notes: input.notes ?? `Unused items back from requisition ${r.number}`,
          requestedById: user.id,
          lines: { create: lines },
        },
      });
      await this.audit.record(
        {
          action: 'REQUISITION_RETURN_CREATED',
          entityType: 'Requisition',
          entityId: id,
          after: { transfer: t.number, lines },
        },
        tx,
      );
      return t.id;
    });
    // Then the normal transfer flow: approved at once for the Admin and Ops (or when the setting is off), else it waits.
    return this.transfers.submit(user, transferId);
  }

  /** Whoever works at the requesting farm or at the source can see it; the Admin and Operations Manager see all. */
  private canSee(user: AuthUser, r: { requestingLocationId: string; sourceLocationId: string }) {
    const scope = locationScope(user);
    return !scope || scope.includes(r.requestingLocationId) || scope.includes(r.sourceLocationId);
  }

  private async load(id: string, user: AuthUser, db: Db = this.prisma): Promise<Full> {
    const r = await db.requisition.findUnique({ where: { id }, include: INCLUDE });
    if (!r || !this.canSee(user, r))
      throw new AppError(ErrorCode.NOT_FOUND, 'Requisition not found.');
    return r;
  }

  private assertRequester(
    user: AuthUser,
    r: { requestingLocationId: string; requestedById: string },
  ) {
    if (isOverseer(user)) return;
    const scope = locationScope(user);
    if (!scope?.includes(r.requestingLocationId))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Only the farm that asked, or the Admin or Operations Manager, can do this.',
      );
  }

  async list(
    q: {
      status?: string | undefined;
      requestingLocationId?: string | undefined;
      sourceLocationId?: string | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    const scope = locationScope(user);
    const where: Prisma.RequisitionWhereInput = {
      ...(scope
        ? { OR: [{ requestingLocationId: { in: scope } }, { sourceLocationId: { in: scope } }] }
        : {}),
      ...(q.status ? { status: q.status as Full['status'] } : {}),
      ...(q.requestingLocationId ? { requestingLocationId: q.requestingLocationId } : {}),
      ...(q.sourceLocationId ? { sourceLocationId: q.sourceLocationId } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.requisition.count({ where }),
      this.prisma.requisition.findMany({
        where,
        include: INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    const items = [];
    for (const r of rows) items.push(await this.view(r));
    return { items, page: q.page, pageSize: q.pageSize, total };
  }

  async get(id: string, user: AuthUser) {
    return this.view(await this.load(id, user));
  }

  // ------------------------------------------------------------------------------------------------ checks

  private async checkLines(lines: { productId: string; qtyRequested: string }[], db: Db) {
    const products = await db.product.findMany({
      where: { id: { in: lines.map((l) => l.productId) } },
    });
    for (const l of lines) {
      const p = products.find((x) => x.id === l.productId);
      if (!p?.isActive || p.type === 'SERVICE')
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'Only stock items in use can be requested.',
        );
      if (!p.allowDecimalQty && !round3(l.qtyRequested).isInteger())
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `${p.name} can only be asked for in whole units.`,
        );
    }
  }

  private async checkPlaces(requestingId: string, sourceId: string, db: Db) {
    if (requestingId === sourceId)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A farm cannot request from itself.');
    const [from, to] = await Promise.all([
      db.location.findUnique({ where: { id: sourceId } }),
      db.location.findUnique({ where: { id: requestingId } }),
    ]);
    if (!to?.isActive || to.type !== 'FARM')
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A requisition is for a farm’s store.');
    if (!from?.isActive || !REQUESTABLE_FROM.includes(from.type))
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Choose a store or the central store to ask.',
      );
  }

  // ------------------------------------------------------------------------------------------------ lifecycle

  async create(input: CreateRequisitionInput, user: AuthUser) {
    const scope = locationScope(user);
    let requesting = input.requestingLocationId ?? null;
    if (!requesting && scope) {
      const farms = await this.prisma.location.findMany({
        where: { id: { in: scope }, type: 'FARM' },
        select: { id: true },
      });
      if (farms.length !== 1)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Say which farm is asking.');
      requesting = farms[0]!.id;
    }
    if (!requesting) throw new AppError(ErrorCode.VALIDATION_FAILED, 'Say which farm is asking.');
    if (scope && !scope.includes(requesting))
      throw new AppError(ErrorCode.FORBIDDEN, 'You can only request for your own farm.');
    await this.checkPlaces(requesting, input.sourceLocationId, this.prisma);
    await this.checkLines(input.lines, this.prisma);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.requisition.create({
        data: {
          number: await this.sequences.next(tx, 'requisition'),
          requestingLocationId: requesting!,
          sourceLocationId: input.sourceLocationId,
          purpose: 'FARM',
          neededBy: input.neededBy ? bdToDate(input.neededBy) : null,
          notes: input.notes ?? null,
          requestedById: user.id,
          lines: {
            create: input.lines.map((l) => ({
              productId: l.productId,
              qtyRequested: l.qtyRequested,
              note: l.note ?? null,
            })),
          },
        },
        include: INCLUDE,
      });
      await this.audit.record(
        {
          action: 'REQUISITION_CREATED',
          entityType: 'Requisition',
          entityId: row.id,
          after: {
            number: row.number,
            from: row.sourceLocationId,
            to: row.requestingLocationId,
            lines: input.lines.length,
          },
        },
        tx,
      );
      return this.view(row, tx);
    });
  }

  async update(id: string, input: UpdateRequisitionInput, user: AuthUser) {
    const before = await this.load(id, user);
    this.assertRequester(user, before);
    if (before.status !== 'DRAFT')
      throw new AppError(ErrorCode.INVALID_STATE, 'Only a draft can be changed.');
    if (before.version !== input.version)
      throw new AppError(
        ErrorCode.VERSION_CONFLICT,
        'Someone else changed this. Reload it and try again.',
        {
          currentVersion: before.version,
        },
      );
    if (input.sourceLocationId)
      await this.checkPlaces(before.requestingLocationId, input.sourceLocationId, this.prisma);
    if (input.lines) await this.checkLines(input.lines, this.prisma);
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.requisition.updateMany({
        where: { id, version: before.version, status: 'DRAFT' },
        data: {
          version: { increment: 1 },
          ...(input.sourceLocationId ? { sourceLocationId: input.sourceLocationId } : {}),
          ...(input.neededBy !== undefined
            ? { neededBy: input.neededBy ? bdToDate(input.neededBy) : null }
            : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        },
      });
      if (claimed.count === 0)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this. Reload it and try again.',
        );
      if (input.lines) {
        await tx.requisitionLine.deleteMany({ where: { requisitionId: id } });
        await tx.requisitionLine.createMany({
          data: input.lines.map((l) => ({
            requisitionId: id,
            productId: l.productId,
            qtyRequested: l.qtyRequested,
            note: l.note ?? null,
          })),
        });
      }
      const row = await this.load(id, user, tx);
      await this.audit.record(
        {
          action: 'REQUISITION_UPDATED',
          entityType: 'Requisition',
          entityId: id,
          after: { lines: row.lines.length },
        },
        tx,
      );
      return this.view(row, tx);
    });
  }

  async submit(id: string, user: AuthUser) {
    const before = await this.load(id, user);
    this.assertRequester(user, before);
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.requisition.updateMany({
        where: { id, status: 'DRAFT' },
        data: { status: 'SUBMITTED', version: { increment: 1 } },
      });
      if (claimed.count === 0)
        throw new AppError(ErrorCode.INVALID_STATE, 'Only a draft can be submitted.');
      await this.approvals.request(
        {
          type: 'REQUISITION',
          entityType: 'Requisition',
          entityId: id,
          summary: `Requisition ${before.number}: ${before.lines.length} item${before.lines.length === 1 ? '' : 's'} for the farm`,
        },
        user,
        tx,
      );
      await this.audit.record(
        {
          action: 'REQUISITION_SUBMITTED',
          entityType: 'Requisition',
          entityId: id,
          before: { status: 'DRAFT' },
          after: { status: 'SUBMITTED' },
        },
        tx,
      );
      return this.view(await this.load(id, user, tx), tx);
    });
  }

  private async openRequest(id: string) {
    const req = await this.prisma.approvalRequest.findFirst({
      where: { type: 'REQUISITION', entityType: 'Requisition', entityId: id, status: 'PENDING' },
    });
    if (!req)
      throw new AppError(ErrorCode.INVALID_STATE, 'This requisition is not waiting for approval.');
    return req;
  }

  /** Admin or Operations Manager: approve all that was asked, or less on some lines, through the approvals module. */
  async approve(
    id: string,
    input: {
      lines?: { lineId: string; qtyApproved: string }[] | undefined;
      note?: string | undefined;
    },
    user: AuthUser,
  ) {
    if (!isOverseer(user))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Only the Admin or Operations Manager can approve a requisition.',
      );
    const r = await this.load(id, user);
    if (r.status !== 'SUBMITTED')
      throw new AppError(ErrorCode.INVALID_STATE, 'Only a submitted requisition can be approved.');
    const req = await this.openRequest(id);
    for (const a of input.lines ?? []) {
      const line = r.lines.find((l) => l.id === a.lineId);
      if (!line)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'One of the lines is not on this requisition.',
        );
      if (dec(a.qtyApproved).gt(line.qtyRequested.toString()))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'You cannot approve more than was asked for.',
        );
    }
    const approved = r.lines.map((l) => {
      const a = input.lines?.find((x) => x.lineId === l.id);
      return a ? dec(a.qtyApproved) : dec(l.qtyRequested.toString());
    });
    if (!approved.some((q) => q.gt(0)))
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Approve something, or reject the requisition.',
      );
    if (input.lines?.length)
      await this.prisma.$transaction(async (tx) => {
        for (const a of input.lines!)
          await tx.requisitionLine.update({
            where: { id: a.lineId },
            data: { qtyApproved: a.qtyApproved },
          });
      });
    await this.approvals.decide(user, req.id, 'APPROVED', input.note ? { note: input.note } : {});
    return this.get(id, user);
  }

  async reject(id: string, note: string, user: AuthUser) {
    if (!isOverseer(user))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Only the Admin or Operations Manager can reject a requisition.',
      );
    await this.load(id, user);
    const req = await this.openRequest(id);
    await this.approvals.decide(user, req.id, 'REJECTED', { note });
    return this.get(id, user);
  }

  async cancel(id: string, reason: string, user: AuthUser) {
    const before = await this.load(id, user);
    this.assertRequester(user, before);
    if (!['DRAFT', 'SUBMITTED', 'APPROVED'].includes(before.status))
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'Only a requisition that has not been issued can be cancelled.',
      );
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.requisition.updateMany({
        where: { id, status: before.status },
        data: {
          status: 'CANCELLED',
          notes: [before.notes, `Cancelled: ${reason}`].filter(Boolean).join('\n'),
          version: { increment: 1 },
        },
      });
      if (claimed.count === 0)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'This requisition was just changed. Reload it and try again.',
        );
      await this.approvals.cancelForEntity(tx, 'Requisition', id);
      await this.audit.record(
        {
          action: 'REQUISITION_CANCELLED',
          entityType: 'Requisition',
          entityId: id,
          before: { status: before.status },
          after: { status: 'CANCELLED' },
          reason,
        },
        tx,
      );
      return this.view(await this.load(id, user, tx), tx);
    });
  }

  /** The source sends some or all of what was approved. It becomes a transfer, approved already, for the source to dispatch. */
  async issue(id: string, input: { lines: { lineId: string; qty: string }[] }, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "requisitions" WHERE "id" = ${id} FOR UPDATE`;
      const r = await this.load(id, user, tx);
      const scope = locationScope(user);
      if (scope && !scope.includes(r.sourceLocationId))
        throw new AppError(
          ErrorCode.FORBIDDEN,
          'Only the store that was asked can issue a requisition.',
        );
      if (r.status !== 'APPROVED' && r.status !== 'PARTIALLY_ISSUED')
        throw new AppError(ErrorCode.INVALID_STATE, 'Only an approved requisition can be issued.');
      const out: { productId: string; qty: string }[] = [];
      for (const i of input.lines) {
        const line = r.lines.find((l) => l.id === i.lineId);
        if (!line)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'One of the lines is not on this requisition.',
          );
        const left = dec((line.qtyApproved ?? 0).toString()).minus(line.qtyIssued.toString());
        if (dec(i.qty).gt(left))
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `Only ${left.toFixed(3)} more of that item was approved.`,
          );
        out.push({ productId: line.productId, qty: i.qty });
      }
      if (new Set(out.map((o) => o.productId)).size !== out.length)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'Each item can be issued only once at a time.',
        );
      const t = await tx.transfer.create({
        data: {
          number: await this.sequences.next(tx, 'transfer'),
          fromLocationId: r.sourceLocationId,
          toLocationId: r.requestingLocationId,
          status: 'APPROVED',
          kind: 'REQUISITION',
          requisitionId: r.id,
          requestedById: user.id,
          approvedById: r.approvedById,
          approvedAt: new Date(),
          notes: `Requisition ${r.number}`,
          lines: { create: out.map((o) => ({ productId: o.productId, qtyRequested: o.qty })) },
        },
      });
      for (const i of input.lines)
        await tx.requisitionLine.update({
          where: { id: i.lineId },
          data: { qtyIssued: { increment: i.qty } },
        });
      const fresh = await tx.requisitionLine.findMany({ where: { requisitionId: id } });
      await tx.requisition.update({
        where: { id },
        data: { status: requisitionStatusFromLines(fresh), version: { increment: 1 } },
      });
      await this.audit.record(
        {
          action: 'REQUISITION_ISSUED',
          entityType: 'Requisition',
          entityId: id,
          after: { transferId: t.id, transferNumber: t.number, lines: out },
        },
        tx,
      );
      return this.view(await this.load(id, user, tx), tx);
    });
  }
}
