import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { Action, Subject, createReferralSchema, referralListQuerySchema } from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { ReferralsService } from './referrals.service';

class CreateDto extends createZodDto(createReferralSchema) {}
class ListDto extends createZodDto(referralListQuerySchema) {}

/** Customers sent to another store or farm for something that is out here (docs/13 C3). Quantities only. */
@Controller('referrals')
export class ReferralsController {
  constructor(private readonly referrals: ReferralsService) {}

  @Post()
  @CheckAbility(Action.Create, Subject.Sale)
  create(@Body() b: CreateDto, @Req() req: AuthedRequest) {
    return this.referrals.create(b, req.user!);
  }

  @Get()
  @CheckAbility(Action.Read, Subject.Stock)
  list(@Query() q: ListDto, @Req() req: AuthedRequest) {
    return this.referrals.list(q, req.user!);
  }

  @Post(':id/collected')
  @HttpCode(200)
  @CheckAbility(Action.Read, Subject.Stock)
  collected(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.referrals.close(id, 'COLLECTED', req.user!);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @CheckAbility(Action.Read, Subject.Stock)
  cancel(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.referrals.close(id, 'CANCELLED', req.user!);
  }
}
