import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  addSourcingSchema,
  cancelSupplyOrderSchema,
  completeSourcingSchema,
  createSupplyOrderSchema,
  createSupplySourceSchema,
  createTripSchema,
  deliverySchema,
  holdProduceSchema,
  orderPricesSchema,
  storeCostSchema,
  supplyWasteSchema,
  tripCostSchema,
  tripListQuerySchema,
  updateTripSchema,
  sourcingPriceSchema,
  sendSupplyInvoiceSchema,
  sourcePaymentListQuerySchema,
  sourcePaymentSchema,
  supplyOrderListQuerySchema,
  supplySourceListQuerySchema,
  updateSupplyOrderSchema,
  updateSupplySourceSchema,
} from '@gdas/shared';
import { z } from 'zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { FieldClasses } from '../common/field-filter';
import { createZodDto } from '../common/zod';
import { SupplyFinanceService } from './supply-finance.service';
import { SupplyLogisticsService } from './supply-logistics.service';
import { SupplyOrdersService } from './supply-orders.service';
import { SupplySourcesService } from './supply-sources.service';
import { OfflineCapable } from '../offline/offline-capable';

class CreateSourceDto extends createZodDto(createSupplySourceSchema) {}
class UpdateSourceDto extends createZodDto(updateSupplySourceSchema) {}
class SourceListDto extends createZodDto(supplySourceListQuerySchema) {}
class CreateOrderDto extends createZodDto(createSupplyOrderSchema) {}
class UpdateOrderDto extends createZodDto(updateSupplyOrderSchema) {}
class CancelOrderDto extends createZodDto(cancelSupplyOrderSchema) {}
class OrderListDto extends createZodDto(supplyOrderListQuerySchema) {}
class SourcingDto extends createZodDto(addSourcingSchema) {}
class PriceDto extends createZodDto(sourcingPriceSchema) {}
class CompleteDto extends createZodDto(completeSourcingSchema) {}
class ReasonDto extends createZodDto(
  z.object({ reason: z.string().trim().min(1).max(300) }).strict(),
) {}
class HoldDto extends createZodDto(holdProduceSchema) {}
class TripDto extends createZodDto(createTripSchema) {}
class UpdateTripDto extends createZodDto(updateTripSchema) {}
class TripCostDto extends createZodDto(tripCostSchema) {}
class TripListDto extends createZodDto(tripListQuerySchema) {}
class WasteDto extends createZodDto(supplyWasteSchema) {}
class DeliveryDto extends createZodDto(deliverySchema) {}
class PricesDto extends createZodDto(orderPricesSchema) {}
class StoreCostDto extends createZodDto(storeCostSchema) {}
class SourcePaymentDto extends createZodDto(sourcePaymentSchema) {}
class SourcePaymentListDto extends createZodDto(sourcePaymentListQuerySchema) {}
class SendInvoiceDto extends createZodDto(sendSupplyInvoiceSchema) {}
class LastPriceDto extends createZodDto(
  z.object({ productId: z.string().min(1).max(40) }).strict(),
) {}

const S = Subject.SupplyOrder;

/**
 * Supply: sources, orders and sourcing. The supply officer works in kilograms; every price, cost and total is supply money,
 * removed for everyone but the Admin and Operations Manager.
 */
@Controller()
@FieldClasses({
  purchasePricePerKg: 'SUPPLY_MONEY',
  totalPurchaseCost: 'SUPPLY_MONEY',
  purchaseCost: 'SUPPLY_MONEY',
  pricePerKg: 'SUPPLY_MONEY',
  lineTotal: 'SUPPLY_MONEY',
  paymentStatus: 'SUPPLY_MONEY',
  cost: 'SUPPLY_MONEY',
  allocatedCost: 'SUPPLY_MONEY',
  result: 'SUPPLY_MONEY',
  owed: 'SUPPLY_MONEY',
  balance: 'SUPPLY_MONEY',
  amountPaid: 'SUPPLY_MONEY',
  amount: 'SUPPLY_MONEY',
})
export class SupplyController {
  constructor(
    private readonly sources: SupplySourcesService,
    private readonly orders: SupplyOrdersService,
    private readonly logistics: SupplyLogisticsService,
    private readonly finance: SupplyFinanceService,
  ) {}

  // ---- sources

  @Get('supply-sources')
  @CheckAbility(Action.Read, S)
  sourceList(@Query() q: SourceListDto) {
    return this.sources.list(q);
  }
  @Post('supply-sources')
  @CheckAbility(Action.Create, S)
  createSource(@Body() b: CreateSourceDto, @Req() req: AuthedRequest) {
    return this.sources.create(b, req.user!);
  }
  @Get('supply-sources/:id')
  @CheckAbility(Action.Read, S)
  source(@Param('id') id: string) {
    return this.sources.get(id);
  }
  @Patch('supply-sources/:id')
  @CheckAbility(Action.Update, S)
  updateSource(@Param('id') id: string, @Body() b: UpdateSourceDto, @Req() req: AuthedRequest) {
    return this.sources.update(id, b, req.user!);
  }
  @Get('supply-sources/:id/last-price')
  @CheckAbility(Action.Read, S)
  lastPrice(@Param('id') id: string, @Query() q: LastPriceDto, @Req() req: AuthedRequest) {
    return this.sources.lastPrice(id, q.productId, req.user!);
  }

  // ---- orders

  @Get('supply-orders')
  @CheckAbility(Action.Read, S)
  list(@Query() q: OrderListDto) {
    return this.orders.list(q);
  }
  @Post('supply-orders')
  @CheckAbility(Action.Create, S)
  create(@Body() b: CreateOrderDto, @Req() req: AuthedRequest) {
    return this.orders.create(b, req.user!);
  }
  /** The figures above the supply board: quantities only, for everyone who works supply orders. */
  @Get('supply-orders/summary')
  @CheckAbility(Action.Read, S)
  summary() {
    return this.orders.summary();
  }
  @Get('supply-orders/available-from-farms')
  @CheckAbility(Action.Read, S)
  available() {
    return this.orders.availableFromFarms();
  }
  @Get('supply-orders/:id')
  @CheckAbility(Action.Read, S)
  get(@Param('id') id: string) {
    return this.orders.get(id);
  }
  @Patch('supply-orders/:id')
  @CheckAbility(Action.Update, S)
  update(@Param('id') id: string, @Body() b: UpdateOrderDto) {
    return this.orders.update(id, b);
  }
  @Post('supply-orders/:id/cancel')
  @HttpCode(200)
  @CheckAbility(Action.Update, S)
  cancel(@Param('id') id: string, @Body() b: CancelOrderDto) {
    return this.orders.cancel(id, b);
  }

  // ---- sourcing

  @OfflineCapable()
  @Post('supply-orders/:id/lines/:lineId/sourcings')
  @CheckAbility(Action.Update, S)
  addSourcing(
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() b: SourcingDto,
    @Req() req: AuthedRequest,
  ) {
    return this.orders.addSourcing(id, lineId, b, req.user!);
  }
  @Post('supply-orders/:id/complete-sourcing')
  @HttpCode(200)
  @CheckAbility(Action.Update, S)
  completeSourcing(@Param('id') id: string, @Body() b: CompleteDto) {
    return this.orders.completeSourcing(id, b.version);
  }
  @Post('supply-sourcings/:id/remove')
  @HttpCode(200)
  @CheckAbility(Action.Update, S)
  removeSourcing(@Param('id') id: string, @Body() b: ReasonDto) {
    return this.orders.removeSourcing(id, b.reason);
  }
  @Patch('supply-sourcings/:id/price')
  @CheckAbility(Action.Update, S)
  setPrice(@Param('id') id: string, @Body() b: PriceDto, @Req() req: AuthedRequest) {
    return this.orders.setPurchasePrice(id, b.purchasePricePerKg, req.user!);
  }

  // ---- prices, holding, trips, waste, delivery

  @Post('supply-orders/:id/prices')
  @HttpCode(200)
  @CheckAbility(Action.Update, S)
  prices(@Param('id') id: string, @Body() b: PricesDto, @Req() req: AuthedRequest) {
    return this.orders.setPrices(id, b, req.user!);
  }
  @OfflineCapable()
  @Post('supply-orders/:id/hold')
  @HttpCode(200)
  @CheckAbility(Action.Update, S)
  hold(@Param('id') id: string, @Body() b: HoldDto, @Req() req: AuthedRequest) {
    return this.logistics.hold(id, b, req.user!);
  }
  @OfflineCapable()
  @Post('supply-orders/:id/waste')
  @CheckAbility(Action.Update, S)
  waste(@Param('id') id: string, @Body() b: WasteDto, @Req() req: AuthedRequest) {
    return this.logistics.recordWaste(id, b, req.user!);
  }
  @OfflineCapable()
  @Post('supply-orders/:id/delivery')
  @CheckAbility(Action.Update, S)
  delivery(@Param('id') id: string, @Body() b: DeliveryDto, @Req() req: AuthedRequest) {
    return this.logistics.recordDelivery(id, b, req.user!);
  }
  @Post('supply-orders/:id/store-cost')
  @HttpCode(200)
  @CheckAbility(Action.Update, S)
  storeCost(@Param('id') id: string, @Body() b: StoreCostDto, @Req() req: AuthedRequest) {
    return this.logistics.setStoreCost(id, b, req.user!);
  }

  @Get('delivery-trips')
  @CheckAbility(Action.Read, S)
  trips(@Query() q: TripListDto) {
    return this.logistics.listTrips(q);
  }
  @OfflineCapable()
  @Post('delivery-trips')
  @CheckAbility(Action.Create, S)
  createTrip(@Body() b: TripDto, @Req() req: AuthedRequest) {
    return this.logistics.createTrip(b, req.user!);
  }
  @Get('delivery-trips/:id')
  @CheckAbility(Action.Read, S)
  trip(@Param('id') id: string) {
    return this.logistics.getTrip(id);
  }
  @Patch('delivery-trips/:id')
  @CheckAbility(Action.Update, S)
  updateTrip(@Param('id') id: string, @Body() b: UpdateTripDto) {
    return this.logistics.updateTrip(id, b);
  }
  @Post('delivery-trips/:id/cost')
  @HttpCode(200)
  @CheckAbility(Action.Update, S)
  tripCost(@Param('id') id: string, @Body() b: TripCostDto, @Req() req: AuthedRequest) {
    return this.logistics.setTripCost(id, b, req.user!);
  }

  // ---- invoice and paying the sources

  @Post('supply-orders/:id/invoice')
  @HttpCode(200)
  @CheckAbility(Action.Update, S)
  invoice(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.finance.invoice(id, req.user!);
  }
  @Post('supply-orders/:id/invoice-pdf')
  @HttpCode(200)
  @CheckAbility(Action.Update, S)
  invoicePdf(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.finance.invoicePdf(id, req.user!);
  }
  @Post('supply-orders/:id/send-invoice')
  @HttpCode(200)
  @CheckAbility(Action.Update, S)
  sendInvoice(@Param('id') id: string, @Body() b: SendInvoiceDto, @Req() req: AuthedRequest) {
    return this.finance.sendInvoice(id, b, req.user!);
  }
  @Get('supply-sources/:id/payables')
  @CheckAbility(Action.Read, S)
  payables(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.finance.payables(id, req.user!);
  }
  @Get('source-payments')
  @CheckAbility(Action.Read, S)
  payments(@Query() q: SourcePaymentListDto, @Req() req: AuthedRequest) {
    return this.finance.listPayments(q, req.user!);
  }
  @Post('source-payments')
  @CheckAbility(Action.Update, S)
  pay(@Body() b: SourcePaymentDto, @Req() req: AuthedRequest) {
    return this.finance.pay(b, req.user!);
  }
  @Get('source-payments/:id')
  @CheckAbility(Action.Read, S)
  payment(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.finance.getPayment(id, req.user!);
  }
}
