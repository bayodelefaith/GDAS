import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  closeMonthSchema,
  financePeriodQuerySchema,
  recurringExpenseRuleSchema,
  reopenMonthSchema,
  updateRecurringExpenseRuleSchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { ClosedPeriodService } from './closed-period.service';
import { FinanceFiguresService, assertFinance } from './finance-figures.service';
import { RecurringExpensesService } from './recurring-expenses.service';

class PeriodDto extends createZodDto(financePeriodQuerySchema) {}
class RuleDto extends createZodDto(recurringExpenseRuleSchema) {}
class UpdateRuleDto extends createZodDto(updateRecurringExpenseRuleSchema) {}
class CloseDto extends createZodDto(closeMonthSchema) {}
class ReopenDto extends createZodDto(reopenMonthSchema) {}

const F = Subject.Finance;

/**
 * Finance (docs/modules/finance.md). The Admin sees all of it; the Operations Manager sees revenue by unit and the unit P&L
 * summaries and keeps the recurring rules, but not the consolidated P&L, the cash position or month close (docs/11 D20). Store
 * attendants, farm managers and the supply officer have no finance ability at all, so every route here is closed to them.
 */
@Controller('finance')
export class FinanceController {
  constructor(
    private readonly figures: FinanceFiguresService,
    private readonly recurring: RecurringExpensesService,
    private readonly closed: ClosedPeriodService,
  ) {}

  @Get('revenue')
  @CheckAbility(Action.Read, F)
  revenue(@Query() q: PeriodDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.figures.revenueView(q);
  }

  @Get('pnl/units')
  @CheckAbility(Action.Read, F)
  unitPnl(@Query() q: PeriodDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.figures.unitPnlView(q);
  }

  @Get('pnl/consolidated')
  @CheckAbility(Action.Read, F)
  consolidated(@Query() q: PeriodDto, @Req() req: AuthedRequest) {
    return this.figures.consolidated(q, req.user!);
  }

  /** Admin only (D30): where money is made and spent, and what moves between units (docs/13 C6). */
  @Get('money-flow')
  @CheckAbility(Action.Read, F)
  moneyFlow(@Query() q: PeriodDto, @Req() req: AuthedRequest) {
    return this.figures.moneyFlow(q, req.user!);
  }

  @Get('cash-position')
  @CheckAbility(Action.Read, F)
  cashPosition(@Query() q: PeriodDto, @Req() req: AuthedRequest) {
    return this.figures.cashPosition(q, req.user!);
  }

  @Get('recurring-expenses')
  @CheckAbility(Action.Read, F)
  listRules(@Req() req: AuthedRequest) {
    return this.recurring.list(req.user!);
  }
  @Post('recurring-expenses')
  @CheckAbility(Action.Create, F)
  createRule(@Body() b: RuleDto, @Req() req: AuthedRequest) {
    return this.recurring.create(b, req.user!);
  }
  @Patch('recurring-expenses/:id')
  @CheckAbility(Action.Update, F)
  updateRule(@Param('id') id: string, @Body() b: UpdateRuleDto, @Req() req: AuthedRequest) {
    return this.recurring.update(id, b, req.user!);
  }

  @Get('closed-months')
  @CheckAbility(Action.Read, F)
  closedMonths(@Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.closed.list();
  }
  @Post('closed-months')
  @HttpCode(200)
  @CheckAbility(Action.Update, F)
  close(@Body() b: CloseDto, @Req() req: AuthedRequest) {
    return this.closed.close(b, req.user!);
  }
  @Post('closed-months/reopen')
  @HttpCode(200)
  @CheckAbility(Action.Update, F)
  reopen(@Body() b: ReopenDto, @Req() req: AuthedRequest) {
    return this.closed.reopen(b, req.user!);
  }
}
