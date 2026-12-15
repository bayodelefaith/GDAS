import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { Action, Subject } from '@gdas/shared';
import { z } from 'zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { FieldClasses } from '../common/field-filter';
import { StockService } from './stock.service';

const page = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
};
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

class StockQueryDto extends createZodDto(
  z
    .object({
      ...page,
      locationId: z.string().optional(),
      categoryId: z.string().optional(),
      lowOnly: bool.optional(),
      // The status tiles: ok, low, out or out soon, or anything at or below its reorder level.
      status: z.enum(['OK', 'LOW', 'OUT_SOON', 'ATTENTION']).optional(),
      q: z.string().trim().max(100).optional(),
      expiringWithinDays: z.coerce.number().int().min(0).max(1000).optional(),
    })
    .strict(),
) {}
class WhereDto extends createZodDto(
  z
    .object({
      // A comma-separated list, as the query string gives it.
      productIds: z
        .string()
        .trim()
        .min(1)
        .transform((v) => [
          ...new Set(
            v
              .split(',')
              .map((x) => x.trim())
              .filter(Boolean),
          ),
        ])
        .pipe(z.array(z.string().min(1).max(40)).min(1).max(30)),
    })
    .strict(),
) {}
class MovementsQueryDto extends createZodDto(
  z
    .object({
      ...page,
      locationId: z.string().optional(),
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
    })
    .strict(),
) {}
class BatchesQueryDto extends createZodDto(
  z
    .object({
      ...page,
      productId: z.string().optional(),
      locationId: z.string().optional(),
      expiringWithinDays: z.coerce.number().int().min(0).max(1000).optional(),
      expired: bool.optional(),
      blocked: bool.optional(),
    })
    .strict(),
) {}
class ReasonDto extends createZodDto(
  z.object({ reason: z.string().trim().min(3).max(300) }).strict(),
) {}
class ValuationQueryDto extends createZodDto(
  z
    .object({
      locationId: z.string().optional(),
      asOf: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
    })
    .strict(),
) {}

class RecentMovementsDto extends createZodDto(
  z
    .object({
      locationId: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(20).default(6),
    })
    .strict(),
) {}

/** Stock views are scoped in the service (scoped roles only ever see their own locations). */
@Controller()
export class StockController {
  constructor(private readonly stock: StockService) {}

  @Get('stock')
  @CheckAbility(Action.Read, Subject.Stock)
  list(@Query() q: StockQueryDto, @Req() req: AuthedRequest) {
    return this.stock.list(req.user!, q);
  }

  /** The latest ledger rows across the places this person sees (templates/inventory.html "Recent movements"). Quantities only. */
  @Get('stock/recent-movements')
  @CheckAbility(Action.Read, Subject.Stock)
  recentMovements(@Query() q: RecentMovementsDto, @Req() req: AuthedRequest) {
    return this.stock.recentMovements(req.user!, q);
  }

  /** Quantities only, at every store and farm, for any role: "Where else is it?" (docs/13 C1, C4). */
  @Get('stock/where')
  @CheckAbility(Action.Read, Subject.Stock)
  whereElse(@Query() q: WhereDto) {
    return this.stock.whereElse(q.productIds);
  }

  @Get('stock/:productId/locations')
  @CheckAbility(Action.Read, Subject.Stock)
  locations(@Param('productId') productId: string, @Req() req: AuthedRequest) {
    return this.stock.productLocations(req.user!, productId);
  }

  @Get('stock/:productId/movements')
  @CheckAbility(Action.Read, Subject.Stock)
  @FieldClasses({ valueDelta: 'COST' })
  movements(
    @Param('productId') productId: string,
    @Query() q: MovementsQueryDto,
    @Req() req: AuthedRequest,
  ) {
    return this.stock.movements(req.user!, productId, q);
  }

  @Get('batches')
  @CheckAbility(Action.Read, Subject.Batch)
  batches(@Query() q: BatchesQueryDto, @Req() req: AuthedRequest) {
    return this.stock.listBatches(req.user!, q);
  }

  @Post('batches/:id/block')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.Batch)
  block(@Param('id') id: string, @Body() body: ReasonDto) {
    return this.stock.setBatchBlocked(id, true, body.reason);
  }

  @Post('batches/:id/unblock')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.Batch)
  unblock(@Param('id') id: string, @Body() body: ReasonDto) {
    return this.stock.setBatchBlocked(id, false, body.reason);
  }

  @Get('inventory/valuation')
  @CheckAbility(Action.Read, Subject.Stock)
  valuation(@Query() q: ValuationQueryDto, @Req() req: AuthedRequest) {
    return this.stock.valuation(req.user!, q);
  }
}
