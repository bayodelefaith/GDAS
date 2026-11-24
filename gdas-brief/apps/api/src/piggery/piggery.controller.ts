import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  createPigSaleSchema,
  financePeriodQuerySchema,
  headcountSchema,
  pigSaleListQuerySchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { assertFinance } from '../finance/finance-figures.service';
import { PiggeryService } from './piggery.service';

class CreateSaleDto extends createZodDto(createPigSaleSchema) {}
class SaleListDto extends createZodDto(pigSaleListQuerySchema) {}
class HeadcountDto extends createZodDto(headcountSchema) {}
class PeriodDto extends createZodDto(financePeriodQuerySchema) {}

const F = Subject.Finance;

/**
 * The basic piggery record. Admin and Operations Manager only; the other roles have no finance ability, so every route is closed
 * to them (and the service checks the role as well).
 */
@Controller('piggery')
export class PiggeryController {
  constructor(private readonly piggery: PiggeryService) {}

  @Get('sales')
  @CheckAbility(Action.Read, F)
  list(@Query() q: SaleListDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.piggery.listSales(q);
  }
  @Post('sales')
  @CheckAbility(Action.Create, F)
  create(@Body() b: CreateSaleDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.piggery.createSale(b, req.user!);
  }
  @Get('sales/:id')
  @CheckAbility(Action.Read, F)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.piggery.getSale(id);
  }

  @Get('headcount')
  @CheckAbility(Action.Read, F)
  headcounts(@Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.piggery.headcounts();
  }
  @Put('headcount')
  @CheckAbility(Action.Update, F)
  setHeadcount(@Body() b: HeadcountDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.piggery.setHeadcount(b, req.user!);
  }

  @Get('summary')
  @CheckAbility(Action.Read, F)
  summary(@Query() q: PeriodDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.piggery.summary(q);
  }
}
