import { Injectable } from '@nestjs/common';
import { ErrorCode, Role } from '@gdas/shared';
import { AuditService, type Db } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { AbilityService } from '../authz/ability.service';
import { AppError } from '../common/app-error';
import { type AuthUser, requestContext } from '../common/request-context';
import { type ApprovalRequest, Prisma } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { ApprovalExpiryService } from './approval-expiry.service';
import {
  type ApprovalTypeName,
  canDecide,
  requiredApprover,
  SALES_MANAGER_TYPES,
  type Thresholds,
  visibleTo,
  withinPlaces,
} from './approval-rules';

/** A domain module (transfers, adjustments, ...) reacts to the decision inside the same transaction. */
export interface ApprovalHandler {
  onApproved?(
    tx: Prisma.TransactionClient,
    request: ApprovalRequest,
    decidedById: string,
  ): Promise<void>;
  onRejected?(
    tx: Prisma.TransactionClient,
    request: ApprovalRequest,
    decidedById: string,
  ): Promise<void>;
  onCancelled?(tx: Prisma.TransactionClient, request: ApprovalRequest): Promise<void>;
}

export interface RequestApprovalInput {
  type: ApprovalTypeName;
  entityType: string;
  entityId: string;
  amount?: string | null;
  payload?: Record<string, unknown>;
  /**
   * One line naming the request. The person who asked reads it, and it is repeated in their notification, so it must not
   * mention money they may not see (docs/03 §4): put that in `amount`, which is shown only to roles allowed it.
   */
  summary: string;
  /**
   * D42: the place the request concerns (a sale's or count's store, an order's delivery place, a transfer's source) and,
   * for a transfer, its destination. A Sales Manager sees and decides only requests whose places are all theirs.
   */
  locationId?: string | null;
  toLocationId?: string | null;
}

/** A request as a person receives it: without the amount when their role may not see it. */
type VisibleRequest = Omit<ApprovalRequest, 'amount'> & Partial<Pick<ApprovalRequest, 'amount'>>;

export interface DecideInput {
  note?: string;
  /** On-the-spot approval: an approver types their PIN on the requester's device (docs/03 §3). */
  approver?: { identifier: string; pin: string };
}

@Injectable()
export class ApprovalsService {
  private readonly handlers = new Map<string, ApprovalHandler>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly abilities: AbilityService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly expiry: ApprovalExpiryService,
  ) {}

  register(type: ApprovalTypeName, handler: ApprovalHandler): void {
    this.handlers.set(type, handler);
  }

  private async thresholds(db: Db = this.prisma): Promise<Thresholds> {
    return {
      po: String(await this.settings.get('purchasing.poApprovalThreshold', undefined, db)),
      expense: String(await this.settings.get('finance.expenseApprovalThreshold', undefined, db)),
    };
  }

  /** Creates a PENDING request and tells the people who can decide it. Call with the caller's transaction. */
  async request(
    input: RequestApprovalInput,
    requestedBy: Pick<AuthUser, 'id' | 'name'>,
    tx: Prisma.TransactionClient,
  ): Promise<ApprovalRequest> {
    const existing = await tx.approvalRequest.findFirst({
      where: {
        type: input.type,
        entityType: input.entityType,
        entityId: input.entityId,
        status: 'PENDING',
      },
    });
    if (existing) return existing; // one open request per entity and type

    const thresholds = await this.thresholds(tx);
    const row = await tx.approvalRequest.create({
      data: {
        type: input.type,
        entityType: input.entityType,
        entityId: input.entityId,
        requestedById: requestedBy.id,
        amount: input.amount ?? null,
        payload: { ...(input.payload ?? {}), summary: input.summary } as Prisma.InputJsonValue,
        locationId: input.locationId ?? null,
        toLocationId: input.toLocationId ?? null,
      },
    });
    await this.audit.record(
      {
        action: 'APPROVAL_REQUESTED',
        entityType: 'ApprovalRequest',
        entityId: row.id,
        after: {
          type: row.type,
          entity: `${row.entityType}:${row.entityId}`,
          amount: input.amount ?? null,
        },
      },
      tx,
    );

    // The Admin may decide every kind of request, their own included, so one they raise is approved there and then rather
    // than waiting in their own inbox. It still goes through the same handler, so the work moves on exactly as if it had
    // been approved from the inbox, and the audit log shows the Admin as the one who approved it.
    const requester = await tx.user.findUnique({
      where: { id: requestedBy.id },
      select: { role: true },
    });
    if (requester?.role === Role.ADMIN) return this.approveOwn(tx, row, requestedBy.id);

    const needs = requiredApprover(input.type, input.amount ?? null, thresholds);
    const managers = await tx.user.findMany({
      where: {
        status: 'ACTIVE',
        id: { not: requestedBy.id },
        role: needs === 'ADMIN' ? 'ADMIN' : { in: ['ADMIN', 'OPS_MANAGER'] },
      },
      select: { id: true },
    });
    // D42: Sales Managers whose stores the request is about, for the kinds they decide.
    const places = { locationId: row.locationId, toLocationId: row.toLocationId };
    const sales =
      needs === 'ADMIN' || !SALES_MANAGER_TYPES.has(input.type) || !places.locationId
        ? []
        : (
            await tx.user.findMany({
              where: { status: 'ACTIVE', role: 'SALES_MANAGER', id: { not: requestedBy.id } },
              select: { id: true, locations: { select: { locationId: true } } },
            })
          ).filter((u) =>
            withinPlaces(
              places,
              u.locations.map((l) => l.locationId),
            ),
          );
    const approvers = [...managers, ...sales];
    for (const a of approvers) {
      await this.notifications.inApp(
        {
          userId: a.id,
          type: 'approval.requested',
          title: 'Approval needed',
          body: `${requestedBy.name} asked for approval: ${input.summary}`,
          link: `/approvals?id=${row.id}`,
          entityType: 'ApprovalRequest',
          entityId: row.id,
          severity: 'INFO',
        },
        tx,
      );
    }
    return row;
  }

  /** A request the Admin raised: approved at once by that Admin, in the caller's transaction. */
  private async approveOwn(
    tx: Prisma.TransactionClient,
    row: ApprovalRequest,
    adminId: string,
  ): Promise<ApprovalRequest> {
    const decided = await tx.approvalRequest.update({
      where: { id: row.id },
      data: {
        status: 'APPROVED',
        decidedById: adminId,
        decidedAt: new Date(),
        decisionNote: 'Raised by an Admin and approved at once.',
        version: { increment: 1 },
      },
    });
    await this.audit.record(
      {
        action: 'APPROVAL_APPROVED',
        entityType: 'ApprovalRequest',
        entityId: row.id,
        actorId: adminId,
        before: { status: 'PENDING' },
        after: {
          status: 'APPROVED',
          entity: `${row.entityType}:${row.entityId}`,
          raisedByAdmin: true,
        },
      },
      tx,
    );
    await this.handlers.get(row.type)?.onApproved?.(tx, decided, adminId);
    return decided;
  }

  /** Inbox. Approvers see what they could decide; everyone sees their own requests. */
  async list(
    user: AuthUser,
    q: { status?: string; type?: string; mine?: boolean; page: number; pageSize: number },
  ) {
    const ability = await this.abilities.forUser(user);
    const canApprove = ability.can('approve', 'Approval');
    const scope: Prisma.ApprovalRequestWhereInput = {
      ...(q.status ? { status: q.status as ApprovalRequest['status'] } : {}),
      ...(!canApprove || q.mine
        ? { requestedById: user.id }
        : user.role === Role.SALES_MANAGER
          ? { OR: [this.salesManagerScope(user), { requestedById: user.id }] }
          : {}),
    };
    const where: Prisma.ApprovalRequestWhereInput = {
      ...scope,
      ...(q.type ? { type: q.type as ApprovalRequest['type'] } : {}),
    };
    const [total, rows, groups] = await Promise.all([
      this.prisma.approvalRequest.count({ where }),
      this.prisma.approvalRequest.findMany({
        where,
        // What is waiting is worked oldest first; decided requests read newest first.
        orderBy: { createdAt: q.status === 'PENDING' ? 'asc' : 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.approvalRequest.groupBy({ by: ['type'], where: scope, _count: { _all: true } }),
    ]);
    const names = await this.prisma.user.findMany({
      where: {
        id: {
          in: rows.flatMap((r) => [r.requestedById, r.decidedById].filter((x): x is string => !!x)),
        },
      },
      select: { id: true, name: true },
    });
    const nameOf = new Map(names.map((n) => [n.id, n.name]));
    const thresholds = await this.thresholds();
    return {
      items: rows.map((r) => ({
        ...visibleTo(r, user.role),
        requestedByName: nameOf.get(r.requestedById) ?? null,
        decidedByName: r.decidedById ? (nameOf.get(r.decidedById) ?? null) : null,
        requiredApprover: requiredApprover(
          r.type as ApprovalTypeName,
          r.amount ? r.amount.toString() : null,
          thresholds,
        ),
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
      /** How many requests of each kind match the status filter, for the kind tabs. */
      byType: Object.fromEntries(groups.map((g) => [g.type, g._count._all])),
      /** The amounts above which only an Admin decides. Approvers only. */
      ...(canApprove ? { thresholds } : {}),
    };
  }

  /**
   * D42: the requests a Sales Manager sees in the inbox: the kinds they decide, about their own stores only. Requests from
   * before D42 have no place and stay with the Admin and Operations Manager.
   */
  private salesManagerScope(user: AuthUser): Prisma.ApprovalRequestWhereInput {
    return {
      type: { in: [...SALES_MANAGER_TYPES] as ApprovalRequest['type'][] },
      locationId: { in: user.locationIds },
      OR: [{ toLocationId: null }, { toLocationId: { in: user.locationIds } }],
    };
  }

  async get(user: AuthUser, id: string) {
    const r = await this.prisma.approvalRequest.findUnique({ where: { id } });
    if (!r) throw new AppError(ErrorCode.NOT_FOUND, 'Approval request not found.');
    const ability = await this.abilities.forUser(user);
    const seesAll = ability.can('approve', 'Approval') && user.role !== Role.SALES_MANAGER;
    const seesAsSales =
      user.role === Role.SALES_MANAGER &&
      SALES_MANAGER_TYPES.has(r.type as ApprovalTypeName) &&
      withinPlaces(r, user.locationIds);
    if (r.requestedById !== user.id && !seesAll && !seesAsSales)
      throw new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to see this request.');
    return visibleTo(r, user.role);
  }

  /** Resolves who is deciding: the signed-in user, or an approver identified by PIN on the requester's device. */
  private async resolveApprover(
    session: AuthUser,
    input: DecideInput,
  ): Promise<{ id: string; role: Role; name: string; locationIds: string[] }> {
    if (!input.approver)
      return {
        id: session.id,
        role: session.role,
        name: session.name,
        locationIds: session.locationIds,
      };
    const target = await this.prisma.user.findFirst({
      where: {
        status: 'ACTIVE',
        OR: [
          { email: input.approver.identifier.trim().toLowerCase() },
          { phone: input.approver.identifier.trim() },
        ],
      },
      include: {
        locations: { where: { location: { isActive: true } }, select: { locationId: true } },
      },
    });
    const bad = new AppError(ErrorCode.UNAUTHENTICATED, 'Wrong approver or PIN.');
    if (!target) throw bad;
    if (!(await this.auth.verifyUserPin(target.id, input.approver.pin))) throw bad;
    return {
      id: target.id,
      role: target.role as Role,
      name: target.name,
      locationIds: target.locations.map((l) => l.locationId),
    };
  }

  async decide(
    user: AuthUser,
    id: string,
    decision: 'APPROVED' | 'REJECTED',
    input: DecideInput,
  ): Promise<VisibleRequest> {
    const approver = await this.resolveApprover(user, input);
    const delegations = await this.abilities.activeDelegations(approver.id);
    const thresholds = await this.thresholds();

    return this.prisma.$transaction(async (tx) => {
      const req = await tx.approvalRequest.findUnique({ where: { id } });
      if (!req) throw new AppError(ErrorCode.NOT_FOUND, 'Approval request not found.');
      if (req.status !== 'PENDING')
        throw new AppError(
          ErrorCode.INVALID_STATE,
          `This request is already ${req.status.toLowerCase()}.`,
        );

      const verdict = canDecide({
        type: req.type as ApprovalTypeName,
        amount: req.amount ? req.amount.toString() : null,
        requestedById: req.requestedById,
        approver,
        places: { locationId: req.locationId, toLocationId: req.toLocationId },
        delegation: delegations[0]
          ? { fromUserId: delegations[0].fromUserId, poLimit: delegations[0].poLimit }
          : null,
        thresholds,
      });
      if (!verdict.allowed) throw new AppError(ErrorCode.FORBIDDEN, verdict.reason);
      if (decision === 'REJECTED' && !input.note?.trim())
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Give a reason when rejecting.');

      // Claim the request atomically so two approvers pressing the button at once cannot both win.
      const claimed = await tx.approvalRequest.updateMany({
        where: { id, status: 'PENDING', version: req.version },
        data: {
          status: decision,
          decidedById: approver.id,
          decidedAt: new Date(),
          decisionNote: input.note?.trim() || null,
          onBehalfOfId: verdict.onBehalfOfId ?? null,
          version: { increment: 1 },
        },
      });
      if (claimed.count === 0)
        throw new AppError(ErrorCode.INVALID_STATE, 'Someone else just decided this request.');
      const decided = await tx.approvalRequest.findUniqueOrThrow({ where: { id } });

      const ctx = requestContext.get();
      if (ctx?.user && verdict.onBehalfOfId) ctx.user.onBehalfOfId = verdict.onBehalfOfId;
      await this.audit.record(
        {
          action: decision === 'APPROVED' ? 'APPROVAL_APPROVED' : 'APPROVAL_REJECTED',
          entityType: 'ApprovalRequest',
          entityId: id,
          actorId: approver.id,
          before: { status: 'PENDING' },
          after: {
            status: decision,
            entity: `${req.entityType}:${req.entityId}`,
            viaPin: Boolean(input.approver),
            onBehalfOfId: verdict.onBehalfOfId ?? null,
          },
          reason: input.note ?? null,
        },
        tx,
      );

      const handler = this.handlers.get(req.type);
      if (decision === 'APPROVED') await handler?.onApproved?.(tx, decided, approver.id);
      else await handler?.onRejected?.(tx, decided, approver.id);

      await this.notifications.inApp(
        {
          userId: req.requestedById,
          type: 'approval.decided',
          title: `Request ${decision.toLowerCase()}`,
          body: `Your request "${(req.payload as { summary?: string }).summary ?? req.type}" was ${decision.toLowerCase()} by ${approver.name}.${input.note ? ` Note: ${input.note}` : ''}`,
          entityType: 'ApprovalRequest',
          entityId: id,
          severity: decision === 'APPROVED' ? 'INFO' : 'WARNING',
        },
        tx,
      );
      // `user` is whoever is signed in: when an approver used their PIN here, that is still the person who asked.
      return visibleTo(decided, user.role);
    });
  }

  async cancel(user: AuthUser, id: string): Promise<VisibleRequest> {
    return this.prisma.$transaction(async (tx) => {
      const req = await tx.approvalRequest.findUnique({ where: { id } });
      if (!req) throw new AppError(ErrorCode.NOT_FOUND, 'Approval request not found.');
      if (req.requestedById !== user.id)
        throw new AppError(
          ErrorCode.FORBIDDEN,
          'Only the person who asked can cancel this request.',
        );
      const claimed = await tx.approvalRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'CANCELLED', version: { increment: 1 } },
      });
      if (claimed.count === 0)
        throw new AppError(ErrorCode.INVALID_STATE, 'This request is no longer pending.');
      await this.audit.record(
        { action: 'APPROVAL_CANCELLED', entityType: 'ApprovalRequest', entityId: id },
        tx,
      );
      const row = await tx.approvalRequest.findUniqueOrThrow({ where: { id } });
      await this.handlers.get(req.type)?.onCancelled?.(tx, row);
      return visibleTo(row, user.role);
    });
  }

  /** Cancels any open request for an entity (used when the underlying document is cancelled or edited). */
  async cancelForEntity(
    tx: Prisma.TransactionClient,
    entityType: string,
    entityId: string,
  ): Promise<void> {
    await tx.approvalRequest.updateMany({
      where: { entityType, entityId, status: 'PENDING' },
      data: { status: 'CANCELLED', version: { increment: 1 } },
    });
  }

  /** Expires requests that sat pending for `days` days. Called by the daily job. */
  expireOlderThan(days: number): Promise<number> {
    return this.expiry.expireOlderThan(days);
  }

  /** Pending count for the inbox badge. */
  async pendingCount(user: AuthUser): Promise<number> {
    const ability = await this.abilities.forUser(user);
    return this.prisma.approvalRequest.count({
      where: {
        status: 'PENDING',
        ...(ability.can('approve', 'Approval')
          ? { requestedById: { not: user.id } }
          : { requestedById: user.id }),
      },
    });
  }
}
