import { Body, Controller, Get, Put, Query, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  counterQuerySchema,
  dashboardPreferenceSchema,
  dashboardQuerySchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { DashboardsService } from './dashboards.service';

class DashboardQueryDto extends createZodDto(dashboardQuerySchema) {}
class PreferenceDto extends createZodDto(dashboardPreferenceSchema) {}
class CounterQueryDto extends createZodDto(counterQuerySchema) {}

/** `GET /dashboards/me`: the caller's own dashboard, filtered by role, scope and field classes (docs/modules/dashboards-reports §1). */
@Controller('dashboards')
export class DashboardsController {
  constructor(private readonly dashboards: DashboardsService) {}

  @Get('me')
  @CheckAbility(Action.Read, Subject.Dashboard)
  me(@Query() q: DashboardQueryDto, @Req() req: AuthedRequest) {
    return this.dashboards.me(req.user!, q);
  }

  /**
   * The cashier's counter screen: the store, whether the person's till is open (and whether it is left over from an earlier
   * day), and their own sales and takings today. Selling prices only: no cost or profit.
   */
  @Get('counter')
  @CheckAbility(Action.Read, Subject.Dashboard)
  counter(@Query() q: CounterQueryDto, @Req() req: AuthedRequest) {
    return this.dashboards.counter(req.user!, q);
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
