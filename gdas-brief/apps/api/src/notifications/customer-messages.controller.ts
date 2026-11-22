import { Body, Controller, Param, Post, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  emailDocumentSchema,
  emailReceiptSchema,
  emailStatementSchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { CustomerMessagesService } from './customer-messages.service';

class EmailReceiptDto extends createZodDto(emailReceiptSchema) {}
class EmailDocumentDto extends createZodDto(emailDocumentSchema) {}
class EmailStatementDto extends createZodDto(emailStatementSchema) {}

/**
 * Messages a person sends to a customer by pressing a button (docs/06 §Sales, §Customers and receivables). Everything is
 * queued: the request returns at once and the worker delivers, with the PDF attached.
 */
@Controller()
export class CustomerMessagesController {
  constructor(private readonly messages: CustomerMessagesService) {}

  @Post('sales/:id/receipt/email')
  @CheckAbility(Action.Update, Subject.Sale)
  receipt(@Param('id') id: string, @Body() body: EmailReceiptDto, @Req() req: AuthedRequest) {
    return this.messages.emailReceipt(req.user!, id, body);
  }

  @Post('customer-payments/:id/receipt/email')
  @CheckAbility(Action.Read, Subject.CustomerPayment)
  paymentReceipt(
    @Param('id') id: string,
    @Body() body: EmailDocumentDto,
    @Req() req: AuthedRequest,
  ) {
    return this.messages.emailPaymentReceipt(req.user!, id, body);
  }

  /** The Send button for an invoice: Operations Manager or Admin. */
  @Post('invoices/:id/send')
  @CheckAbility(Action.Update, Subject.Invoice)
  sendInvoice(@Param('id') id: string, @Body() body: EmailDocumentDto, @Req() req: AuthedRequest) {
    return this.messages.sendInvoice(req.user!, id, body);
  }

  @Post('customers/:id/statement/email')
  @CheckAbility(Action.Read, Subject.Invoice)
  statement(@Param('id') id: string, @Body() body: EmailStatementDto, @Req() req: AuthedRequest) {
    return this.messages.emailStatement(req.user!, id, body);
  }
}
