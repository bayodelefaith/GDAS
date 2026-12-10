import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  allocateHarvestSchema,
  allocationCostSchema,
  cancelFarmSaleSchema,
  createFarmSaleSchema,
  createHarvestSchema,
  farmSaleListQuerySchema,
  harvestListQuerySchema,
  priceFarmSaleSchema,
  produceRequestSchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { FieldClasses } from '../common/field-filter';
import { createZodDto } from '../common/zod';
import { CycleCostService } from './cycle-cost.service';
import { FarmSalesService } from './farm-sales.service';
import { HarvestsService } from './harvests.service';
import { OfflineCapable } from '../offline/offline-capable';

class CreateHarvestDto extends createZodDto(createHarvestSchema) {}
class HarvestListDto extends createZodDto(harvestListQuerySchema) {}
class AllocateDto extends createZodDto(allocateHarvestSchema) {}
class CostDto extends createZodDto(allocationCostSchema) {}
class CreateSaleDto extends createZodDto(createFarmSaleSchema) {}
class SaleListDto extends createZodDto(farmSaleListQuerySchema) {}
class PriceDto extends createZodDto(priceFarmSaleSchema) {}
class CancelSaleDto extends createZodDto(cancelFarmSaleSchema) {}

const F = Subject.Farm;

/**
 * Harvests, their allocations and farm sales. A farm manager sees quantities only: the cost of produce, what a sale brought in,
 * the agent's fee and transport, and a cycle's cost and profit are farm money, removed for everyone but the Admin and
 * Operations Manager.
 */
class ProduceRequestDto extends createZodDto(produceRequestSchema) {}
@Controller()
@FieldClasses({
  costPending: 'FARM_MONEY',
  value: 'FARM_MONEY',
  unitPrice: 'FARM_MONEY',
  total: 'FARM_MONEY',
  agentFee: 'FARM_MONEY',
  logisticsCost: 'FARM_MONEY',
  net: 'FARM_MONEY',
  amountPaid: 'FARM_MONEY',
  paymentMethod: 'FARM_MONEY',
  invoiceBalance: 'FARM_MONEY',
  cost: 'FARM_MONEY',
  income: 'FARM_MONEY',
  result: 'FARM_MONEY',
  productionCostPerKg: 'FARM_MONEY',
})
export class HarvestsController {
  constructor(
    private readonly harvests: HarvestsService,
    private readonly sales: FarmSalesService,
    private readonly cycleCost: CycleCostService,
  ) {}

  @Get('harvests')
  @CheckAbility(Action.Read, F)
  list(@Query() q: HarvestListDto, @Req() req: AuthedRequest) {
    return this.harvests.list(q, req.user!);
  }
  @Get('harvests/:id')
  @CheckAbility(Action.Read, F)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.harvests.get(id, req.user!);
  }
  @Get('harvests/:id/traceability')
  @CheckAbility(Action.Read, F)
  traceability(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.harvests.traceability(id, req.user!);
  }
  @OfflineCapable()
  @Post('crop-cycles/:id/harvests')
  @CheckAbility(Action.Create, F)
  create(@Param('id') id: string, @Body() b: CreateHarvestDto, @Req() req: AuthedRequest) {
    return this.harvests.create(id, b, req.user!);
  }
  /** D31: a store asks for produce not yet shared out; the Admin approves. Stores may ask, so the check is on transfers. */
  @Post('harvests/:id/requests')
  @CheckAbility(Action.Create, Subject.Transfer)
  requestProduce(@Param('id') id: string, @Body() b: ProduceRequestDto, @Req() req: AuthedRequest) {
    return this.harvests.requestProduce(id, b, req.user!);
  }
  @Post('harvests/:id/allocations')
  @CheckAbility(Action.Update, F)
  allocate(@Param('id') id: string, @Body() b: AllocateDto, @Req() req: AuthedRequest) {
    return this.harvests.allocate(id, b, req.user!);
  }
  @Patch('harvest-allocations/:id/cost')
  @CheckAbility(Action.Update, F)
  setCost(@Param('id') id: string, @Body() b: CostDto, @Req() req: AuthedRequest) {
    return this.harvests.setCost(id, b, req.user!);
  }
  @Get('crop-cycles/:id/money')
  @CheckAbility(Action.Read, F)
  money(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.cycleCost.money(id, req.user!);
  }

  @Get('farm-sales')
  @CheckAbility(Action.Read, F)
  saleList(@Query() q: SaleListDto, @Req() req: AuthedRequest) {
    return this.sales.list(q, req.user!);
  }
  @OfflineCapable()
  @Post('farm-sales')
  @CheckAbility(Action.Create, F)
  async createSale(@Body() b: CreateSaleDto, @Req() req: AuthedRequest) {
    if (!b.harvestId) return this.sales.create(b, req.user!);
    // From a harvest: a direct-sale share-out, checked against what the harvest has left (docs/13 #7).
    const h = await this.harvests.allocate(
      b.harvestId,
      {
        destination: 'DIRECT_SALE',
        qty: b.qtySold,
        date: b.date,
        ...(b.customerId ? { customerId: b.customerId } : {}),
        ...(b.buyerName ? { buyerName: b.buyerName } : {}),
        ...(b.marketDestination ? { marketDestination: b.marketDestination } : {}),
        ...(b.agentName ? { agentName: b.agentName } : {}),
      },
      req.user!,
    );
    const made = [...h.allocations].reverse().find((a) => a.destination === 'DIRECT_SALE');
    return this.sales.get(made!.farmSaleId!, req.user!);
  }
  @Get('farm-sales/:id')
  @CheckAbility(Action.Read, F)
  sale(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.sales.get(id, req.user!);
  }
  @Post('farm-sales/:id/price')
  @HttpCode(200)
  @CheckAbility(Action.Update, F)
  price(@Param('id') id: string, @Body() b: PriceDto, @Req() req: AuthedRequest) {
    return this.sales.price(id, b, req.user!);
  }
  @Post('farm-sales/:id/cancel')
  @HttpCode(200)
  @CheckAbility(Action.Update, F)
  cancelSale(@Param('id') id: string, @Body() b: CancelSaleDto, @Req() req: AuthedRequest) {
    return this.sales.cancel(id, b.reason, req.user!);
  }
}
