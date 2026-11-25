import { Body, Controller, Get, Put, Query, Req } from '@nestjs/common';
import { Action, Subject, dashboardPreferenceSchema, dashboardQuerySchema } from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { DashboardsService } from './dashboards.service';

class DashboardQueryDto extends createZodDto(dashboardQuerySchema) {}
class PreferenceDto extends createZodDto(dashboardPreferenceSchema) {}

/** `GET /dashboards/me`: the caller's own dashboard, filtered by role, scope and field classes (docs/modules/dashboards-reports §1). */
@Controller('dashboards')
export class DashboardsController {
  constructor(private readonly dashboards: DashboardsService) {}

  @Get('me')
  @CheckAbility(Action.Read, Subject.Dashboard)
  me(@Query() q: DashboardQueryDto, @Req() req: AuthedRequest) {
    return this.dashboards.me(req.user!, q);
  }

  /** The cards the caller hid and the order they chose. */
  @Get('preferences')
  @CheckAbility(Action.Read, Subject.Dashboard)
  preference(@Req() req: AuthedRequest) {
    return this.dashboards.preference(req.user!);
  }

  @Put('preferences')
  @CheckAbility(Action.Read, Subject.Dashboard)
  savePreference(@Body() b: PreferenceDto, @Req() req: AuthedRequest) {
    return this.dashboards.savePreference(req.user!, b);
  }
}
