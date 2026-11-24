import { Body, Controller, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  addVendorPriceSchema,
  createVendorProductSchema,
  createVendorSchema,
  updateVendorProductSchema,
  updateVendorSchema,
  vendorListQuerySchema,
  vendorProductListQuerySchema,
  vendorStatusSchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { FieldClasses } from '../common/field-filter';
import { createZodDto } from '../common/zod';
import { VendorsService } from './vendors.service';

class ListDto extends createZodDto(vendorListQuerySchema) {}
class CreateDto extends createZodDto(createVendorSchema) {}
class UpdateDto extends createZodDto(updateVendorSchema) {}
class StatusDto extends createZodDto(vendorStatusSchema) {}
class CreateProductDto extends createZodDto(createVendorProductSchema) {}
class UpdateProductDto extends createZodDto(updateVendorProductSchema) {}
class PriceDto extends createZodDto(addVendorPriceSchema) {}
class ProductListDto extends createZodDto(vendorProductListQuerySchema) {}

/** What a vendor charges is a vendor price: even if a route were opened to another role, the filter would strip it. */
const PRICES = {
  price: 'VENDOR_PRICE',
  upcomingPrice: 'VENDOR_PRICE',
  history: 'VENDOR_PRICE',
} as const;

@Controller()
@FieldClasses(PRICES)
export class VendorsController {
  constructor(private readonly vendors: VendorsService) {}

  @Get('vendors')
  @CheckAbility(Action.Read, Subject.Vendor)
  list(@Query() q: ListDto) {
    return this.vendors.list(q);
  }

  @Post('vendors')
  @CheckAbility(Action.Create, Subject.Vendor)
  create(@Body() body: CreateDto) {
    return this.vendors.create(body);
  }

  @Get('vendors/:id')
  @CheckAbility(Action.Read, Subject.Vendor)
  get(@Param('id') id: string) {
    return this.vendors.get(id);
  }

  @Patch('vendors/:id')
  @CheckAbility(Action.Update, Subject.Vendor)
  update(@Param('id') id: string, @Body() body: UpdateDto, @Req() req: AuthedRequest) {
    return this.vendors.update(id, body, req.user!);
  }

  @Post('vendors/:id/deactivate')
  @CheckAbility(Action.Update, Subject.Vendor)
  deactivate(@Param('id') id: string, @Body() body: StatusDto) {
    return this.vendors.setActive(id, false, body.reason);
  }

  @Post('vendors/:id/reactivate')
  @CheckAbility(Action.Update, Subject.Vendor)
  reactivate(@Param('id') id: string, @Body() body: StatusDto) {
    return this.vendors.setActive(id, true, body.reason);
  }

  @Get('vendors/:id/products')
  @CheckAbility(Action.Read, Subject.Vendor)
  products(@Param('id') id: string) {
    return this.vendors.productsOf(id);
  }

  @Post('vendors/:id/products')
  @CheckAbility(Action.Update, Subject.Vendor)
  addProduct(@Param('id') id: string, @Body() body: CreateProductDto, @Req() req: AuthedRequest) {
    return this.vendors.addProduct(id, body, req.user!);
  }

  @Patch('vendors/:id/products/:vpId')
  @CheckAbility(Action.Update, Subject.Vendor)
  updateProduct(
    @Param('id') id: string,
    @Param('vpId') vpId: string,
    @Body() body: UpdateProductDto,
  ) {
    return this.vendors.updateProduct(id, vpId, body);
  }

  @Post('vendors/:id/products/:vpId/prices')
  @CheckAbility(Action.Update, Subject.Vendor)
  addPrice(
    @Param('id') id: string,
    @Param('vpId') vpId: string,
    @Body() body: PriceDto,
    @Req() req: AuthedRequest,
  ) {
    return this.vendors.addPrice(id, vpId, body, req.user!);
  }

  /** Who supplies a product, across vendors: used by the product page and when a purchase order is drafted. */
  @Get('vendor-products')
  @CheckAbility(Action.Read, Subject.Vendor)
  listings(@Query() q: ProductListDto) {
    return this.vendors.listings(q);
  }
}
