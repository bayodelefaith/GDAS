import { Body, Controller, Get, Put, Query, Req, Res } from '@nestjs/common';
import {
  Action,
  Subject,
  counterQuerySchema,
  dashboardPreferenceSchema,
  dashboardQuerySchema,
} from '@gdas/shared';
import type { Response } from 'express';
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
   * The same dashboard as an Excel workbook, for the Admin and Operations Manager (refused for anyone else in the service).
   * The export is audited.
   */
  @Get('me/export.xlsx')
  @CheckAbility(Action.Read, Subject.Dashboard)
  async export(
    @Query() q: DashboardQueryDto,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    const { wb, filename } = await this.dashboards.exportWorkbook(req.user!, q);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    await wb.xlsx.write(res);
    res.end();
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
