import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  agingQuerySchema,
  allocateExistingSchema,
  cancelInvoiceSchema,
  invoiceListQuerySchema,
  recordPaymentSchema,
  writeOffInvoiceSchema,
} from '@gdas/shared';
import { z } from 'zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { ReceivablesService } from './receivables.service';

class InvoiceListDto extends createZodDto(invoiceListQuerySchema) {}
class CancelDto extends createZodDto(cancelInvoiceSchema) {}
class WriteOffDto extends createZodDto(writeOffInvoiceSchema) {}
class RecordPaymentDto extends createZodDto(recordPaymentSchema) {}
class AllocateDto extends createZodDto(allocateExistingSchema) {}
class AgingDto extends createZodDto(agingQuerySchema) {}
class StatementDto extends createZodDto(
  z
    .object({
      from: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
      to: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
    })
    .strict(),
) {}

/**
 * Invoices, customer payments, aging and statements (docs/06 §Customers and receivables).
 * Invoices, aging and statements are for ADMIN and OPS_MANAGER (docs/03 §2). Attendants record payments at their own
 * store only (the service checks the location) and see a customer's balance through the customer record.
 */
@Controller()
export class ReceivablesController {
  constructor(private readonly receivables: ReceivablesService) {}

  @Get('invoices')
  @CheckAbility(Action.Read, Subject.Invoice)
  listInvoices(@Query() q: InvoiceListDto) {
    return this.receivables.listInvoices(q);
  }

  @Get('invoices/:id')
  @CheckAbility(Action.Read, Subject.Invoice)
  getInvoice(@Param('id') id: string) {
    return this.receivables.getInvoice(id);
  }

  @Post('invoices/:id/cancel')
  @CheckAbility(Action.Update, Subject.Invoice)
  cancel(@Param('id') id: string, @Body() body: CancelDto, @Req() req: AuthedRequest) {
    return this.receivables.cancelInvoice(id, body.reason, req.user!);
  }

  /** Write-offs are ADMIN only (docs/03 §2). */
  @Post('invoices/:id/write-off')
  @CheckAbility(Action.Approve, Subject.Credit)
  writeOff(@Param('id') id: string, @Body() body: WriteOffDto, @Req() req: AuthedRequest) {
    return this.receivables.writeOffInvoice(id, body.reason, req.user!);
  }

  @Post('customer-payments')
  @CheckAbility(Action.Create, Subject.CustomerPayment)
  recordPayment(@Body() body: RecordPaymentDto, @Req() req: AuthedRequest) {
    return this.receivables.recordPayment(body, req.user!);
  }

  @Get('customer-payments/:id')
  @CheckAbility(Action.Read, Subject.CustomerPayment)
  getPayment(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.receivables.getPayment(id, req.user!);
  }

  @Post('customer-payments/:id/allocate')
  @CheckAbility(Action.Create, Subject.CustomerPayment)
  allocate(@Param('id') id: string, @Body() body: AllocateDto, @Req() req: AuthedRequest) {
    return this.receivables.allocateExisting(id, body.allocations, req.user!);
  }

  @Get('customers/:id/payments')
  @CheckAbility(Action.Read, Subject.CustomerPayment)
  payments(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.receivables.listPayments(id, req.user!);
  }

  @Get('customers/:id/statement')
  @CheckAbility(Action.Read, Subject.Invoice)
  statement(@Param('id') id: string, @Query() q: StatementDto) {
    return this.receivables.statement(id, q.from, q.to);
  }

  @Get('receivables/aging')
  @CheckAbility(Action.Read, Subject.Invoice)
  aging(@Query() q: AgingDto) {
    return this.receivables.aging(q);
  }
}
