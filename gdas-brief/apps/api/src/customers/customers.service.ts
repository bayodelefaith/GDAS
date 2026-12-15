import { Injectable } from '@nestjs/common';
import {
  type CreateCustomerInput,
  creditAvailable,
  ErrorCode,
  normalizePhone,
  Role,
  startOfBusinessDay,
  toMoneyString,
  type UpdateCustomerInput,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { type AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReceivablesService } from '../receivables/receivables.service';

type CustomerRow = Prisma.CustomerGetPayload<object>;

const MANAGER_ROLES: readonly string[] = [Role.ADMIN, Role.OPS_MANAGER];

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly receivables: ReceivablesService,
  ) {}

  /**
   * Shapes a customer for the caller (docs/03 §4). Attendants see status and available credit, never the limit.
   * The supply officer sees buyers' name and contact details only. Everything else is cut here on the server, and the
   * field filter then removes whatever else the role's money classes forbid.
   */
  private view(c: CustomerRow, outstanding: string, user: AuthUser) {
    const available =
      c.creditStatus === 'APPROVED' ? creditAvailable(c.creditLimit.toString(), outstanding) : null;
    if (user.role === Role.SUPPLY_OFFICER) {
      return {
        id: c.id,
        name: c.name,
        phone: c.phone,
        email: c.email,
        address: c.address,
        type: c.type,
        isSupplyBuyer: c.isSupplyBuyer,
      };
    }
    const { creditLimit, ...rest } = c;
    const base = {
      ...rest,
      outstanding,
      availableCredit: available ? toMoneyString(available) : null,
    };
    return MANAGER_ROLES.includes(user.role) ? { ...base, creditLimit } : base;
  }

  async list(
    q: {
      q?: string;
      creditStatus?: string;
      type?: string;
      isSupplyBuyer?: string;
      includeInactive?: string;
      createdFrom?: string;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    const term = q.q?.trim();
    const where: Prisma.CustomerWhereInput = {
      ...(q.includeInactive === 'true' ? {} : { isActive: true }),
      ...(q.creditStatus ? { creditStatus: q.creditStatus as never } : {}),
      ...(q.createdFrom ? { createdAt: { gte: startOfBusinessDay(q.createdFrom) } } : {}),
      ...(q.type ? { type: q.type as never } : {}),
      // The supply officer only deals with buyers.
      ...(user.role === Role.SUPPLY_OFFICER
        ? { isSupplyBuyer: true }
        : q.isSupplyBuyer
          ? { isSupplyBuyer: q.isSupplyBuyer === 'true' }
          : {}),
      ...(term
        ? {
            OR: [
              { name: { contains: term, mode: 'insensitive' } },
              { phone: { contains: term.replace(/[\s\-()]/g, '') } },
              { email: { contains: term, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.customer.count({ where }),
      this.prisma.customer.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    const owed = await this.receivables.outstandingMap(rows.map((r) => r.id));
    // When each customer last bought something: the "Last visit" column.
    const visits = await this.prisma.sale.groupBy({
      by: ['customerId'],
      where: { status: 'COMPLETED', customerId: { in: rows.map((r) => r.id) } },
      _max: { completedAt: true },
    });
    const lastVisit = new Map(visits.map((v) => [v.customerId, v._max.completedAt]));
    return {
      items: rows.map((r) => {
        const v = this.view(r, owed.get(r.id) ?? '0.00', user);
        return user.role === Role.SUPPLY_OFFICER
          ? v
          : { ...v, lastVisitAt: lastVisit.get(r.id)?.toISOString() ?? null };
      }),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  /**
   * Quick search for the POS customer chip: name or phone, active customers only, small result set. With `phone` it
   * finds the customer holding exactly that number, which is how the "create customer" form offers a duplicate.
   */
  async lookup(input: { q?: string; phone?: string }, user: AuthUser) {
    let match: Prisma.CustomerWhereInput;
    if (input.phone) {
      const e164 = normalizePhone(input.phone);
      if (!e164) throw new AppError(ErrorCode.VALIDATION_FAILED, 'Enter a valid phone number.');
      match = { phone: e164 };
    } else {
      const q = input.q ?? '';
      match = {
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { phone: { contains: q.replace(/[\s\-()]/g, '') } },
        ],
      };
    }
    const rows = await this.prisma.customer.findMany({
      where: {
        isActive: true,
        ...(user.role === Role.SUPPLY_OFFICER ? { isSupplyBuyer: true } : {}),
        ...match,
      },
      orderBy: { name: 'asc' },
      take: 10,
    });
    const owed = await this.receivables.outstandingMap(rows.map((r) => r.id));
    return { items: rows.map((r) => this.view(r, owed.get(r.id) ?? '0.00', user)) };
  }

  async get(id: string, user: AuthUser) {
    const c = await this.prisma.customer.findUnique({ where: { id } });
    if (!c || (user.role === Role.SUPPLY_OFFICER && !c.isSupplyBuyer)) {
      throw new AppError(ErrorCode.NOT_FOUND, 'Customer not found.');
    }
    const outstanding = toMoneyString(await this.receivables.outstanding(id));
    return this.view(c, outstanding, user);
  }

  async create(input: CreateCustomerInput, user: AuthUser) {
    const existing = await this.prisma.customer.findUnique({ where: { phone: input.phone } });
    if (existing) throw this.duplicate(existing);
    const consented = input.consentSms || input.consentEmail;
    if (input.consentEmail && !input.email) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Enter an email address to record email consent.',
      );
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.customer
        .create({
          data: {
            ...input,
            consentCapturedAt: consented ? new Date() : null,
            consentCapturedById: consented ? user.id : null,
            createdById: user.id,
          },
        })
        .catch((e: unknown) => {
          if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
            throw new AppError(
              ErrorCode.DUPLICATE,
              'A customer with that phone number already exists.',
            );
          }
          throw e;
        });
      await this.audit.record(
        {
          action: 'CUSTOMER_CREATED',
          entityType: 'Customer',
          entityId: created.id,
          after: created,
        },
        tx,
      );
      return created;
    });
    return this.view(row, '0.00', user);
  }

  async update(id: string, input: UpdateCustomerInput, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "customers" WHERE "id" = ${id} FOR UPDATE`;
      const before = await tx.customer.findUnique({ where: { id } });
      if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Customer not found.');
      if (input.phone && input.phone !== before.phone) {
        const clash = await tx.customer.findUnique({ where: { phone: input.phone } });
        if (clash) throw this.duplicate(clash);
      }
      if (input.isActive === false) {
        const owing = await this.receivables.outstanding(id, tx);
        if (owing.gt(0)) {
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'This customer still owes money, so the record cannot be deactivated.',
          );
        }
      }
      const after = await tx.customer.update({
        where: { id },
        data: { ...input, version: { increment: 1 } },
      });
      await this.audit.record(
        { action: 'CUSTOMER_UPDATED', entityType: 'Customer', entityId: id, before, after },
        tx,
      );
      const outstanding = toMoneyString(await this.receivables.outstanding(id, tx));
      return this.view(after, outstanding, user);
    });
  }

  // ---- consent -----------------------------------------------------------------------------------------------

  /** Consent is recorded with who captured it and when (docs/03 §6). Granting again clears an earlier opt-out. */
  async setConsent(
    id: string,
    input: { consentSms: boolean; consentEmail: boolean },
    user: AuthUser,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.customer.findUnique({ where: { id } });
      if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Customer not found.');
      if (input.consentSms && !before.phone) {
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'This customer has no phone number for SMS.',
        );
      }
      if (input.consentEmail && !before.email) {
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'This customer has no email address.');
      }
      const after = await tx.customer.update({
        where: { id },
        data: {
          consentSms: input.consentSms,
          consentEmail: input.consentEmail,
          consentCapturedAt: new Date(),
          consentCapturedById: user.id,
          ...(input.consentSms ? { optedOutSmsAt: null } : {}),
          ...(input.consentEmail ? { optedOutEmailAt: null } : {}),
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        { action: 'CUSTOMER_CONSENT_CHANGED', entityType: 'Customer', entityId: id, before, after },
        tx,
      );
      return this.view(after, toMoneyString(await this.receivables.outstanding(id, tx)), user);
    });
  }

  /** The customer asked to stop (or to start again): the opt-out always wins over consent when messages are sent. */
  async setOptOut(
    id: string,
    input: { channel: 'SMS' | 'EMAIL'; optedOut: boolean },
    user: AuthUser,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.customer.findUnique({ where: { id } });
      if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Customer not found.');
      const when = input.optedOut ? new Date() : null;
      const after = await tx.customer.update({
        where: { id },
        data: {
          ...(input.channel === 'SMS' ? { optedOutSmsAt: when } : { optedOutEmailAt: when }),
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: input.optedOut ? 'CUSTOMER_OPTED_OUT' : 'CUSTOMER_OPT_OUT_CLEARED',
          entityType: 'Customer',
          entityId: id,
          before,
          after,
          reason: input.channel,
        },
        tx,
      );
      return this.view(after, toMoneyString(await this.receivables.outstanding(id, tx)), user);
    });
  }

  // ---- credit control (ADMIN only; the controller enforces it) --------------------------------------------

  async approveCredit(id: string, input: { creditLimit: string; reason?: string }, user: AuthUser) {
    return this.creditChange(id, user, 'CREDIT_APPROVED', input.reason, (c) => {
      if (c.creditStatus === 'APPROVED') {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Credit is already approved. Change the limit instead.',
        );
      }
      if (c.creditStatus === 'PAUSED') {
        throw new AppError(ErrorCode.INVALID_STATE, 'Credit is paused. Reinstate it instead.');
      }
      return {
        creditStatus: 'APPROVED',
        creditLimit: input.creditLimit,
        creditApprovedById: user.id,
        creditApprovedAt: new Date(),
        pausedAt: null,
        pausedReason: null,
      };
    });
  }

  async changeCreditLimit(
    id: string,
    input: { creditLimit: string; reason: string },
    user: AuthUser,
  ) {
    return this.creditChange(id, user, 'CREDIT_LIMIT_CHANGED', input.reason, (c) => {
      if (c.creditStatus === 'CASH_ONLY') {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Approve credit for this customer before setting a limit.',
        );
      }
      return { creditLimit: input.creditLimit };
    });
  }

  async pauseCredit(id: string, reason: string, user: AuthUser) {
    return this.creditChange(id, user, 'CREDIT_PAUSED', reason, (c) => {
      if (c.creditStatus !== 'APPROVED') {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Only a customer with approved credit can be paused.',
        );
      }
      return { creditStatus: 'PAUSED', pausedAt: new Date(), pausedReason: reason };
    });
  }

  async reinstateCredit(id: string, reason: string | undefined, user: AuthUser) {
    return this.creditChange(id, user, 'CREDIT_REINSTATED', reason, (c) => {
      if (c.creditStatus !== 'PAUSED') {
        throw new AppError(ErrorCode.INVALID_STATE, 'Only paused credit can be reinstated.');
      }
      return { creditStatus: 'APPROVED', pausedAt: null, pausedReason: null };
    });
  }

  private async creditChange(
    id: string,
    user: AuthUser,
    action: string,
    reason: string | undefined,
    change: (c: CustomerRow) => Prisma.CustomerUpdateInput,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "customers" WHERE "id" = ${id} FOR UPDATE`;
      const before = await tx.customer.findUnique({ where: { id } });
      if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Customer not found.');
      const after = await tx.customer.update({
        where: { id },
        data: { ...change(before), version: { increment: 1 } },
      });
      await this.audit.record(
        { action, entityType: 'Customer', entityId: id, before, after, reason: reason ?? null },
        tx,
      );
      return this.view(after, toMoneyString(await this.receivables.outstanding(id, tx)), user);
    });
  }

  /**
   * System pause from the daily overdue job (docs/05 §9). No user: the audit row is written without an actor.
   * Returns false when the customer was not APPROVED (nothing to pause).
   */
  async autoPause(id: string, reason: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "customers" WHERE "id" = ${id} FOR UPDATE`;
      const before = await tx.customer.findUnique({ where: { id } });
      if (!before || before.creditStatus !== 'APPROVED') return false;
      const after = await tx.customer.update({
        where: { id },
        data: {
          creditStatus: 'PAUSED',
          pausedAt: new Date(),
          pausedReason: reason,
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: 'CREDIT_AUTO_PAUSED',
          entityType: 'Customer',
          entityId: id,
          before,
          after,
          reason,
          actorId: null,
        },
        tx,
      );
      return true;
    });
  }

  // ---- merge duplicates (ADMIN only) --------------------------------------------------------------------------

  /**
   * Moves everything from `sourceId` onto `targetId` and retires the source (docs/modules/sales-pos §7). The survivor
   * keeps its own credit settings. The source's phone is freed (it is unique) and recorded in the audit row.
   * Tables that arrive with later slices (sales, prescriptions, follow-ups) must be added here when they exist.
   */
  async merge(targetId: string, sourceId: string, reason: string, user: AuthUser) {
    if (targetId === sourceId) {
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose two different customers to merge.');
    }
    return this.prisma.$transaction(async (tx) => {
      // Lock both rows in a fixed order so two merges cannot deadlock.
      const [first, second] = [targetId, sourceId].sort();
      await tx.$queryRaw`SELECT "id" FROM "customers" WHERE "id" IN (${first}, ${second}) ORDER BY "id" FOR UPDATE`;
      const [target, source] = await Promise.all([
        tx.customer.findUnique({ where: { id: targetId } }),
        tx.customer.findUnique({ where: { id: sourceId } }),
      ]);
      if (!target || !source) throw new AppError(ErrorCode.NOT_FOUND, 'Customer not found.');
      if (source.mergedIntoId) {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'That customer has already been merged into another record.',
        );
      }
      const moved = {
        invoices: (
          await tx.invoice.updateMany({
            where: { customerId: sourceId },
            data: { customerId: targetId },
          })
        ).count,
        payments: (
          await tx.customerPayment.updateMany({
            where: { customerId: sourceId },
            data: { customerId: targetId },
          })
        ).count,
        creditExceptions: (
          await tx.creditException.updateMany({
            where: { customerId: sourceId },
            data: { customerId: targetId },
          })
        ).count,
      };
      // The survivor fills gaps from the retired record, and a consent or opt-out is never lost.
      const after = await tx.customer.update({
        where: { id: targetId },
        data: {
          email: target.email ?? source.email,
          address: target.address ?? source.address,
          farmLocation: target.farmLocation ?? source.farmLocation,
          isSupplyBuyer: target.isSupplyBuyer || source.isSupplyBuyer,
          consentSms: target.consentSms || source.consentSms,
          consentEmail: target.consentEmail || source.consentEmail,
          optedOutSmsAt: target.optedOutSmsAt ?? source.optedOutSmsAt,
          optedOutEmailAt: target.optedOutEmailAt ?? source.optedOutEmailAt,
          notes:
            [target.notes, source.notes ? `Merged from ${source.name}: ${source.notes}` : null]
              .filter(Boolean)
              .join('\n') || null,
          version: { increment: 1 },
        },
      });
      await tx.customer.update({
        where: { id: sourceId },
        data: {
          isActive: false,
          mergedIntoId: targetId,
          phone: null,
          creditStatus: 'CASH_ONLY',
          creditLimit: 0,
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: 'CUSTOMERS_MERGED',
          entityType: 'Customer',
          entityId: targetId,
          before: { target, source },
          after: { target: after, moved, retiredPhone: source.phone },
          reason,
        },
        tx,
      );
      return this.view(
        after,
        toMoneyString(await this.receivables.outstanding(targetId, tx)),
        user,
      );
    });
  }

  private duplicate(existing: Pick<CustomerRow, 'id' | 'name'>): AppError {
    return new AppError(
      ErrorCode.DUPLICATE,
      `A customer with that phone number already exists: ${existing.name}.`,
      { existingCustomerId: existing.id, existingCustomerName: existing.name },
    );
  }
}
