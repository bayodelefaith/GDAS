import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { Action, Subject, closeMonthSchema } from '@gdas/shared';
import type { Response } from 'express';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { assertAdmin } from '../finance/finance-figures.service';
import { SummaryDeliveryService } from './summary-delivery.service';

class MonthDto extends createZodDto(closeMonthSchema) {}

/**
 * The scheduled summaries, for the Admin only (docs/11 D18): the Saturday weekly summary and the month-end pack. They carry cost,
 * profit and payroll, so every route checks the role, on top of the ability.
 */
@Controller('summaries')
export class SummariesController {
  constructor(private readonly summaries: SummaryDeliveryService) {}

  @Get('weekly')
  @CheckAbility(Action.Read, Subject.Finance)
  weekly(@Req() req: AuthedRequest) {
    assertAdmin(req.user!, 'The weekly summary');
    return this.summaries.listWeekly();
  }

  /** "Send it now": covers whatever is ready, and sends the last one again when nothing new is. */
  @Post('weekly/send-now')
  @HttpCode(200)
  @CheckAbility(Action.Send, Subject.Finance)
  sendNow(@Req() req: AuthedRequest) {
    assertAdmin(req.user!, 'The weekly summary');
    return this.summaries.runWeekly({ user: req.user!, resend: true });
  }

  @Get('month-end')
  @CheckAbility(Action.Read, Subject.Finance)
  packs(@Req() req: AuthedRequest) {
    assertAdmin(req.user!, 'The month-end pack');
    return this.summaries.packList();
  }

  @Post('month-end')
  @CheckAbility(Action.Send, Subject.Finance)
  makePack(@Body() b: MonthDto, @Req() req: AuthedRequest) {
    assertAdmin(req.user!, 'The month-end pack');
    return this.summaries.generatePack(b.month, { user: req.user!, send: true });
  }

  @Get('month-end/:month')
  @CheckAbility(Action.Read, Subject.Finance)
  pack(@Param('month') month: string, @Req() req: AuthedRequest) {
    assertAdmin(req.user!, 'The month-end pack');
    return this.summaries.getPack(month);
  }

  @Get('month-end/:month/workbook')
  @CheckAbility(Action.Export, Subject.Finance)
  async workbook(@Param('month') month: string, @Req() req: AuthedRequest, @Res() res: Response) {
    assertAdmin(req.user!, 'The month-end pack');
    const { buffer, filename } = await this.summaries.packWorkbook(month, req.user!);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }
}
