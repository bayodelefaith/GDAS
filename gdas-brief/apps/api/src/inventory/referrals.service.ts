import { Injectable } from '@nestjs/common';
import { type CreateReferralInput, ErrorCode, Role } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

// TODO(GDAS): how long should another place keep stock for a referred customer? docs/13 C3 suggests 24 hours; it is the
// setting `sales.referralHoldHours`.
const DEFAULT_HOLD_HOURS = 24;

const isOverseer = (u: Pick<AuthUser, 'role'>) =>
  u.role === Role.ADMIN || u.role === Role.OPS_MANAGER;

/**
 * Customer referrals (docs/13 C3): when a product is out here, the attendant records that the customer was sent to another
 * store or farm, and can ask that place to keep the quantity for a while. The hold is a note to the other place and shows in
 * "Where else is it?"; it does not stop the other till selling the stock. A referral report shows the sales lost here and
 * where stock should move. Quantities only.
 */
@Injectable()
export class ReferralsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  private async holdHours(): Promise<number> {
    try {
      return await this.settings.getNumber('sales.referralHoldHours');
    } catch {
      return DEFAULT_HOLD_HOURS;
    }
  }

  private async view(rows: Prisma.CustomerReferralGetPayload<object>[]) {
    const [places, products] = await Promise.all([
      this.prisma.location.findMany({
        where: {
          id: { in: [...new Set(rows.flatMap((r) => [r.fromLocationId, r.toLocationId]))] },
        },
        select: { id: true, name: true },
      }),
      this.prisma.product.findMany({
        where: { id: { in: [...new Set(rows.map((r) => r.productId))] } },
        select: { id: true, name: true, baseUom: true },
      }),
    ]);
    const place = new Map(places.map((p) => [p.id, p.name]));
    const product = new Map(products.map((p) => [p.id, p]));
    const now = new Date();
    return rows.map((r) => ({
      ...r,
      qty: r.qty?.toString() ?? null,
      fromLocationName: place.get(r.fromLocationId) ?? null,
      toLocationName: place.get(r.toLocationId) ?? null,
      productName: product.get(r.productId)?.name ?? null,
      baseUom: product.get(r.productId)?.baseUom ?? null,
      /** Still being kept for the customer. */
      held: r.status === 'OPEN' && r.holdUntil !== null && r.holdUntil > now,
    }));
  }

  async create(input: CreateReferralInput, user: AuthUser) {
    const scope = locationScope(user);
    if (scope && !scope.includes(input.fromLocationId))
      throw new AppError(ErrorCode.FORBIDDEN, 'You can only refer customers from your own store.');
    const [from, to, product] = await Promise.all([
      this.prisma.location.findUnique({ where: { id: input.fromLocationId } }),
      this.prisma.location.findUnique({ where: { id: input.toLocationId } }),
      this.prisma.product.findUnique({ where: { id: input.productId } }),
    ]);
    if (!from?.isActive || !to?.isActive)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose a store or farm that is open.');
    if (!['STORE', 'CENTRAL', 'FARM'].includes(to.type))
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'A customer can be sent to a store or a farm.',
      );
    if (!product?.isActive) throw new AppError(ErrorCode.NOT_FOUND, 'Product not found.');
    const hours = input.hold ? await this.holdHours() : 0;
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.customerReferral.create({
        data: {
          fromLocationId: input.fromLocationId,
          toLocationId: input.toLocationId,
          productId: input.productId,
          qty: input.qty ?? null,
          customerId: input.customerId ?? null,
          customerName: input.customerName ?? null,
          saleId: input.saleId ?? null,
          consultationId: input.consultationId ?? null,
          holdUntil: input.hold ? new Date(Date.now() + hours * 3_600_000) : null,
          note: input.note ?? null,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          action: 'CUSTOMER_REFERRED',
          entityType: 'CustomerReferral',
          entityId: row.id,
          after: {
            from: from.name,
            to: to.name,
            product: product.name,
            qty: input.qty ?? null,
            hold: Boolean(input.hold),
          },
        },
        tx,
      );
      return (await this.view([row]))[0]!;
    });
  }

  async list(
    q: {
      status?: 'OPEN' | 'COLLECTED' | 'CANCELLED' | undefined;
      direction?: 'in' | 'out' | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    const scope = locationScope(user);
    const mine = scope
      ? q.direction === 'in'
        ? { toLocationId: { in: scope } }
        : q.direction === 'out'
          ? { fromLocationId: { in: scope } }
          : { OR: [{ toLocationId: { in: scope } }, { fromLocationId: { in: scope } }] }
      : {};
    const where: Prisma.CustomerReferralWhereInput = {
      ...mine,
      ...(q.status ? { status: q.status } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.customerReferral.count({ where }),
      this.prisma.customerReferral.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { items: await this.view(rows), page: q.page, pageSize: q.pageSize, total };
  }

  /** The place the customer was sent to marks it collected, or either place cancels it. */
  async close(id: string, outcome: 'COLLECTED' | 'CANCELLED', user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "customer_referrals" WHERE "id" = ${id} FOR UPDATE`;
      const r = await tx.customerReferral.findUnique({ where: { id } });
      const scope = locationScope(user);
      if (!r || (scope && !scope.includes(r.toLocationId) && !scope.includes(r.fromLocationId)))
        throw new AppError(ErrorCode.NOT_FOUND, 'Referral not found.');
      if (outcome === 'COLLECTED' && scope && !scope.includes(r.toLocationId) && !isOverseer(user))
        throw new AppError(
          ErrorCode.FORBIDDEN,
          'Only the place the customer was sent to can mark it collected.',
        );
      if (r.status !== 'OPEN')
        throw new AppError(ErrorCode.INVALID_STATE, 'This referral is already closed.');
      const after = await tx.customerReferral.update({
        where: { id },
        data: { status: outcome, closedById: user.id, closedAt: new Date() },
      });
      await this.audit.record(
        {
          action: outcome === 'COLLECTED' ? 'REFERRAL_COLLECTED' : 'REFERRAL_CANCELLED',
          entityType: 'CustomerReferral',
          entityId: id,
          before: { status: 'OPEN' },
          after: { status: outcome },
        },
        tx,
      );
      return (await this.view([after]))[0]!;
    });
  }

  /** Quantity being kept for referred customers, per place and product (for "Where else is it?"). */
  async heldBy(productIds: string[]): Promise<Map<string, Prisma.Decimal>> {
    const rows = await this.prisma.customerReferral.groupBy({
      by: ['toLocationId', 'productId'],
      where: {
        productId: { in: productIds },
        status: 'OPEN',
        holdUntil: { gt: new Date() },
        qty: { not: null },
      },
      _sum: { qty: true },
    });
    return new Map(
      rows.map((r) => [`${r.toLocationId}|${r.productId}`, r._sum.qty ?? new Prisma.Decimal(0)]),
    );
  }
}
