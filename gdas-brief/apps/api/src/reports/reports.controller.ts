import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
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

  /** Beside the catalogue: your recent exports, and (Admin) when the weekly summary goes out next. */
  @Get('home')
  @CheckAbility(Action.Read, Subject.Report)
  home(@Req() req: AuthedRequest) {
    return this.reports.home(req.user!);
  }

  @Get(':key')
  @CheckAbility(Action.Read, Subject.Report)
  run(@Param('key') key: string, @Query() q: ReportQueryDto, @Req() req: AuthedRequest) {
    return this.reports.run(req.user!, key, q);
  }

  /**
   * The report as a PDF. Rendering happens in the worker: this returns a document to poll at GET /documents/:id, as every
   * other PDF does. The filters come in the body, as they do in the query for the screen.
   */
  @Post(':key/export.pdf')
  @HttpCode(202)
  @CheckAbility(Action.Read, Subject.Report)
  exportPdf(@Param('key') key: string, @Body() q: ReportQueryDto, @Req() req: AuthedRequest) {
    return this.reports.requestPdf(req.user!, key, q);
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
