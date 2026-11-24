import { Global, Module } from '@nestjs/common';
import { GoodsReceiptsController, VendorReturnsController } from './goods-receipts.controller';
import { GoodsReceiptsService } from './goods-receipts.service';
import {
  PayablesController,
  VendorInvoicesController,
  VendorPaymentsController,
} from './payables.controller';
import { PayablesService } from './payables.service';
import { PoSendService } from './po-send.service';
import { PurchaseOrdersController, ReorderController } from './purchase-orders.controller';
import { PurchaseOrdersService } from './purchase-orders.service';
import { ReorderService } from './reorder.service';
import { VendorInvoicesService } from './vendor-invoices.service';
import { VendorPaymentsService } from './vendor-payments.service';
import { VendorReturnsService } from './vendor-returns.service';
import { VendorsController } from './vendors.controller';
import { VendorsService } from './vendors.service';

@Global()
@Module({
  controllers: [
    VendorsController,
    PurchaseOrdersController,
    ReorderController,
    GoodsReceiptsController,
    VendorReturnsController,
    VendorInvoicesController,
    VendorPaymentsController,
    PayablesController,
  ],
  providers: [
    VendorsService,
    PurchaseOrdersService,
    ReorderService,
    PoSendService,
    GoodsReceiptsService,
    VendorReturnsService,
    VendorInvoicesService,
    VendorPaymentsService,
    PayablesService,
  ],
  exports: [VendorsService, PurchaseOrdersService, GoodsReceiptsService, PayablesService],
})
export class PurchasingModule {}
