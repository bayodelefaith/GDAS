import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  createSaleReturnSchema,
  decideReturnSchema,
  saleReturnListQuerySchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { ReturnsService } from './returns.service';

class CreateReturnDto extends createZodDto(createSaleReturnSchema) {}
class ListReturnsDto extends createZodDto(saleReturnListQuerySchema) {}
class DecideDto extends createZodDto(decideReturnSchema) {}

/** Returns and refunds (docs/06 §Sales and POS). Attendants work their own store; above-threshold refunds need a manager. */
@Controller('sale-returns')
export class ReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Post()
  @CheckAbility(Action.Create, Subject.SaleReturn)
  create(@Body() body: CreateReturnDto, @Req() req: AuthedRequest) {
    return this.returns.create(req.user!, body);
  }

  @Get()
  @CheckAbility(Action.Read, Subject.SaleReturn)
  list(@Query() q: ListReturnsDto, @Req() req: AuthedRequest) {
    return this.returns.list(req.user!, q);
  }

  @Get(':id')
  @CheckAbility(Action.Read, Subject.SaleReturn)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.returns.get(req.user!, id);
  }

  @Post(':id/submit')
  @CheckAbility(Action.Update, Subject.SaleReturn)
  submit(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.returns.submit(req.user!, id);
  }

  @Post(':id/complete')
  @CheckAbility(Action.Update, Subject.SaleReturn)
  complete(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.returns.complete(req.user!, id);
  }

  @Post(':id/approve')
  @CheckAbility(Action.Approve, Subject.SaleReturn)
  approve(@Param('id') id: string, @Body() body: DecideDto, @Req() req: AuthedRequest) {
    return this.returns.decide(req.user!, id, 'APPROVED', body.note);
  }

  @Post(':id/reject')
  @CheckAbility(Action.Approve, Subject.SaleReturn)
  reject(@Param('id') id: string, @Body() body: DecideDto, @Req() req: AuthedRequest) {
    return this.returns.decide(req.user!, id, 'REJECTED', body.note);
  }
}
