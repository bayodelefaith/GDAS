import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ErrorCode, Role, businessDate, dec, round3 } from '@gdas/shared';
import { subject } from '@casl/ability';
import { AuditService } from '../audit/audit.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { AbilityService } from '../authz/ability.service';
import { locationScope } from '../authz/abilities';
import { releaseRequisitionQty } from './requisition-sync';
import { AppError } from '../common/app-error';
import type { AuthUser } from '../common/request-context';
import { AUTO_CATEGORY, AutoExpensesService } from '../finance/auto-expenses.service';
import { type ApprovalRequest, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';
import { SettingsService } from '../settings/settings.service';
import { InventoryService } from './inventory.service';
import { type TransferAction, type TransferStatus, nextTransferStatus } from './transfer-state';

type Tx = Prisma.TransactionClient;
const TRANSFER_LOCATION_TYPES = ['STORE', 'FARM', 'SUPPLY_HOLDING', 'CENTRAL'];

interface LineIn {
  productId: string;
  batchId?: string | null;
  qtyRequested: string;
}

@Injectable()
export class TransfersService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    private readonly abilities: AbilityService,
    private readonly inventory: InventoryService,
    private readonly sequences: SequencesService,
    private readonly settings: SettingsService,
    private readonly autoExpenses: AutoExpensesService,
  ) {}

  onModuleInit(): void {
    // D31: a store's request of a farm waits for the Admin; once approved it goes on like any transfer.
    this.approvals.register('FARM_STOCK_REQUEST', {
      onApproved: (tx, req, by) => this.onTransferApproved(tx, req, by),
      onRejected: (tx, req) => this.onTransferRejected(tx, req),
      onCancelled: async () => undefined,
    });
    this.approvals.register('TRANSFER', {
      onApproved: (tx, req, by) =>
        this.purpose(req) === 'TRANSIT_LOSS'
          ? this.postTransitLoss(tx, req, by)
          : this.onTransferApproved(tx, req, by),
      onRejected: (tx, req) =>
        this.purpose(req) === 'TRANSIT_LOSS'
          ? this.onTransitLossRejected(tx, req)
          : this.onTransferRejected(tx, req),
      onCancelled: async () => undefined,
    });
  }

  private purpose = (r: ApprovalRequest): string =>
    (r.payload as { purpose?: string })?.purpose ?? 'TRANSFER_APPROVAL';

  // ------------------------------------------------------------------ access

  private async assertCan(
    user: AuthUser,
    action: 'create' | 'read' | 'update',
    t: { fromLocationId: string; toLocationId: string },
  ) {
    const ability = await this.abilities.forUser(user);
    if (
      !ability.can(
        action,
        subject('Transfer', {
          fromLocationId: t.fromLocationId,
          toLocationId: t.toLocationId,
        }) as never,
      )
    ) {
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'You can only work with transfers into or out of your own location.',
      );
    }
  }

  /** Dispatch happens at the source, receiving at the destination; Admin and Ops may act at either end. */
  private assertAtLocation(user: AuthUser, locationId: string, what: string) {
    const scope = locationScope(user);
    if (scope && !scope.includes(locationId))
      throw new AppError(ErrorCode.FORBIDDEN, `Only someone at the ${what} location can do this.`);
  }

  // ------------------------------------------------------------------ validation

  private async validateLines(tx: Tx, from: string, lines: LineIn[]) {
    const seen = new Set<string>();
    const products = await tx.product.findMany({
      where: { id: { in: lines.map((l) => l.productId) } },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    for (const l of lines) {
      const p = byId.get(l.productId);
      if (!p)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'One of the products does not exist.');
      if (p.type === 'SERVICE')
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `${p.name} is a service and cannot be transferred.`,
        );
      if (!p.isActive) throw new AppError(ErrorCode.VALIDATION_FAILED, `${p.name} is inactive.`);
      if (!p.allowDecimalQty && !round3(l.qtyRequested).isInteger())
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `${p.name} can only be moved in whole units.`,
        );
      const key = `${l.productId}|${l.batchId ?? ''}`;
      if (seen.has(key))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `${p.name} appears twice. Combine the quantities.`,
        );
      seen.add(key);
      if (l.batchId) {
        const b = await tx.batch.findUnique({ where: { id: l.batchId } });
        if (!b || b.productId !== p.id)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'That batch does not belong to the product.',
          );
      }
    }
    void from;
  }

  private async validateLocations(tx: Tx, fromId: string, toId: string) {
    const locs = await tx.location.findMany({ where: { id: { in: [fromId, toId] } } });
    if (locs.length !== 2)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose a valid source and destination.');
    for (const l of locs) {
      if (!l.isActive) throw new AppError(ErrorCode.VALIDATION_FAILED, `${l.name} is inactive.`);
      if (!TRANSFER_LOCATION_TYPES.includes(l.type))
        throw new AppError(ErrorCode.VALIDATION_FAILED, `${l.name} cannot take part in transfers.`);
    }
  }

  // ------------------------------------------------------------------ create / edit

  async create(
    user: AuthUser,
    input: { fromLocationId: string; toLocationId: string; notes?: string; lines: LineIn[] },
  ) {
    await this.assertCan(user, 'create', input);
    const id = await this.prisma.$transaction(async (tx) => {
      await this.validateLocations(tx, input.fromLocationId, input.toLocationId);
      await this.validateLines(tx, input.fromLocationId, input.lines);
      const number = await this.sequences.next(tx, 'transfer');
      const t = await tx.transfer.create({
        data: {
          number,
          fromLocationId: input.fromLocationId,
          toLocationId: input.toLocationId,
          notes: input.notes ?? null,
          requestedById: user.id,
          lines: {
            create: input.lines.map((l) => ({
              productId: l.productId,
              batchId: l.batchId ?? null,
              qtyRequested: l.qtyRequested,
            })),
          },
        },
      });
      await this.audit.record(
        {
          action: 'TRANSFER_CREATED',
          entityType: 'Transfer',
          entityId: t.id,
          after: { number, from: input.fromLocationId, to: input.toLocationId, lines: input.lines },
        },
        tx,
      );
      return t.id;
    });
    return this.get(user, id);
  }

  async update(
    user: AuthUser,
    id: string,
    input: { version: number; notes?: string | null; lines?: LineIn[] },
  ) {
    await this.prisma.$transaction(async (tx) => {
      const t = await this.load(tx, id);
      await this.assertCan(user, 'update', t);
      if (
        t.requestedById !== user.id &&
        user.role !== Role.ADMIN &&
        user.role !== Role.OPS_MANAGER &&
        user.role !== Role.SALES_MANAGER // D42; assertCan has already checked their stores
      )
        throw new AppError(
          ErrorCode.FORBIDDEN,
          'Only the person who created this transfer can edit it.',
        );
      this.step(t.status, 'EDIT');
      if (input.lines) {
        await this.validateLines(tx, t.fromLocationId, input.lines);
        await tx.transferLine.deleteMany({ where: { transferId: id } });
        await tx.transferLine.createMany({
          data: input.lines.map((l) => ({
            transferId: id,
            productId: l.productId,
            batchId: l.batchId ?? null,
            qtyRequested: l.qtyRequested,
          })),
        });
      }
      const res = await tx.transfer.updateMany({
        where: { id, version: input.version },
        data: {
          notes: input.notes === undefined ? undefined : input.notes,
          version: { increment: 1 },
        },
      });
      if (res.count === 0)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this transfer. Reload and try again.',
        );
      await this.audit.record(
        {
          action: 'TRANSFER_UPDATED',
          entityType: 'Transfer',
          entityId: id,
          before: { notes: t.notes },
          after: { notes: input.notes, lines: input.lines },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  // ------------------------------------------------------------------ workflow

  private step(from: string, action: TransferAction): TransferStatus {
    const next = nextTransferStatus(from as TransferStatus, action);
    if (!next)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        `A transfer that is ${from.toLowerCase().replace(/_/g, ' ')} cannot be ${action.toLowerCase()}ed.`,
      );
    return next;
  }

  /** Loads a transfer and locks its row for the rest of the transaction, so two actions on it can never interleave. */
  private async load(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "transfers" WHERE "id" = ${id} FOR UPDATE`;
    const t = await tx.transfer.findUnique({ where: { id }, include: { lines: true } });
    if (!t) throw new AppError(ErrorCode.NOT_FOUND, 'Transfer not found.');
    return t;
  }

  /** Submit: Admin/Ops transfers (and everything, when the setting is off) are approved at once; others wait for approval. */
  async submit(user: AuthUser, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const t = await this.load(tx, id);
      await this.assertCan(user, 'update', t);
      this.step(t.status, 'SUBMIT');
      if (t.lines.length === 0)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Add at least one item first.');
      const [from, to] = await Promise.all([
        tx.location.findUniqueOrThrow({ where: { id: t.fromLocationId } }),
        tx.location.findUniqueOrThrow({ where: { id: t.toLocationId } }),
      ]);
      // D31: stock asked of a farm by anyone who does not work there (a store, or the Operations Manager) is the
      // Admin's to approve, whatever the setting. A farm sending its own stock out is not a request.
      const scope = locationScope(user);
      const farmRequest =
        t.kind === 'STANDARD' &&
        from.type === 'FARM' &&
        to.type !== 'FARM' &&
        user.role !== Role.ADMIN &&
        (!scope || !scope.includes(t.fromLocationId));
      const needsApproval =
        farmRequest ||
        ((await this.settings.getBoolean('inventory.transferRequiresApproval', undefined, tx)) &&
          user.role !== Role.ADMIN &&
          user.role !== Role.OPS_MANAGER &&
          // D42: a Sales Manager moving stock between their own stores is the approver already.
          !(
            user.role === Role.SALES_MANAGER &&
            !!scope &&
            scope.includes(t.fromLocationId) &&
            scope.includes(t.toLocationId)
          ));
      if (!needsApproval) {
        await tx.transfer.update({
          where: { id },
          data: {
            status: 'APPROVED',
            approvedById: user.id,
            approvedAt: new Date(),
            version: { increment: 1 },
          },
        });
        await this.audit.record(
          {
            action: 'TRANSFER_AUTO_APPROVED',
            entityType: 'Transfer',
            entityId: id,
            before: { status: t.status },
            after: { status: 'APPROVED' },
          },
          tx,
        );
        return;
      }
      await tx.transfer.update({
        where: { id },
        data: { status: 'PENDING_APPROVAL', version: { increment: 1 } },
      });
      await this.approvals.request(
        {
          type: farmRequest ? 'FARM_STOCK_REQUEST' : 'TRANSFER',
          entityType: 'Transfer',
          entityId: id,
          summary: farmRequest
            ? `${to.name} asks ${from.name} for ${t.lines.length} ${t.lines.length === 1 ? 'item' : 'items'} (transfer ${t.number})`
            : `Transfer ${t.number}: ${t.lines.length} ${t.lines.length === 1 ? 'item' : 'items'} from ${from.name} to ${to.name}`,
          payload: { purpose: 'TRANSFER_APPROVAL' },
          locationId: t.fromLocationId,
          toLocationId: t.toLocationId,
        },
        user,
        tx,
      );
      await this.audit.record(
        {
          action: 'TRANSFER_SUBMITTED',
          entityType: 'Transfer',
          entityId: id,
          before: { status: t.status },
          after: { status: 'PENDING_APPROVAL' },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  private async onTransferApproved(tx: Tx, req: ApprovalRequest, by: string) {
    const t = await tx.transfer.findUnique({ where: { id: req.entityId } });
    if (!t || t.status !== 'PENDING_APPROVAL') return;
    await tx.transfer.update({
      where: { id: t.id },
      data: {
        status: 'APPROVED',
        approvedById: by,
        approvedAt: new Date(),
        version: { increment: 1 },
      },
    });
    await this.audit.record(
      {
        action: 'TRANSFER_APPROVED',
        entityType: 'Transfer',
        entityId: t.id,
        before: { status: t.status },
        after: { status: 'APPROVED' },
        actorId: by,
      },
      tx,
    );
  }

  private async onTransferRejected(tx: Tx, req: ApprovalRequest) {
    const t = await tx.transfer.findUnique({ where: { id: req.entityId } });
    if (!t || t.status !== 'PENDING_APPROVAL') return;
    await tx.transfer.update({
      where: { id: t.id },
      data: { status: 'DRAFT', version: { increment: 1 } },
    });
    await this.audit.record(
      {
        action: 'TRANSFER_REJECTED',
        entityType: 'Transfer',
        entityId: t.id,
        before: { status: t.status },
        after: { status: 'DRAFT' },
        reason: req.decisionNote,
      },
      tx,
    );
  }

  /** Approve/reject from the transfer screen: decides the pending approval request, with all the usual rules. */
  async decide(user: AuthUser, id: string, decision: 'APPROVED' | 'REJECTED', note?: string) {
    const req = await this.prisma.approvalRequest.findFirst({
      where: {
        type: { in: ['TRANSFER', 'FARM_STOCK_REQUEST'] },
        entityType: 'Transfer',
        entityId: id,
        status: 'PENDING',
      },
    });
    if (!req)
      throw new AppError(ErrorCode.INVALID_STATE, 'This transfer is not waiting for approval.');
    await this.approvals.decide(user, req.id, decision, { note });
    return this.get(user, id);
  }

  async dispatch(
    user: AuthUser,
    id: string,
    input: { lines?: { lineId: string; qtySent: string }[] },
  ) {
    await this.prisma.$transaction(async (tx) => {
      const t = await this.load(tx, id);
      this.assertAtLocation(user, t.fromLocationId, 'source');
      this.step(t.status, 'DISPATCH');

      const sent = new Map((input.lines ?? []).map((l) => [l.lineId, round3(l.qtySent)]));
      for (const lineId of sent.keys())
        if (!t.lines.some((l) => l.id === lineId))
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'One of the lines is not on this transfer.',
          );

      await this.inventory.lockBalances(
        tx,
        t.lines.map((l) => ({ productId: l.productId, locationId: t.fromLocationId })),
      );
      let anySent = false;
      const shortfall = new Map<string, string>();
      for (const line of t.lines) {
        const qtySent = sent.get(line.id) ?? dec(line.qtyRequested.toString());
        if (qtySent.lt(0) || qtySent.gt(line.qtyRequested.toString()))
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'You cannot send more than was requested.',
          );
        const short = dec(line.qtyRequested.toString()).minus(qtySent);
        if (short.gt(0))
          shortfall.set(
            line.productId,
            dec(shortfall.get(line.productId) ?? 0)
              .plus(short)
              .toFixed(3),
          );
        if (qtySent.isZero()) {
          await tx.transferLine.update({ where: { id: line.id }, data: { qtySent: '0' } });
          continue;
        }
        anySent = true;
        const moves = await this.inventory.issue(tx, {
          type: 'TRANSFER_OUT',
          productId: line.productId,
          locationId: t.fromLocationId,
          batchId: line.batchId,
          qty: qtySent.toFixed(3),
          refType: 'Transfer',
          refId: t.id,
          refLineId: line.id,
          createdById: user.id,
        });
        // FEFO may split one requested line over several batches: keep one line per batch so receiving is exact.
        const [first, ...rest] = moves;
        await tx.transferLine.update({
          where: { id: line.id },
          data: {
            batchId: first!.batchId,
            qtySent: first!.qty.abs().toFixed(3),
            unitCost: first!.unitCost.toFixed(4),
          },
        });
        for (const m of rest) {
          await tx.transferLine.create({
            data: {
              transferId: t.id,
              productId: line.productId,
              batchId: m.batchId,
              qtyRequested: '0',
              qtySent: m.qty.abs().toFixed(3),
              unitCost: m.unitCost.toFixed(4),
            },
          });
        }
      }
      if (!anySent)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Nothing to send: every line is zero.');
      // A return sends goods back; it never gives quantity back to the requisition it came from.
      await releaseRequisitionQty(
        tx,
        t.kind === 'REQUISITION_RETURN' ? null : t.requisitionId,
        shortfall,
      );
      await tx.transfer.update({
        where: { id },
        data: {
          status: 'DISPATCHED',
          dispatchedById: user.id,
          dispatchedAt: new Date(),
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: 'TRANSFER_DISPATCHED',
          entityType: 'Transfer',
          entityId: id,
          before: { status: t.status },
          after: { status: 'DISPATCHED' },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  async receive(
    user: AuthUser,
    id: string,
    input: {
      receiveAll?: boolean;
      lines?: { lineId: string; qtyReceived: string; discrepancyNote?: string }[];
    },
  ) {
    await this.prisma.$transaction(async (tx) => {
      const t = await this.load(tx, id);
      this.assertAtLocation(user, t.toLocationId, 'destination');
      this.step(t.status, 'RECEIVE');

      const given = new Map((input.lines ?? []).map((l) => [l.lineId, l]));
      for (const lineId of given.keys())
        if (!t.lines.some((l) => l.id === lineId))
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'One of the lines is not on this transfer.',
          );
      const sentLines = t.lines.filter((l) => l.qtySent && !l.qtySent.isZero());
      if (!input.receiveAll && sentLines.some((l) => !given.has(l.id)))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'Confirm the quantity received for every line.',
        );

      await this.inventory.lockBalances(
        tx,
        sentLines.map((l) => ({ productId: l.productId, locationId: t.toLocationId })),
      );
      let discrepancy = false;
      for (const line of sentLines) {
        const sent = line.qtySent!;
        const g = given.get(line.id);
        const received = input.receiveAll && !g ? dec(sent.toString()) : round3(g!.qtyReceived);
        if (received.lt(0))
          throw new AppError(ErrorCode.VALIDATION_FAILED, 'Quantities cannot be negative.');
        // More than was sent cannot be booked in: recount, or ask Ops/Admin to correct the transfer (docs/modules/inventory section 3).
        if (received.gt(sent.toString()))
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'You cannot receive more than was sent. Recount, or ask an Admin to correct the transfer.',
            { lineId: line.id, sent: sent.toString(), received: received.toString() },
          );
        const short = dec(sent.toString()).minus(received);
        if (short.gt(0) && !g?.discrepancyNote?.trim())
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'Explain the shortfall in the note for that line.',
            { lineId: line.id },
          );
        if (short.gt(0)) discrepancy = true;
        if (received.gt(0)) {
          await this.inventory.post(tx, {
            // Produce from a farm enters the system here, at the cost it was grown for; there was no farm stock to take it out of.
            type:
              t.kind === 'HARVEST_TO_STORE'
                ? 'HARVEST_IN'
                : t.kind === 'SUPPLY_TO_STORE'
                  ? 'SUPPLY_RECEIPT'
                  : 'TRANSFER_IN',
            productId: line.productId,
            locationId: t.toLocationId,
            batchId: line.batchId,
            qty: received.toFixed(3),
            unitCost: line.unitCost?.toString() ?? '0', // at the cost it left the source (docs/05 section 4)
            refType: 'Transfer',
            refId: t.id,
            refLineId: line.id,
            createdById: user.id,
          });
        }
        await tx.transferLine.update({
          where: { id: line.id },
          data: { qtyReceived: received.toFixed(3), discrepancyNote: g?.discrepancyNote ?? null },
        });
      }
      await tx.transfer.update({
        where: { id },
        data: {
          status: discrepancy ? 'RECEIVED_WITH_DISCREPANCY' : 'RECEIVED',
          receivedById: user.id,
          receivedAt: new Date(),
          version: { increment: 1 },
        },
      });
      // Produce that never arrived was never in stock, so there is no loss to book for a harvest or supply transfer.
      if (discrepancy && t.kind !== 'HARVEST_TO_STORE' && t.kind !== 'SUPPLY_TO_STORE') {
        // The missing stock is booked as a loss only after Ops/Admin review.
        await this.approvals.request(
          {
            type: 'TRANSFER',
            entityType: 'Transfer',
            entityId: id,
            summary: `Transit loss on transfer ${t.number}`,
            payload: { purpose: 'TRANSIT_LOSS' },
            locationId: t.fromLocationId,
            toLocationId: t.toLocationId,
          },
          user,
          tx,
        );
      }
      await this.audit.record(
        {
          action: 'TRANSFER_RECEIVED',
          entityType: 'Transfer',
          entityId: id,
          before: { status: t.status },
          after: { status: discrepancy ? 'RECEIVED_WITH_DISCREPANCY' : 'RECEIVED' },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  /** On approval, the shortfall is brought in at cost and written off in one step, so the loss is visible with its value. */
  private async postTransitLoss(tx: Tx, req: ApprovalRequest, by: string) {
    const t = await tx.transfer.findUnique({
      where: { id: req.entityId },
      include: { lines: true },
    });
    if (!t) return;
    const short = t.lines.filter((l) => l.qtySent && l.qtyReceived && l.qtySent.gt(l.qtyReceived));
    await this.inventory.lockBalances(
      tx,
      short.map((l) => ({ productId: l.productId, locationId: t.toLocationId })),
    );
    let lost = dec(0);
    for (const l of short) {
      const diff = l.qtySent!.minus(l.qtyReceived!).toFixed(3);
      const common = {
        productId: l.productId,
        locationId: t.toLocationId,
        batchId: l.batchId,
        refType: 'Transfer',
        refId: t.id,
        refLineId: l.id,
        createdById: by,
        reason: 'Transit loss',
      };
      await this.inventory.post(tx, {
        ...common,
        type: 'TRANSFER_IN',
        qty: diff,
        unitCost: l.unitCost?.toString() ?? '0',
      });
      const waste = await this.inventory.post(tx, { ...common, type: 'WASTE', qty: `-${diff}` });
      lost = lost.plus(waste.totalCost.toString());
    }
    // The loss lands in the receiving place's unit, which took the stock on (docs/13 #3).
    const place = await tx.location.findUniqueOrThrow({
      where: { id: t.toLocationId },
      select: { unitId: true, name: true },
    });
    await this.autoExpenses.record(tx, {
      unitId: place.unitId,
      locationId: t.toLocationId,
      date: businessDate(),
      category: AUTO_CATEGORY.TRANSIT,
      description: `Transfer ${t.number}: lost on the way to ${place.name}`,
      amount: lost,
      source: 'AUTO_STOCK',
      refType: 'Transfer',
      refId: t.id,
      actorId: by,
    });
    await this.audit.record(
      {
        action: 'TRANSFER_TRANSIT_LOSS_BOOKED',
        entityType: 'Transfer',
        entityId: t.id,
        actorId: by,
        after: { lines: short.length },
      },
      tx,
    );
  }

  private async onTransitLossRejected(tx: Tx, req: ApprovalRequest) {
    await this.audit.record(
      {
        action: 'TRANSFER_TRANSIT_LOSS_REJECTED',
        entityType: 'Transfer',
        entityId: req.entityId,
        reason: req.decisionNote,
      },
      tx,
    );
  }

  async cancel(user: AuthUser, id: string, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      const t = await this.load(tx, id);
      await this.assertCan(user, 'update', t);
      this.step(t.status, 'CANCEL');
      await this.approvals.cancelForEntity(tx, 'Transfer', id);
      await releaseRequisitionQty(
        tx,
        t.kind === 'REQUISITION_RETURN' ? null : t.requisitionId,
        new Map(t.lines.map((l) => [l.productId, l.qtyRequested.toString()] as const)),
      );
      await tx.transfer.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          notes: [t.notes, `Cancelled: ${reason}`].filter(Boolean).join('\n'),
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: 'TRANSFER_CANCELLED',
          entityType: 'Transfer',
          entityId: id,
          before: { status: t.status },
          after: { status: 'CANCELLED' },
          reason,
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  // ------------------------------------------------------------------ reads

  private whereForUser(user: AuthUser): Prisma.TransferWhereInput {
    const scope = locationScope(user);
    return scope
      ? { OR: [{ fromLocationId: { in: scope } }, { toLocationId: { in: scope } }] }
      : {};
  }

  async list(
    user: AuthUser,
    q: {
      page: number;
      pageSize: number;
      status?: string;
      locationId?: string;
      direction?: 'in' | 'out';
      incoming?: 'true' | 'false';
      q?: string;
      from?: Date;
      to?: Date;
    },
  ) {
    const and: Prisma.TransferWhereInput[] = [this.whereForUser(user)];
    if (q.status) and.push({ status: q.status as never });
    if (q.incoming === 'true') {
      // Waiting on my place: going out from where I work, to somewhere I do not, and not yet sent.
      const scope = locationScope(user);
      and.push({ status: { in: ['PENDING_APPROVAL', 'APPROVED'] } });
      if (scope) and.push({ fromLocationId: { in: scope }, toLocationId: { notIn: scope } });
    }
    if (q.q) and.push({ number: { contains: q.q, mode: 'insensitive' } });
    if (q.from || q.to)
      and.push({
        createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) },
      });
    if (q.locationId)
      and.push(
        q.direction === 'in'
          ? { toLocationId: q.locationId }
          : q.direction === 'out'
            ? { fromLocationId: q.locationId }
            : { OR: [{ fromLocationId: q.locationId }, { toLocationId: q.locationId }] },
      );
    const where = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.transfer.count({ where }),
      this.prisma.transfer.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { _count: { select: { lines: true } } },
      }),
    ]);
    const names = await this.locationNames(rows.flatMap((r) => [r.fromLocationId, r.toLocationId]));
    return {
      items: rows.map(({ _count, ...r }) => ({
        ...r,
        lineCount: _count.lines,
        fromLocationName: names.get(r.fromLocationId),
        toLocationName: names.get(r.toLocationId),
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  private async locationNames(ids: string[]) {
    const rows = await this.prisma.location.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  async get(user: AuthUser, id: string) {
    const t = await this.prisma.transfer.findFirst({
      where: { id, ...this.whereForUser(user) },
      include: { lines: { orderBy: { createdAt: 'asc' } } },
    });
    if (!t) throw new AppError(ErrorCode.NOT_FOUND, 'Transfer not found.');
    const [names, products, batches, users, approval, balances] = await Promise.all([
      this.locationNames([t.fromLocationId, t.toLocationId]),
      this.prisma.product.findMany({
        where: { id: { in: t.lines.map((l) => l.productId) } },
        select: { id: true, sku: true, name: true, baseUom: true },
      }),
      this.prisma.batch.findMany({
        where: { id: { in: t.lines.map((l) => l.batchId).filter((b): b is string => !!b) } },
        select: { id: true, batchNo: true, expiryDate: true },
      }),
      this.prisma.user.findMany({
        where: {
          id: {
            in: [t.requestedById, t.approvedById, t.dispatchedById, t.receivedById].filter(
              (x): x is string => !!x,
            ),
          },
        },
        select: { id: true, name: true },
      }),
      this.prisma.approvalRequest.findFirst({
        where: { entityType: 'Transfer', entityId: t.id },
        orderBy: { createdAt: 'desc' },
      }),
      // What each item stands at in both places now, so the screen can show what the transfer does to stock.
      this.prisma.stockBalance.findMany({
        where: {
          productId: { in: t.lines.map((l) => l.productId) },
          locationId: { in: [t.fromLocationId, t.toLocationId] },
        },
        select: { productId: true, locationId: true, qtyOnHand: true },
      }),
    ]);
    const onHand = (productId: string, locationId: string) =>
      (
        balances.find((x) => x.productId === productId && x.locationId === locationId)?.qtyOnHand ??
        new Prisma.Decimal(0)
      ).toString();
    const p = new Map(products.map((x) => [x.id, x]));
    const b = new Map(batches.map((x) => [x.id, x]));
    const u = new Map(users.map((x) => [x.id, x.name]));
    return {
      ...t,
      fromLocationName: names.get(t.fromLocationId),
      toLocationName: names.get(t.toLocationId),
      requestedByName: u.get(t.requestedById) ?? null,
      approvedByName: t.approvedById ? (u.get(t.approvedById) ?? null) : null,
      dispatchedByName: t.dispatchedById ? (u.get(t.dispatchedById) ?? null) : null,
      receivedByName: t.receivedById ? (u.get(t.receivedById) ?? null) : null,
      pendingApprovalId: approval?.status === 'PENDING' ? approval.id : null,
      lines: t.lines.map((l) => ({
        ...l,
        product: p.get(l.productId) ?? null,
        batchNo: l.batchId ? (b.get(l.batchId)?.batchNo ?? null) : null,
        expiryDate: l.batchId ? (b.get(l.batchId)?.expiryDate ?? null) : null,
        onHandAtSource: onHand(l.productId, t.fromLocationId),
        onHandAtDestination: onHand(l.productId, t.toLocationId),
      })),
    };
  }
}
