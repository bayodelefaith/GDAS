import { Controller, Get, Param, Query, Req, Res } from '@nestjs/common';
import { Action, Subject, reportQuerySchema } from '@gdas/shared';
import type { Response } from 'express';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { ReportsService } from './reports.service';

class ReportQueryDto extends createZodDto(reportQuerySchema) {}

/**
 * Reports (docs/modules/dashboards-reports §3). Which reports a person may run depends on their role and is decided in
 * the service; an attendant's reports are limited to their own store, and profit is for the Admin and Operations Manager.
 */
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @CheckAbility(Action.Read, Subject.Report)
  catalogue(@Req() req: AuthedRequest) {
    return this.reports.catalogue(req.user!);
  }

  @Get(':key')
  @CheckAbility(Action.Read, Subject.Report)
  run(@Param('key') key: string, @Query() q: ReportQueryDto, @Req() req: AuthedRequest) {
    return this.reports.run(req.user!, key, q);
  }

  @Get(':key/export.xlsx')
  @CheckAbility(Action.Read, Subject.Report)
  async export(
    @Param('key') key: string,
    @Query() q: ReportQueryDto,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    const { wb, filename } = await this.reports.workbook(req.user!, key, q);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    await wb.xlsx.write(res);
    res.end();
  }
}
