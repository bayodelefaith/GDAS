import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  Action,
  Subject,
  approveVarianceSchema,
  closeShiftSchema,
  completeSaleSchema,
  createSaleSchema,
  forceCloseShiftSchema,
  heldSalesQuerySchema,
  holdLabelSchema,
  openShiftSchema,
  receiptPrintQuerySchema,
  favouritesQuerySchema,
  reprintReceiptSchema,
  setFavouritesSchema,
  requestSaleApprovalSchema,
  saleListQuerySchema,
  setSaleCustomerSchema,
  setSaleLinesSchema,
  shiftListQuerySchema,
  voidSaleSchema,
} from '@gdas/shared';
import { z } from 'zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { IdempotencyInterceptor } from '../common/idempotency';
import { FavouritesService } from './favourites.service';
import { createZodDto } from '../common/zod';
import { PdfService } from '../pdf/pdf.service';
import { SalesService } from './sales.service';
import { ShiftsService } from './shifts.service';

class OpenShiftDto extends createZodDto(openShiftSchema) {}
class CloseShiftDto extends createZodDto(closeShiftSchema) {}
class ApproveVarianceDto extends createZodDto(approveVarianceSchema) {}
class ForceCloseDto extends createZodDto(forceCloseShiftSchema) {}
class ShiftListDto extends createZodDto(shiftListQuerySchema) {}
class CurrentShiftDto extends createZodDto(
  z.object({ locationId: z.string().min(1).max(40).optional() }).strict(),
) {}
class StoreDaysDto extends createZodDto(
  z.object({ locationId: z.string().min(1).max(40) }).strict(),
) {}

class CreateSaleDto extends createZodDto(createSaleSchema) {}
class SetLinesDto extends createZodDto(setSaleLinesSchema) {}
class SetCustomerDto extends createZodDto(setSaleCustomerSchema) {}
class LabelDto extends createZodDto(holdLabelSchema) {}
class SaleApprovalDto extends createZodDto(requestSaleApprovalSchema) {}
class CompleteDto extends createZodDto(completeSaleSchema) {}
class VoidDto extends createZodDto(voidSaleSchema) {}
class SaleListDto extends createZodDto(saleListQuerySchema) {}
class HeldDto extends createZodDto(heldSalesQuerySchema) {}
class PrintDto extends createZodDto(receiptPrintQuerySchema) {}
class ReprintDto extends createZodDto(reprintReceiptSchema) {}
class FavouritesQueryDto extends createZodDto(favouritesQuerySchema) {}
class SetFavouritesDto extends createZodDto(setFavouritesSchema) {}

/** Shifts and day close (docs/06 §Sales and POS). Attendants work their own store; Ops and Admin see everything. */
@Controller('shifts')
export class ShiftsController {
  constructor(private readonly shifts: ShiftsService) {}

  @Post('open')
  @CheckAbility(Action.Create, Subject.Shift)
  open(@Body() body: OpenShiftDto, @Req() req: AuthedRequest) {
    return this.shifts.open(req.user!, body);
  }

  // "current" and "store-days" are declared before ":id" so they are not read as ids.
  @Get('current')
  @CheckAbility(Action.Read, Subject.Shift)
  current(@Query() q: CurrentShiftDto, @Req() req: AuthedRequest) {
    return this.shifts.current(req.user!, q.locationId);
  }

  @Get('store-days')
  @CheckAbility(Action.Read, Subject.Shift)
  storeDays(@Query() q: StoreDaysDto, @Req() req: AuthedRequest) {
    return this.shifts.storeDays(req.user!, q.locationId);
  }

  @Get()
  @CheckAbility(Action.Read, Subject.Shift)
  list(@Query() q: ShiftListDto, @Req() req: AuthedRequest) {
    return this.shifts.list(req.user!, q);
  }

  @Get(':id')
  @CheckAbility(Action.Read, Subject.Shift)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.shifts.get(req.user!, id);
  }

  @Post(':id/close')
  @CheckAbility(Action.Update, Subject.Shift)
  close(@Param('id') id: string, @Body() body: CloseShiftDto, @Req() req: AuthedRequest) {
    return this.shifts.close(req.user!, id, body);
  }

  @Post(':id/approve-variance')
  @CheckAbility(Action.Approve, Subject.Shift)
  approveVariance(
    @Param('id') id: string,
    @Body() body: ApproveVarianceDto,
    @Req() req: AuthedRequest,
  ) {
    return this.shifts.approveVariance(req.user!, id, body.note);
  }

  @Post(':id/force-close')
  @CheckAbility(Action.Approve, Subject.Shift)
  forceClose(@Param('id') id: string, @Body() body: ForceCloseDto, @Req() req: AuthedRequest) {
    return this.shifts.forceClose(req.user!, id, body.note);
  }
}

/** Sales and the cart (docs/06 §Sales and POS). Cost and profit fields are removed per role by the field filter. */
@Controller('sales')
export class SalesController {
  constructor(
    private readonly sales: SalesService,
    private readonly pdf: PdfService,
  ) {}

  @Post()
  @CheckAbility(Action.Create, Subject.Sale)
  create(@Body() body: CreateSaleDto, @Req() req: AuthedRequest) {
    return this.sales.create(req.user!, body);
  }

  @Get('held')
  @CheckAbility(Action.Read, Subject.Sale)
  held(@Query() q: HeldDto, @Req() req: AuthedRequest) {
    return this.sales.held(req.user!, q.locationId);
  }

  @Get()
  @CheckAbility(Action.Read, Subject.Sale)
  list(@Query() q: SaleListDto, @Req() req: AuthedRequest) {
    return this.sales.list(req.user!, q);
  }

  @Get(':id')
  @CheckAbility(Action.Read, Subject.Sale)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.sales.get(req.user!, id);
  }

  @Put(':id/lines')
  @CheckAbility(Action.Update, Subject.Sale)
  setLines(@Param('id') id: string, @Body() body: SetLinesDto, @Req() req: AuthedRequest) {
    return this.sales.setLines(req.user!, id, body);
  }

  @Post(':id/reprice')
  @CheckAbility(Action.Update, Subject.Sale)
  reprice(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.sales.reprice(req.user!, id);
  }

  @Post(':id/customer')
  @CheckAbility(Action.Update, Subject.Sale)
  setCustomer(@Param('id') id: string, @Body() body: SetCustomerDto, @Req() req: AuthedRequest) {
    return this.sales.setCustomer(req.user!, id, body.customerId);
  }

  @Patch(':id')
  @CheckAbility(Action.Update, Subject.Sale)
  label(@Param('id') id: string, @Body() body: LabelDto, @Req() req: AuthedRequest) {
    return this.sales.setLabel(req.user!, id, body.heldLabel);
  }

  @Post(':id/approvals')
  @CheckAbility(Action.Update, Subject.Sale)
  requestApproval(
    @Param('id') id: string,
    @Body() body: SaleApprovalDto,
    @Req() req: AuthedRequest,
  ) {
    return this.sales.requestApproval(req.user!, id, body);
  }

  /** Needs an Idempotency-Key: a tablet that retries on a bad connection must never sell twice. */
  @Post(':id/complete')
  @UseInterceptors(IdempotencyInterceptor)
  @CheckAbility(Action.Update, Subject.Sale)
  complete(
    @Param('id') id: string,
    @Body() body: CompleteDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    return this.sales.complete(req.user!, id, body, key);
  }

  /** The till-roll receipt (58 or 80 mm), ready the moment the sale completes. The first print is free. */
  @Get(':id/receipt-print')
  @CheckAbility(Action.Read, Subject.Sale)
  async receiptPrint(
    @Param('id') id: string,
    @Query() q: PrintDto,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const html = await this.pdf.printReceipt(req.user!, id, q.width);
    // Set only on success: a decorator would also label the JSON error of a failed print as HTML.
    res.type('html');
    return html;
  }

  /** Every copy after the first needs a reason and is logged; the copy is marked REPRINT. */
  @Post(':id/reprint')
  @CheckAbility(Action.Update, Subject.Sale)
  async reprint(
    @Param('id') id: string,
    @Body() body: ReprintDto,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const html = await this.pdf.reprintReceipt(req.user!, id, body.reason, body.width);
    res.type('html');
    return html;
  }

  /** Asks for the receipt as a PDF; poll `GET /documents/:id` until READY. */
  @Get(':id/receipt.pdf')
  @CheckAbility(Action.Read, Subject.Sale)
  receiptPdf(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.pdf.request(req.user!, { kind: 'RECEIPT', entityId: id });
  }

  @Post(':id/void')
  @CheckAbility(Action.Void, Subject.Sale)
  void(@Param('id') id: string, @Body() body: VoidDto, @Req() req: AuthedRequest) {
    return this.sales.void(req.user!, id, body.reason);
  }
}

/** The till's quick-pick grid. Selling roles read it; only the Admin changes it. */
@Controller('pos/favourites')
export class FavouritesController {
  constructor(private readonly favourites: FavouritesService) {}

  @Get()
  @CheckAbility(Action.Read, Subject.Sale)
  list(@Query() q: FavouritesQueryDto, @Req() req: AuthedRequest) {
    return this.favourites.list(req.user!, q.locationId);
  }

  @Put()
  @CheckAbility(Action.Update, Subject.Setting)
  set(@Body() body: SetFavouritesDto, @Req() req: AuthedRequest) {
    return this.favourites.set(req.user!, body);
  }
}
