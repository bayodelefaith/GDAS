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
  approveVendorReturnSchema,
  confirmGrnCostSchema,
  createGrnSchema,
  createVendorReturnSchema,
  decideVendorReturnSchema,
  grnListQuerySchema,
  openOrdersQuerySchema,
  updateGrnSchema,
  vendorReturnListQuerySchema,
  Role,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { FieldClasses } from '../common/field-filter';
import { Roles, RolesGuard } from '../common/roles.guard';
import { IdempotencyInterceptor } from '../common/idempotency';
import { createZodDto } from '../common/zod';
import { GoodsReceiptsService } from './goods-receipts.service';
import { VendorReturnsService } from './vendor-returns.service';

class ListDto extends createZodDto(grnListQuerySchema) {}
class OpenOrdersDto extends createZodDto(openOrdersQuerySchema) {}
class CreateDto extends createZodDto(createGrnSchema) {}
class UpdateDto extends createZodDto(updateGrnSchema) {}
class CostDto extends createZodDto(confirmGrnCostSchema) {}
class ReturnListDto extends createZodDto(vendorReturnListQuerySchema) {}
class CreateReturnDto extends createZodDto(createVendorReturnSchema) {}
class ApproveReturnDto extends createZodDto(approveVendorReturnSchema) {}
class DecideReturnDto extends createZodDto(decideVendorReturnSchema) {}

/** What the goods cost is a vendor price. Storekeepers receive without ever being sent one. */
const COSTS = { unitCostPerBase: 'VENDOR_PRICE' } as const;

@Controller('goods-receipts')
@FieldClasses(COSTS)
export class GoodsReceiptsController {
  constructor(private readonly grns: GoodsReceiptsService) {}

  @Get()
  @CheckAbility(Action.Read, Subject.GoodsReceipt)
  list(@Query() q: ListDto, @Req() req: AuthedRequest) {
    return this.grns.list(req.user!, q);
  }

  /** Orders on their way to the places this person works at, so the one that has arrived can be picked. */
  @Get('open-orders')
  @CheckAbility(Action.Read, Subject.GoodsReceipt)
  openOrders(@Query() q: OpenOrdersDto, @Req() req: AuthedRequest) {
    return this.grns.openOrders(req.user!, q);
  }

  @Post()
  @CheckAbility(Action.Create, Subject.GoodsReceipt)
  create(@Body() body: CreateDto, @Req() req: AuthedRequest) {
    return this.grns.create(req.user!, body);
  }

  @Get(':id')
  @CheckAbility(Action.Read, Subject.GoodsReceipt)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.grns.get(req.user!, id);
  }

  @Patch(':id')
  @CheckAbility(Action.Update, Subject.GoodsReceipt)
  update(@Param('id') id: string, @Body() body: UpdateDto, @Req() req: AuthedRequest) {
    return this.grns.update(req.user!, id, body);
  }

  /** Puts the goods into stock. Safe to retry on a flaky connection: the same Idempotency-Key does not post twice. */
  @Post(':id/post')
  @UseInterceptors(IdempotencyInterceptor)
  @CheckAbility(Action.Update, Subject.GoodsReceipt)
  post(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.grns.post(req.user!, id);
  }

  @Post(':id/cancel')
  @CheckAbility(Action.Update, Subject.GoodsReceipt)
  cancel(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.grns.cancel(req.user!, id);
  }

  @Post(':id/confirm-cost')
  @CheckAbility(Action.Approve, Subject.GoodsReceipt)
  confirmCost(@Param('id') id: string, @Body() body: CostDto, @Req() req: AuthedRequest) {
    return this.grns.confirmCost(req.user!, id, body);
  }
}

/** Returning goods to a vendor, and the credit that follows. Admin and Operations Manager only. */
@Controller('vendor-returns')
@UseGuards(RolesGuard)
@Roles(Role.ADMIN, Role.OPS_MANAGER)
@FieldClasses({ unitCost: 'VENDOR_PRICE', creditAmount: 'VENDOR_PRICE', amount: 'VENDOR_PRICE' })
export class VendorReturnsController {
  constructor(private readonly returns: VendorReturnsService) {}

  @Get()
  @CheckAbility(Action.Read, Subject.Vendor)
  list(@Query() q: ReturnListDto) {
    return this.returns.list(q);
  }

  @Post()
  @CheckAbility(Action.Update, Subject.Vendor)
  create(@Body() body: CreateReturnDto, @Req() req: AuthedRequest) {
    return this.returns.create(req.user!, body);
  }

  @Get(':id')
  @CheckAbility(Action.Read, Subject.Vendor)
  get(@Param('id') id: string) {
    return this.returns.get(id);
  }

  @Post(':id/submit')
  @CheckAbility(Action.Update, Subject.Vendor)
  submit(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.returns.submit(req.user!, id);
  }

  @Post(':id/approve')
  @UseInterceptors(IdempotencyInterceptor)
  @CheckAbility(Action.Approve, Subject.Vendor)
  approve(@Param('id') id: string, @Body() body: ApproveReturnDto, @Req() req: AuthedRequest) {
    return this.returns.approve(req.user!, id, body);
  }

  @Post(':id/reject')
  @CheckAbility(Action.Approve, Subject.Vendor)
  reject(@Param('id') id: string, @Body() body: DecideReturnDto, @Req() req: AuthedRequest) {
    return this.returns.reject(req.user!, id, body.note);
  }

  @Post(':id/cancel')
  @CheckAbility(Action.Update, Subject.Vendor)
  cancel(@Param('id') id: string) {
    return this.returns.cancel(id);
  }
}
