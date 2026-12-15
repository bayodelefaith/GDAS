import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  Action,
  ErrorCode,
  Role,
  Subject,
  createLocationSchema,
  createUnitSchema,
  patchLocationSchema,
  setupPlaceSchema,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { CheckAbility } from '../auth/decorators';
import { AppError } from '../common/app-error';
import { requestContext } from '../common/request-context';
import { createZodDto } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PlaceSetupService, ensureReceiptSequence } from './place-setup.service';

class CreateUnitDto extends createZodDto(createUnitSchema) {}
class CreateLocationDto extends createZodDto(createLocationSchema) {}
class PatchLocationDto extends createZodDto(patchLocationSchema) {}
class SetupPlaceDto extends createZodDto(setupPlaceSchema) {}

/** Location types a unit type may hold. */
const UNIT_LOCATION_TYPES: Record<string, string[]> = {
  STORE: ['STORE'],
  SUPPLY: ['SUPPLY_HOLDING'],
  FARM: ['FARM'],
  PIGGERY: ['PIGGERY'],
  HEAD_OFFICE: [],
};

/** Internal locations hidden from every picker and stock view (docs/01 §4). */
const HIDDEN_TYPES = ['PIGGERY'] as const;

@Controller()
export class LocationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly places: PlaceSetupService,
  ) {}

  @Get('units')
  async units() {
    return {
      items: await this.prisma.unit.findMany({
        where: { isActive: true },
        orderBy: { name: 'asc' },
      }),
    };
  }

  /** Scoped roles only see their own locations; hidden internal locations are never listed unless an Admin asks. */
  @Get('locations')
  async locations(
    @Query('includeHidden') includeHidden?: string,
    @Query('includeInactive') includeInactive?: string,
  ) {
    const user = requestContext.user()!;
    const admin = user.role === Role.ADMIN;
    const scoped = user.role !== Role.ADMIN && user.role !== Role.OPS_MANAGER;
    const items = await this.prisma.location.findMany({
      where: {
        ...(includeInactive === 'true' && admin ? {} : { isActive: true }),
        ...(includeHidden === 'true' && admin ? {} : { NOT: { type: { in: [...HIDDEN_TYPES] } } }),
        ...(scoped ? { id: { in: user.locationIds } } : {}),
      },
      orderBy: { name: 'asc' },
    });
    return { items };
  }

  @Post('units')
  @CheckAbility(Action.Create, Subject.Location)
  async createUnit(@Body() body: CreateUnitDto) {
    const row = await this.prisma.unit.create({ data: body }).catch(this.dup);
    await this.audit.record({
      action: 'UNIT_CREATED',
      entityType: 'Unit',
      entityId: row.id,
      after: row,
    });
    return row;
  }

  @Post('locations')
  @CheckAbility(Action.Create, Subject.Location)
  async create(@Body() body: CreateLocationDto) {
    const unit = await this.prisma.unit.findUnique({ where: { id: body.unitId } });
    if (!unit || !unit.isActive)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose an active unit.');
    if (!UNIT_LOCATION_TYPES[unit.type]!.includes(body.type)) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        `A ${unit.type.toLowerCase().replace('_', ' ')} unit cannot hold a ${body.type.toLowerCase().replace('_', ' ')} location.`,
      );
    }
    const row = await this.prisma
      .$transaction(async (tx) => {
        const made = await tx.location.create({ data: body });
        // A store cannot sell without its own receipt numbers.
        if (made.type === 'STORE') await ensureReceiptSequence(tx, made.code);
        return made;
      })
      .catch(this.dup);
    await this.audit.record({
      action: 'LOCATION_CREATED',
      entityType: 'Location',
      entityId: row.id,
      after: row,
    });
    return row;
  }

  /** Admin adds a whole new store or farm in one step (GDAS fix 7). */
  @Post('locations/setup')
  @CheckAbility(Action.Create, Subject.Location)
  setup(@Body() body: SetupPlaceDto) {
    return this.places.setup(body);
  }

  @Patch('locations/:id')
  @CheckAbility(Action.Update, Subject.Location)
  async patch(@Param('id') id: string, @Body() body: PatchLocationDto) {
    const before = await this.prisma.location.findUnique({ where: { id } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Location not found.');
    if (body.isActive === false) {
      // A location that still holds stock cannot be switched off: that stock would become unreachable.
      const held = await this.prisma.stockBalance.count({
        where: { locationId: id, qtyOnHand: { not: new Prisma.Decimal(0) } },
      });
      if (held > 0)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'This location still holds stock. Move or write it off first.',
        );
    }
    const after = await this.prisma.location.update({ where: { id }, data: body });
    await this.audit.record({
      action: 'LOCATION_UPDATED',
      entityType: 'Location',
      entityId: id,
      before,
      after,
    });
    return after;
  }

  private dup = (e: unknown): never => {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw new AppError(ErrorCode.DUPLICATE, 'That code is already in use.');
    }
    throw e;
  };
}
