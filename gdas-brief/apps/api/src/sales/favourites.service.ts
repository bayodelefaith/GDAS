import { Injectable } from '@nestjs/common';
import { ErrorCode, Role } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { CatalogueService } from '../catalogue/catalogue.service';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from '../common/request-context';
import { locationScope } from '../authz/abilities';

/** The quick-pick grid on a store's till. Anyone who sells reads it; the Admin sets it. */
@Injectable()
export class FavouritesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly catalogue: CatalogueService,
  ) {}

  private assertStore(user: AuthUser, locationId: string): void {
    const scope = locationScope(user);
    if (scope && !scope.includes(locationId))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'You can only use the quick-pick items of your own store.',
      );
  }

  async list(user: AuthUser, locationId: string) {
    this.assertStore(user, locationId);
    const rows = await this.prisma.posFavourite.findMany({
      where: { locationId },
      orderBy: { position: 'asc' },
      select: { productId: true },
    });
    return {
      items: await this.catalogue.lookupByIds(
        rows.map((r) => r.productId),
        locationId,
      ),
    };
  }

  /** Replaces the whole grid for a store. */
  async set(user: AuthUser, input: { locationId: string; productIds: string[] }) {
    if (user.role !== Role.ADMIN)
      throw new AppError(ErrorCode.FORBIDDEN, 'Only the Admin sets the quick-pick items.');
    const location = await this.prisma.location.findUnique({ where: { id: input.locationId } });
    if (!location || location.type !== 'STORE')
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose a store.');
    const found = await this.prisma.product.findMany({
      where: { id: { in: input.productIds }, isActive: true, sellAtStore: true },
      select: { id: true },
    });
    if (found.length !== input.productIds.length)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'One of the items cannot be sold at a store, or no longer exists.',
      );
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.posFavourite.findMany({
        where: { locationId: input.locationId },
        orderBy: { position: 'asc' },
        select: { productId: true },
      });
      await tx.posFavourite.deleteMany({ where: { locationId: input.locationId } });
      if (input.productIds.length > 0)
        await tx.posFavourite.createMany({
          data: input.productIds.map((productId, position) => ({
            locationId: input.locationId,
            productId,
            position,
          })),
        });
      await this.audit.record(
        {
          action: 'POS_FAVOURITES_SET',
          entityType: 'Location',
          entityId: input.locationId,
          before: { productIds: before.map((b) => b.productId) },
          after: { productIds: input.productIds },
        },
        tx,
      );
    });
    return this.list(user, input.locationId);
  }
}
