import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  followUpListQuerySchema,
  recordFollowUpSchema,
  skipFollowUpSchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { FollowUpsService } from './follow-ups.service';

class ListDto extends createZodDto(followUpListQuerySchema) {}
class RecordDto extends createZodDto(recordFollowUpSchema) {}
class SkipDto extends createZodDto(skipFollowUpSchema) {}

const C = Subject.Consultation;

/** The call-backs a prescription asks for (docs/06 Advisory). Advisors see and record those at their own places. */
@Controller('advisory/follow-ups')
export class FollowUpsController {
  constructor(private readonly followUps: FollowUpsService) {}

  @Get()
  @CheckAbility(Action.Read, C)
  list(@Query() q: ListDto, @Req() req: AuthedRequest) {
    return this.followUps.list(q, req.user!);
  }

  @Get(':id')
  @CheckAbility(Action.Read, C)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.followUps.get(id, req.user!);
  }

  @Post(':id/record')
  @HttpCode(200)
  @CheckAbility(Action.Update, C)
  record(@Param('id') id: string, @Body() b: RecordDto, @Req() req: AuthedRequest) {
    return this.followUps.record(id, b, req.user!);
  }

  @Post(':id/skip')
  @HttpCode(200)
  @CheckAbility(Action.Update, C)
  skip(@Param('id') id: string, @Body() b: SkipDto, @Req() req: AuthedRequest) {
    return this.followUps.skip(id, b.reason, req.user!);
  }
}
