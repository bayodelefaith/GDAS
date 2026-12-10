import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  approveExpenseSchema,
  markExpensePaidSchema,
  confirmExpenseSchema,
  createExpenseCategorySchema,
  expenseCategoryQuerySchema,
  expenseListQuerySchema,
  queryExpenseSchema,
  rejectExpenseSchema,
  submitExpenseSchema,
  updateExpenseCategorySchema,
  updateExpenseSchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { FieldClasses } from '../common/field-filter';
import { createZodDto } from '../common/zod';
import { ExpensesService } from './expenses.service';
import { OfflineCapable } from '../offline/offline-capable';

class SubmitDto extends createZodDto(submitExpenseSchema) {}
class UpdateDto extends createZodDto(updateExpenseSchema) {}
class ConfirmDto extends createZodDto(confirmExpenseSchema) {}
class QueryDto extends createZodDto(queryExpenseSchema) {}
class RejectDto extends createZodDto(rejectExpenseSchema) {}
class ApproveDto extends createZodDto(approveExpenseSchema) {}
class MarkPaidDto extends createZodDto(markExpensePaidSchema) {}
class ListDto extends createZodDto(expenseListQuerySchema) {}
class CategoryQueryDto extends createZodDto(expenseCategoryQuerySchema) {}
class CreateCategoryDto extends createZodDto(createExpenseCategorySchema) {}
class UpdateCategoryDto extends createZodDto(updateExpenseCategorySchema) {}

const E = Subject.Expense;

/**
 * Expense reports. Anyone who may report one can list and open their own; the Admin and Operations Manager see all. The amount
 * is farm/expense money: it is removed from every response for everyone else.
 */
@Controller('expenses')
@FieldClasses({ amount: 'FARM_MONEY' })
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get()
  @CheckAbility(Action.Read, E)
  list(@Query() q: ListDto, @Req() req: AuthedRequest) {
    return this.expenses.list(q, req.user!);
  }

  @OfflineCapable()
  @Post()
  @CheckAbility(Action.Create, E)
  submit(@Body() b: SubmitDto, @Req() req: AuthedRequest) {
    return this.expenses.submit(b, req.user!);
  }

  @Get('categories')
  @CheckAbility(Action.Read, E)
  categories(@Query() q: CategoryQueryDto, @Req() req: AuthedRequest) {
    return this.expenses.categories(q, req.user!);
  }
  @Post('categories')
  @CheckAbility(Action.Update, E)
  createCategory(@Body() b: CreateCategoryDto, @Req() req: AuthedRequest) {
    return this.expenses.createCategory(b, req.user!);
  }
  @Patch('categories/:id')
  @CheckAbility(Action.Update, E)
  updateCategory(@Param('id') id: string, @Body() b: UpdateCategoryDto, @Req() req: AuthedRequest) {
    return this.expenses.updateCategory(id, b, req.user!);
  }

  @Get(':id')
  @CheckAbility(Action.Read, E)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.expenses.get(id, req.user!);
  }
  // A reporter changes their own report while it is waiting or queried; they may create reports, so this needs Create.
  @Patch(':id')
  @CheckAbility(Action.Create, E)
  update(@Param('id') id: string, @Body() b: UpdateDto, @Req() req: AuthedRequest) {
    return this.expenses.update(id, b, req.user!);
  }
  @Post(':id/confirm')
  @HttpCode(200)
  @CheckAbility(Action.Update, E)
  confirm(@Param('id') id: string, @Body() b: ConfirmDto, @Req() req: AuthedRequest) {
    return this.expenses.confirm(id, b, req.user!);
  }
  @Post(':id/query')
  @HttpCode(200)
  @CheckAbility(Action.Update, E)
  query(@Param('id') id: string, @Body() b: QueryDto, @Req() req: AuthedRequest) {
    return this.expenses.query(id, b, req.user!);
  }
  @Post(':id/approve')
  @HttpCode(200)
  @CheckAbility(Action.Update, E)
  approve(@Param('id') id: string, @Body() b: ApproveDto, @Req() req: AuthedRequest) {
    return this.expenses.approve(id, b.note, req.user!);
  }
  /** Admin or Operations Manager: the money for an approved expense has gone out (docs/13 #11). */
  @Post(':id/mark-paid')
  @HttpCode(200)
  @CheckAbility(Action.Update, E)
  markPaid(@Param('id') id: string, @Body() b: MarkPaidDto, @Req() req: AuthedRequest) {
    return this.expenses.markPaid(id, b, req.user!);
  }
  @Post(':id/reject')
  @HttpCode(200)
  @CheckAbility(Action.Update, E)
  reject(@Param('id') id: string, @Body() b: RejectDto, @Req() req: AuthedRequest) {
    return this.expenses.reject(id, b.note, req.user!);
  }
}
