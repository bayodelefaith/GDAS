import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import {
  Action,
  Subject,
  amendPoSchema,
  attachLpoSchema,
  cancelPoSchema,
  closePoSchema,
  confirmPoSchema,
  createPoSchema,
  draftPosFromReorderSchema,
  poListQuerySchema,
  poSendPreviewQuerySchema,
  reorderListQuerySchema,
  sendPoSchema,
  setPoPricesSchema,
  updatePoSchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { FieldClasses } from '../common/field-filter';
import { IdempotencyInterceptor } from '../common/idempotency';
import { createZodDto } from '../common/zod';
import { PoSendService } from './po-send.service';
import { PurchaseOrdersService } from './purchase-orders.service';
import { ReorderService } from './reorder.service';

class ListDto extends createZodDto(poListQuerySchema) {}
class CreateDto extends createZodDto(createPoSchema) {}
class UpdateDto extends createZodDto(updatePoSchema) {}
class PricesDto extends createZodDto(setPoPricesSchema) {}
class CancelDto extends createZodDto(cancelPoSchema) {}
class CloseDto extends createZodDto(closePoSchema) {}
class ConfirmDto extends createZodDto(confirmPoSchema) {}
class AmendDto extends createZodDto(amendPoSchema) {}
class ReorderQueryDto extends createZodDto(reorderListQuerySchema) {}
class DraftDto extends createZodDto(draftPosFromReorderSchema) {}
class SendDto extends createZodDto(sendPoSchema) {}
class PreviewQueryDto extends createZodDto(poSendPreviewQuerySchema) {}
class LpoDto extends createZodDto(attachLpoSchema) {}

/**
 * What a vendor charges is a vendor price (docs/03 §4). Attendants draft orders without prices, and the filter removes
 * every price from what they are sent, whichever route it comes back on.
 */
const PRICES = {
  unitPrice: 'VENDOR_PRICE',
  lineTotal: 'VENDOR_PRICE',
  subtotal: 'VENDOR_PRICE',
  total: 'VENDOR_PRICE',
  price: 'VENDOR_PRICE',
  snapshot: 'VENDOR_PRICE',
} as const;

@Controller('purchase-orders')
@FieldClasses(PRICES)
export class PurchaseOrdersController {
  constructor(
    private readonly orders: PurchaseOrdersService,
    private readonly sender: PoSendService,
  ) {}

  @Get()
  @CheckAbility(Action.Read, Subject.PurchaseOrder)
  list(@Query() q: ListDto, @Req() req: AuthedRequest) {
    return this.orders.list(req.user!, q);
  }

  /** The figures above the list. Admin and Operations Manager only (Approve), money stripped by the field filter. */
  @Get('summary')
  @CheckAbility(Action.Approve, Subject.PurchaseOrder)
  summary(@Req() req: AuthedRequest) {
    return this.orders.summary(req.user!);
  }

  @Post()
  @CheckAbility(Action.Create, Subject.PurchaseOrder)
  create(@Body() body: CreateDto, @Req() req: AuthedRequest) {
    return this.orders.create(req.user!, body);
  }

  @Get(':id')
  @CheckAbility(Action.Read, Subject.PurchaseOrder)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.orders.get(req.user!, id);
  }

  @Get(':id/revisions')
  @CheckAbility(Action.Approve, Subject.PurchaseOrder)
  revisions(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.orders.revisions(req.user!, id);
  }

  /** What would go out if Send were pressed now: recipients, who is copied, the wording, and the PDF being made. */
  @Get(':id/send-preview')
  @CheckAbility(Action.Approve, Subject.PurchaseOrder)
  sendPreview(@Param('id') id: string, @Query() q: PreviewQueryDto, @Req() req: AuthedRequest) {
    return this.sender.preview(req.user!, id, q.mode);
  }

  /** The final, separate step: approving never sends. Safe to retry: the same Idempotency-Key does not send twice. */
  @Post(':id/send')
  @UseInterceptors(IdempotencyInterceptor)
  @CheckAbility(Action.Approve, Subject.PurchaseOrder)
  send(@Param('id') id: string, @Body() body: SendDto, @Req() req: AuthedRequest) {
    return this.sender.send(req.user!, id, body);
  }

  @Post(':id/notify-cancellation')
  @UseInterceptors(IdempotencyInterceptor)
  @CheckAbility(Action.Approve, Subject.PurchaseOrder)
  notifyCancellation(@Param('id') id: string, @Body() body: SendDto, @Req() req: AuthedRequest) {
    return this.sender.notifyCancellation(req.user!, id, body);
  }

  @Get(':id/messages')
  @CheckAbility(Action.Approve, Subject.PurchaseOrder)
  messages(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.sender.messages(req.user!, id);
  }

  @Patch(':id')
  @CheckAbility(Action.Update, Subject.PurchaseOrder)
  update(@Param('id') id: string, @Body() body: UpdateDto, @Req() req: AuthedRequest) {
    return this.orders.update(req.user!, id, body);
  }

  @Post(':id/prices')
  @CheckAbility(Action.Approve, Subject.PurchaseOrder)
  setPrices(@Param('id') id: string, @Body() body: PricesDto, @Req() req: AuthedRequest) {
    return this.orders.setPrices(req.user!, id, { prices: body.prices });
  }

  @Post(':id/fill-prices')
  @CheckAbility(Action.Approve, Subject.PurchaseOrder)
  fillPrices(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.orders.setPrices(req.user!, id, { fillFromList: true });
  }

  @Post(':id/submit')
  @CheckAbility(Action.Update, Subject.PurchaseOrder)
  submit(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.orders.submit(req.user!, id);
  }

  @Post(':id/approve')
  @CheckAbility(Action.Approve, Subject.PurchaseOrder)
  approve(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.orders.approve(req.user!, id);
  }

  @Post(':id/cancel')
  @CheckAbility(Action.Update, Subject.PurchaseOrder)
  cancel(@Param('id') id: string, @Body() body: CancelDto, @Req() req: AuthedRequest) {
    return this.orders.cancel(req.user!, id, body.reason);
  }

  @Post(':id/close')
  @CheckAbility(Action.Approve, Subject.PurchaseOrder)
  close(@Param('id') id: string, @Body() body: CloseDto, @Req() req: AuthedRequest) {
    return this.orders.close(req.user!, id, body);
  }

  @Post(':id/confirm')
  @CheckAbility(Action.Approve, Subject.PurchaseOrder)
  confirm(@Param('id') id: string, @Body() body: ConfirmDto, @Req() req: AuthedRequest) {
    return this.orders.confirm(req.user!, id, body);
  }

  /** D41: the signed LPO given to the vendor, kept on the order. */
  @Post(':id/lpo')
  @CheckAbility(Action.Approve, Subject.PurchaseOrder)
  attachLpo(@Param('id') id: string, @Body() body: LpoDto, @Req() req: AuthedRequest) {
    return this.orders.attachLpo(req.user!, id, body.fileId);
  }

  @Delete(':id/lpo/:fileId')
  @CheckAbility(Action.Approve, Subject.PurchaseOrder)
  removeLpo(@Param('id') id: string, @Param('fileId') fileId: string, @Req() req: AuthedRequest) {
    return this.orders.removeLpo(req.user!, id, fileId);
  }

  @Post(':id/amend')
  @CheckAbility(Action.Approve, Subject.PurchaseOrder)
  amend(@Param('id') id: string, @Body() body: AmendDto, @Req() req: AuthedRequest) {
    return this.orders.amend(req.user!, id, body);
  }
}

/** Items at or below their minimum, with a suggested quantity; and the button that drafts orders from them. */
@Controller('inventory/reorder-list')
@FieldClasses(PRICES)
export class ReorderController {
  constructor(private readonly reorder: ReorderService) {}

  @Get()
  @CheckAbility(Action.Read, Subject.Stock)
  list(@Query() q: ReorderQueryDto, @Req() req: AuthedRequest) {
    return this.reorder.list(req.user!, q);
  }

  @Post('draft-pos')
  @CheckAbility(Action.Create, Subject.PurchaseOrder)
  draft(@Body() body: DraftDto, @Req() req: AuthedRequest) {
    return this.reorder.draftOrders(req.user!, body);
  }
}
