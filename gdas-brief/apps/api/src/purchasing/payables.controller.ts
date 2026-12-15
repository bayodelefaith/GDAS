import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  Action,
  Subject,
  cancelVendorInvoiceSchema,
  createVendorInvoiceSchema,
  createVendorPaymentSchema,
  payablesAgingQuerySchema,
  settleVendorInvoicesSchema,
  updateVendorInvoiceSchema,
  vendorInvoiceListQuerySchema,
  vendorPaymentListQuerySchema,
  vendorStatementQuerySchema,
  writeOffVendorInvoiceSchema,
  Role,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { FieldClasses } from '../common/field-filter';
import { Roles, RolesGuard } from '../common/roles.guard';
import { IdempotencyInterceptor } from '../common/idempotency';
import { createZodDto } from '../common/zod';
import { PayablesService } from './payables.service';
import { VendorInvoicesService } from './vendor-invoices.service';
import { VendorPaymentsService } from './vendor-payments.service';

class InvoiceListDto extends createZodDto(vendorInvoiceListQuerySchema) {}
class CreateInvoiceDto extends createZodDto(createVendorInvoiceSchema) {}
class UpdateInvoiceDto extends createZodDto(updateVendorInvoiceSchema) {}
class CancelInvoiceDto extends createZodDto(cancelVendorInvoiceSchema) {}
class WriteOffDto extends createZodDto(writeOffVendorInvoiceSchema) {}
class PaymentListDto extends createZodDto(vendorPaymentListQuerySchema) {}
class CreatePaymentDto extends createZodDto(createVendorPaymentSchema) {}
class SettleDto extends createZodDto(settleVendorInvoicesSchema) {}
class AgingDto extends createZodDto(payablesAgingQuerySchema) {}
class StatementDto extends createZodDto(vendorStatementQuerySchema) {}

/** Everything here is what GDAS owes: a vendor price in every sense, so the filter strips it from any role not cleared for it. */
const MONEY = {
  amount: 'VENDOR_PRICE',
  vatAmount: 'VENDOR_PRICE',
  whtAmount: 'VENDOR_PRICE',
  amountPaid: 'VENDOR_PRICE',
  writtenOffAmount: 'VENDOR_PRICE',
  balance: 'VENDOR_PRICE',
  unitPrice: 'VENDOR_PRICE',
  lineTotal: 'VENDOR_PRICE',
  unallocated: 'VENDOR_PRICE',
  appliedAmount: 'VENDOR_PRICE',
  remaining: 'VENDOR_PRICE',
} as const;

/** Vendor invoices. Admin and Operations Manager only; writing one off is Admin only. */
@Controller('vendor-invoices')
@UseGuards(RolesGuard)
@Roles(Role.ADMIN, Role.OPS_MANAGER)
@FieldClasses(MONEY)
export class VendorInvoicesController {
  constructor(private readonly invoices: VendorInvoicesService) {}

  @Get()
  @CheckAbility(Action.Read, Subject.Vendor)
  list(@Query() q: InvoiceListDto) {
    return this.invoices.list(q);
  }

  @Post()
  @CheckAbility(Action.Create, Subject.Vendor)
  create(@Body() body: CreateInvoiceDto, @Req() req: AuthedRequest) {
    return this.invoices.create(req.user!, body);
  }

  @Get(':id')
  @CheckAbility(Action.Read, Subject.Vendor)
  get(@Param('id') id: string) {
    return this.invoices.get(id);
  }

  @Patch(':id')
  @CheckAbility(Action.Update, Subject.Vendor)
  update(@Param('id') id: string, @Body() body: UpdateInvoiceDto, @Req() req: AuthedRequest) {
    return this.invoices.update(req.user!, id, body);
  }

  @Post(':id/match')
  @CheckAbility(Action.Update, Subject.Vendor)
  rematch(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.invoices.rematch(req.user!, id);
  }

  @Post(':id/cancel')
  @CheckAbility(Action.Update, Subject.Vendor)
  cancel(@Param('id') id: string, @Body() body: CancelInvoiceDto) {
    return this.invoices.cancel(id, body.reason);
  }

  /** Giving up on what is still owed. Like a customer write-off, this stays with Admin. */
  @Post(':id/write-off')
  @CheckAbility(Action.Approve, Subject.Credit)
  writeOff(@Param('id') id: string, @Body() body: WriteOffDto) {
    return this.invoices.writeOff(id, body.reason);
  }
}

/** Paying vendors, and using credit notes from returns. */
@Controller()
@UseGuards(RolesGuard)
@Roles(Role.ADMIN, Role.OPS_MANAGER)
@FieldClasses(MONEY)
export class VendorPaymentsController {
  constructor(private readonly payments: VendorPaymentsService) {}

  @Get('vendor-payments')
  @CheckAbility(Action.Read, Subject.Vendor)
  list(@Query() q: PaymentListDto) {
    return this.payments.list(q);
  }

  /** Safe to retry: the same Idempotency-Key never pays twice. */
  @Post('vendor-payments')
  @UseInterceptors(IdempotencyInterceptor)
  @CheckAbility(Action.Create, Subject.Vendor)
  create(@Body() body: CreatePaymentDto, @Req() req: AuthedRequest) {
    return this.payments.create(req.user!, body);
  }

  @Get('vendor-payments/:id')
  @CheckAbility(Action.Read, Subject.Vendor)
  get(@Param('id') id: string) {
    return this.payments.get(id);
  }

  /** Puts money that was paid on account against invoices. */
  @Post('vendor-payments/:id/allocate')
  @UseInterceptors(IdempotencyInterceptor)
  @CheckAbility(Action.Create, Subject.Vendor)
  allocate(@Param('id') id: string, @Body() body: SettleDto, @Req() req: AuthedRequest) {
    return this.payments.allocate(req.user!, id, body);
  }

  @Get('vendors/:vendorId/credit-notes')
  @CheckAbility(Action.Read, Subject.Vendor)
  creditNotes(@Param('vendorId') vendorId: string) {
    return this.payments.creditNotes(vendorId);
  }

  @Post('vendor-credit-notes/:id/apply')
  @UseInterceptors(IdempotencyInterceptor)
  @CheckAbility(Action.Create, Subject.Vendor)
  applyCredit(@Param('id') id: string, @Body() body: SettleDto, @Req() req: AuthedRequest) {
    return this.payments.applyCredit(req.user!, id, body);
  }
}

@Controller()
@UseGuards(RolesGuard)
@Roles(Role.ADMIN, Role.OPS_MANAGER)
@FieldClasses({ ...MONEY, owed: 'VENDOR_PRICE', paid: 'VENDOR_PRICE', total: 'VENDOR_PRICE' })
export class PayablesController {
  constructor(private readonly payables: PayablesService) {}

  @Get('payables/aging')
  @CheckAbility(Action.Read, Subject.Vendor)
  aging(@Query() q: AgingDto) {
    return this.payables.aging(q);
  }

  @Get('vendors/:id/statement')
  @CheckAbility(Action.Read, Subject.Vendor)
  statement(@Param('id') id: string, @Query() q: StatementDto) {
    return this.payables.statement(id, q.from, q.to);
  }
}
