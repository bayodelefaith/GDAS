import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  kpiAppealCommentSchema,
  kpiAppealDecisionSchema,
  kpiAppealSchema,
  kpiCalculateSchema,
  kpiListQuerySchema,
  kpiMonthStr,
  kpiRateSchema,
  kpiRulesSchema,
  kpiTargetSchema,
} from '@gdas/shared';
import { z } from 'zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { assertKpiAdmin, KpiRulesService } from './kpi-rules.service';
import { KpiService } from './kpi.service';

class ListDto extends createZodDto(kpiListQuerySchema) {}
class CalculateDto extends createZodDto(kpiCalculateSchema) {}
class RateDto extends createZodDto(kpiRateSchema) {}
class AppealDto extends createZodDto(kpiAppealSchema) {}
class AppealCommentDto extends createZodDto(kpiAppealCommentSchema) {}
class AppealDecisionDto extends createZodDto(kpiAppealDecisionSchema) {}
class RulesDto extends createZodDto(kpiRulesSchema) {}
class TargetDto extends createZodDto(kpiTargetSchema) {}
class MonthDto extends createZodDto(z.object({ month: kpiMonthStr }).strict()) {}

const S = Subject.Scorecard;

/**
 * Staff KPI scorecards (D43). Every signed-in person reaches these routes; the service decides whose scorecards each may
 * see or rate (the reporting line) and keeps targets, rules and appeal decisions to the Admin.
 */
@Controller('kpi')
export class KpiController {
  constructor(
    private readonly kpi: KpiService,
    private readonly rules: KpiRulesService,
  ) {}

  @Get('scorecards')
  @CheckAbility(Action.Read, S)
  list(@Query() q: ListDto, @Req() req: AuthedRequest) {
    return this.kpi.list(q, req.user!);
  }

  @Post('scorecards/calculate')
  @HttpCode(200)
  @CheckAbility(Action.Update, S)
  calculate(@Body() b: CalculateDto, @Req() req: AuthedRequest) {
    return this.kpi.calculate(b.month, req.user!);
  }

  @Get('scorecards/:id')
  @CheckAbility(Action.Read, S)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.kpi.get(id, req.user!);
  }

  @Put('scorecards/:id/rating')
  @CheckAbility(Action.Update, S)
  rate(@Param('id') id: string, @Body() b: RateDto, @Req() req: AuthedRequest) {
    return this.kpi.rate(id, b, req.user!);
  }

  @Post('scorecards/:id/appeal')
  @CheckAbility(Action.Create, S)
  appeal(@Param('id') id: string, @Body() b: AppealDto, @Req() req: AuthedRequest) {
    return this.kpi.appeal(id, b.reason, req.user!);
  }

  @Post('scorecards/:id/appeal/comment')
  @HttpCode(200)
  @CheckAbility(Action.Update, S)
  commentAppeal(@Param('id') id: string, @Body() b: AppealCommentDto, @Req() req: AuthedRequest) {
    return this.kpi.commentAppeal(id, b.comment, req.user!);
  }

  @Post('scorecards/:id/appeal/decision')
  @HttpCode(200)
  @CheckAbility(Action.Update, S)
  decideAppeal(@Param('id') id: string, @Body() b: AppealDecisionDto, @Req() req: AuthedRequest) {
    return this.kpi.decideAppeal(id, b, req.user!);
  }

  @Get('appeals')
  @CheckAbility(Action.Read, S)
  appeals(@Req() req: AuthedRequest) {
    return this.kpi.appeals(req.user!);
  }

  /** The Admin's targets and rules for a month, with their history. */
  @Get('rules')
  @CheckAbility(Action.Read, S)
  getRules(@Query() q: MonthDto, @Req() req: AuthedRequest) {
    assertKpiAdmin(req.user!);
    return this.rules.view(q.month);
  }

  @Put('rules')
  @CheckAbility(Action.Update, S)
  setRules(@Body() b: RulesDto, @Req() req: AuthedRequest) {
    return this.rules.setRules(b, req.user!);
  }

  @Put('targets')
  @CheckAbility(Action.Update, S)
  setTarget(@Body() b: TargetDto, @Req() req: AuthedRequest) {
    return this.rules.setTarget(b, req.user!);
  }
}
