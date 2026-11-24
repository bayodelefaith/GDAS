import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  cancelPiggeryIssueSchema,
  createPiggeryIssueSchema,
  piggeryIssueListQuerySchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { PiggeryIssuesService } from './piggery-issues.service';

class CreateDto extends createZodDto(createPiggeryIssueSchema) {}
class CancelDto extends createZodDto(cancelPiggeryIssueSchema) {}
class ListDto extends createZodDto(piggeryIssueListQuerySchema) {}

const P = Subject.PiggeryIssue;

/** Issue to Piggery. Costs are in the response only for the Admin and Operations Manager (the cost field classes). */
@Controller('piggery-issues')
export class PiggeryIssuesController {
  constructor(private readonly issues: PiggeryIssuesService) {}

  @Get()
  @CheckAbility(Action.Read, P)
  list(@Query() q: ListDto, @Req() req: AuthedRequest) {
    return this.issues.list(q, req.user!);
  }
  @Post()
  @CheckAbility(Action.Create, P)
  create(@Body() b: CreateDto, @Req() req: AuthedRequest) {
    return this.issues.create(b, req.user!);
  }
  @Get(':id')
  @CheckAbility(Action.Read, P)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.issues.get(id, req.user!);
  }
  @Post(':id/submit')
  @HttpCode(200)
  @CheckAbility(Action.Update, P)
  submit(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.issues.submit(id, req.user!);
  }
  @Post(':id/cancel')
  @HttpCode(200)
  @CheckAbility(Action.Update, P)
  cancel(@Param('id') id: string, @Body() b: CancelDto, @Req() req: AuthedRequest) {
    return this.issues.cancel(id, b.reason, req.user!);
  }
}
