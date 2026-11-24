import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  Action,
  Subject,
  advanceListQuerySchema,
  advanceRepaymentSchema,
  approvePayrollRunSchema,
  attendanceQuerySchema,
  attendanceSchema,
  confirmAttendanceSchema,
  createAdvanceSchema,
  createEmployeeSchema,
  createPayrollRunSchema,
  createTaxRuleSetSchema,
  employeeListQuerySchema,
  endSalaryComponentSchema,
  payrollAdjustmentSchema,
  payrollLineCommentSchema,
  payrollPaymentSchema,
  payrollRunListQuerySchema,
  rejectPayrollRunSchema,
  remittanceQuerySchema,
  salaryComponentSchema,
  setTaxRuleSetActiveSchema,
  signOffTaxRuleSetSchema,
  updateEmployeeSchema,
} from '@gdas/shared';
import type { Response } from 'express';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { assertAdmin, assertFinance } from '../finance/finance-figures.service';
import { AdvancesService } from './advances.service';
import { EmployeesService } from './employees.service';
import { PayrollRunsService } from './payroll-runs.service';
import { PayslipsService } from './payslips.service';
import { TaxRulesService } from './tax-rules.service';

class CreateEmployeeDto extends createZodDto(createEmployeeSchema) {}
class UpdateEmployeeDto extends createZodDto(updateEmployeeSchema) {}
class EmployeeListDto extends createZodDto(employeeListQuerySchema) {}
class ComponentDto extends createZodDto(salaryComponentSchema) {}
class EndComponentDto extends createZodDto(endSalaryComponentSchema) {}
class AttendanceDto extends createZodDto(attendanceSchema) {}
class AttendanceQueryDto extends createZodDto(attendanceQuerySchema) {}
class ConfirmAttendanceDto extends createZodDto(confirmAttendanceSchema) {}
class CreateTaxDto extends createZodDto(createTaxRuleSetSchema) {}
class SignOffDto extends createZodDto(signOffTaxRuleSetSchema) {}
class ActiveDto extends createZodDto(setTaxRuleSetActiveSchema) {}
class CreateRunDto extends createZodDto(createPayrollRunSchema) {}
class RunListDto extends createZodDto(payrollRunListQuerySchema) {}
class AdjustmentDto extends createZodDto(payrollAdjustmentSchema) {}
class LineCommentDto extends createZodDto(payrollLineCommentSchema) {}
class RejectDto extends createZodDto(rejectPayrollRunSchema) {}
class ApproveDto extends createZodDto(approvePayrollRunSchema) {}
class PaymentDto extends createZodDto(payrollPaymentSchema) {}
class RemittanceDto extends createZodDto(remittanceQuerySchema) {}
class CreateAdvanceDto extends createZodDto(createAdvanceSchema) {}
class AdvanceListDto extends createZodDto(advanceListQuerySchema) {}
class RepayDto extends createZodDto(advanceRepaymentSchema) {}

const EMP = Subject.Employee;
const RUN = Subject.PayrollRun;

/**
 * Payroll (docs/modules/payroll.md). The Admin and Operations Manager have full access; the Operations Manager prepares and the
 * **Admin approves every run**. Every other role has no ability on these subjects, so each route is closed to them, and the
 * services check the role as well so a mistake in one place does not open payroll (CLAUDE.md rule 1).
 */
@Controller('payroll')
export class PayrollController {
  constructor(
    private readonly employees: EmployeesService,
    private readonly taxRules: TaxRulesService,
    private readonly runs: PayrollRunsService,
    private readonly advances: AdvancesService,
    private readonly payslips: PayslipsService,
  ) {}

  // ------------------------------------------------------------------------------------------------ employees

  @Get('employees')
  @CheckAbility(Action.Read, EMP)
  listEmployees(@Query() q: EmployeeListDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.employees.list(q);
  }
  @Post('employees')
  @CheckAbility(Action.Create, EMP)
  createEmployee(@Body() b: CreateEmployeeDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.employees.create(b, req.user!);
  }
  @Get('employees/:id')
  @CheckAbility(Action.Read, EMP)
  getEmployee(@Param('id') id: string, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.employees.get(id);
  }
  @Patch('employees/:id')
  @CheckAbility(Action.Update, EMP)
  updateEmployee(@Param('id') id: string, @Body() b: UpdateEmployeeDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.employees.update(id, b, req.user!);
  }
  @Post('employees/:id/payslip-password')
  @HttpCode(200)
  @CheckAbility(Action.Update, EMP)
  resetPassword(@Param('id') id: string, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.employees.resetPayslipPassword(id, req.user!);
  }
  @Post('employees/:id/components')
  @CheckAbility(Action.Update, EMP)
  addComponent(@Param('id') id: string, @Body() b: ComponentDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.employees.addComponent(id, b, req.user!);
  }
  @Post('employees/:id/components/:componentId/end')
  @HttpCode(200)
  @CheckAbility(Action.Update, EMP)
  endComponent(
    @Param('id') id: string,
    @Param('componentId') componentId: string,
    @Body() b: EndComponentDto,
    @Req() req: AuthedRequest,
  ) {
    assertFinance(req.user!);
    return this.employees.endComponent(id, componentId, b.effectiveTo, req.user!);
  }

  // ------------------------------------------------------------------------------------------------ attendance

  @Get('attendance')
  @CheckAbility(Action.Read, EMP)
  attendance(@Query() q: AttendanceQueryDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.employees.attendanceFor(q.periodStart, q.payFrequency);
  }
  @Put('attendance')
  @CheckAbility(Action.Update, EMP)
  enterAttendance(@Body() b: AttendanceDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.employees.enterAttendance(b, req.user!);
  }
  @Post('attendance/confirm')
  @HttpCode(200)
  @CheckAbility(Action.Update, EMP)
  confirmAttendance(@Body() b: ConfirmAttendanceDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.employees.confirmAttendance(b.ids, req.user!);
  }

  // ------------------------------------------------------------------------------------------------ tax rule sets

  @Get('tax-rules')
  @CheckAbility(Action.Read, RUN)
  listTaxRules(@Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.taxRules.list();
  }
  @Post('tax-rules')
  @CheckAbility(Action.Create, RUN)
  createTaxRule(@Body() b: CreateTaxDto, @Req() req: AuthedRequest) {
    assertAdmin(req.user!, 'Editing the tax rules');
    return this.taxRules.create(b, req.user!);
  }
  @Post('tax-rules/:id/sign-off')
  @HttpCode(200)
  @CheckAbility(Action.Update, RUN)
  signOff(@Param('id') id: string, @Body() b: SignOffDto, @Req() req: AuthedRequest) {
    assertAdmin(req.user!, 'Recording the accountant sign-off');
    return this.taxRules.signOff(id, b.note, req.user!);
  }
  @Post('tax-rules/:id/active')
  @HttpCode(200)
  @CheckAbility(Action.Update, RUN)
  setActive(@Param('id') id: string, @Body() b: ActiveDto, @Req() req: AuthedRequest) {
    assertAdmin(req.user!, 'Switching a tax rule set on or off');
    return this.taxRules.setActive(id, b.isActive, req.user!);
  }

  // ------------------------------------------------------------------------------------------------ runs

  @Get('runs')
  @CheckAbility(Action.Read, RUN)
  listRuns(@Query() q: RunListDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.runs.list(q);
  }
  @Post('runs')
  @CheckAbility(Action.Create, RUN)
  createRun(@Body() b: CreateRunDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.runs.create(b, req.user!);
  }
  @Get('remittances')
  @CheckAbility(Action.Read, RUN)
  remittances(@Query() q: RemittanceDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.runs.remittances(q.month);
  }
  @Get('runs/:id')
  @CheckAbility(Action.Read, RUN)
  getRun(@Param('id') id: string, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.runs.get(id);
  }
  @Get('runs/:id/review')
  @CheckAbility(Action.Read, RUN)
  review(@Param('id') id: string, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.runs.review(id);
  }
  @Post('runs/:id/adjustments')
  @CheckAbility(Action.Update, RUN)
  addAdjustment(@Param('id') id: string, @Body() b: AdjustmentDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.runs.addAdjustment(id, b, req.user!);
  }
  @Delete('runs/:id/adjustments/:adjustmentId')
  @CheckAbility(Action.Update, RUN)
  removeAdjustment(
    @Param('id') id: string,
    @Param('adjustmentId') adjustmentId: string,
    @Req() req: AuthedRequest,
  ) {
    assertFinance(req.user!);
    return this.runs.removeAdjustment(id, adjustmentId, req.user!);
  }
  @Post('runs/:id/recalculate')
  @HttpCode(200)
  @CheckAbility(Action.Update, RUN)
  recalculate(@Param('id') id: string, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.runs.recalculate(id, req.user!);
  }
  @Patch('runs/:id/lines/:lineId')
  @CheckAbility(Action.Update, RUN)
  commentLine(
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() b: LineCommentDto,
    @Req() req: AuthedRequest,
  ) {
    assertFinance(req.user!);
    return this.runs.setLineComment(id, lineId, b, req.user!);
  }
  @Post('runs/:id/submit')
  @HttpCode(200)
  @CheckAbility(Action.Update, RUN)
  submit(@Param('id') id: string, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.runs.submit(id, req.user!);
  }
  @Post('runs/:id/approve')
  @HttpCode(200)
  @CheckAbility(Action.Approve, RUN)
  approve(@Param('id') id: string, @Body() b: ApproveDto, @Req() req: AuthedRequest) {
    assertAdmin(req.user!, 'Approving a payroll run');
    return this.runs.approve(id, b, req.user!);
  }
  @Post('runs/:id/reject')
  @HttpCode(200)
  @CheckAbility(Action.Approve, RUN)
  reject(@Param('id') id: string, @Body() b: RejectDto, @Req() req: AuthedRequest) {
    assertAdmin(req.user!, 'Sending a payroll run back');
    return this.runs.reject(id, b.note, req.user!);
  }
  @Post('runs/:id/cancel')
  @HttpCode(200)
  @CheckAbility(Action.Update, RUN)
  cancel(@Param('id') id: string, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.runs.cancel(id, req.user!);
  }
  @Post('runs/:id/payments')
  @CheckAbility(Action.Update, RUN)
  pay(@Param('id') id: string, @Body() b: PaymentDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.runs.recordPayments(id, b, req.user!);
  }
  @Post('runs/:id/lock')
  @HttpCode(200)
  @CheckAbility(Action.Approve, RUN)
  lock(@Param('id') id: string, @Req() req: AuthedRequest) {
    assertAdmin(req.user!, 'Locking a payroll run');
    return this.runs.lock(id, req.user!);
  }
  @Get('runs/:id/bank-schedule')
  @CheckAbility(Action.Read, RUN)
  bankSchedule(@Param('id') id: string, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.runs.bankSchedule(id, false, req.user!);
  }
  @Get('runs/:id/bank-schedule.csv')
  @CheckAbility(Action.Export, RUN)
  async bankScheduleCsv(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    assertFinance(req.user!);
    const { csv, filename, missing } = await this.runs.bankScheduleCsv(id, req.user!);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Missing-Bank-Details', String(missing));
    res.send(csv);
  }

  // ------------------------------------------------------------------------------------------------ payslips

  @Get('runs/:id/payslips')
  @CheckAbility(Action.Read, RUN)
  listPayslips(@Param('id') id: string, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.payslips.list(id);
  }
  @Post('runs/:id/payslips/generate')
  @HttpCode(200)
  @CheckAbility(Action.Update, RUN)
  generatePayslips(
    @Param('id') id: string,
    @Query('force') force: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    assertFinance(req.user!);
    return this.payslips.generate(id, force === 'true', req.user!);
  }
  /** The Send button: nothing is emailed until a person presses it. */
  @Post('runs/:id/payslips/send')
  @HttpCode(200)
  @CheckAbility(Action.Send, RUN)
  sendPayslips(@Param('id') id: string, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.payslips.send(id, req.user!);
  }
  @Post('payslips/:lineId/resend')
  @HttpCode(200)
  @CheckAbility(Action.Send, RUN)
  resendPayslip(@Param('lineId') lineId: string, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.payslips.resend(lineId, req.user!);
  }
  @Get('payslips/:lineId/download')
  @CheckAbility(Action.Export, RUN)
  downloadPayslip(@Param('lineId') lineId: string, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.payslips.download(lineId, req.user!);
  }

  // ------------------------------------------------------------------------------------------------ advances

  @Get('advances')
  @CheckAbility(Action.Read, EMP)
  listAdvances(@Query() q: AdvanceListDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.advances.list(q);
  }
  @Post('advances')
  @CheckAbility(Action.Create, EMP)
  createAdvance(@Body() b: CreateAdvanceDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.advances.create(b, req.user!);
  }
  @Get('advances/:id')
  @CheckAbility(Action.Read, EMP)
  getAdvance(@Param('id') id: string, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.advances.get(id);
  }
  @Post('advances/:id/approve')
  @HttpCode(200)
  @CheckAbility(Action.Update, EMP)
  approveAdvance(@Param('id') id: string, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.advances.approve(id, req.user!);
  }
  @Post('advances/:id/cancel')
  @HttpCode(200)
  @CheckAbility(Action.Update, EMP)
  cancelAdvance(@Param('id') id: string, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.advances.cancel(id, req.user!);
  }
  @Post('advances/:id/repayments')
  @CheckAbility(Action.Update, EMP)
  repay(@Param('id') id: string, @Body() b: RepayDto, @Req() req: AuthedRequest) {
    assertFinance(req.user!);
    return this.advances.repay(id, b, req.user!);
  }
}
