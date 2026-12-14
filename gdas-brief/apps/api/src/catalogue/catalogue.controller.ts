import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  Action,
  Subject,
  addIngredientSchema,
  createCategorySchema,
  createPackSchema,
  createProductSchema,
  deactivateProductSchema,
  lookupQuerySchema,
  produceDailyPriceSchema,
  productListQuerySchema,
  reorderSettingsSchema,
  setPriceSchema,
  updateCategorySchema,
  updatePackSchema,
  updateProductSchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { CatalogueService } from './catalogue.service';

class CreateCategoryDto extends createZodDto(createCategorySchema) {}
class UpdateCategoryDto extends createZodDto(updateCategorySchema) {}
class CreateProductDto extends createZodDto(createProductSchema) {}
class UpdateProductDto extends createZodDto(updateProductSchema) {}
class ListProductsDto extends createZodDto(productListQuerySchema) {}
class DeactivateDto extends createZodDto(deactivateProductSchema) {}
class CreatePackDto extends createZodDto(createPackSchema) {}
class UpdatePackDto extends createZodDto(updatePackSchema) {}
class SetPriceDto extends createZodDto(setPriceSchema) {}
class ProduceDailyDto extends createZodDto(produceDailyPriceSchema) {}
class ReorderDto extends createZodDto(reorderSettingsSchema) {}
class IngredientDto extends createZodDto(addIngredientSchema) {}
class LookupDto extends createZodDto(lookupQuerySchema) {}

/**
 * Everyone signed in may read the catalogue; create/edit is ADMIN and OPS_MANAGER (docs/03 section 2).
 * Money fields (selling price) are removed per role by the field filter, not here.
 */
@Controller()
export class CatalogueController {
  constructor(private readonly catalogue: CatalogueService) {}

  // categories
  @Get('categories')
  @CheckAbility(Action.Read, Subject.Category)
  async categories(@Query('includeInactive') includeInactive?: string) {
    return { items: await this.catalogue.listCategories(includeInactive === 'true') };
  }

  @Post('categories')
  @CheckAbility(Action.Create, Subject.Category)
  createCategory(@Body() body: CreateCategoryDto) {
    return this.catalogue.createCategory(body);
  }

  @Patch('categories/:id')
  @CheckAbility(Action.Update, Subject.Category)
  updateCategory(@Param('id') id: string, @Body() body: UpdateCategoryDto) {
    return this.catalogue.updateCategory(id, body);
  }

  // products
  @Get('products')
  @CheckAbility(Action.Read, Subject.Product)
  list(@Query() q: ListProductsDto) {
    return this.catalogue.listProducts(q);
  }

  @Get('products/lookup')
  @CheckAbility(Action.Read, Subject.Product)
  lookup(@Query() q: LookupDto, @Req() req: AuthedRequest) {
    return this.catalogue.lookup(req.user!, q);
  }

  @Post('products')
  @CheckAbility(Action.Create, Subject.Product)
  create(@Body() body: CreateProductDto, @Req() req: AuthedRequest) {
    return this.catalogue.createProduct(body, req.user!);
  }

  @Get('products/:id')
  @CheckAbility(Action.Read, Subject.Product)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.catalogue.getProduct(id, req.user!);
  }

  @Patch('products/:id')
  @CheckAbility(Action.Update, Subject.Product)
  update(@Param('id') id: string, @Body() body: UpdateProductDto, @Req() req: AuthedRequest) {
    return this.catalogue.updateProduct(id, body, req.user!);
  }

  @Post('products/:id/activate')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.Product)
  activate(@Param('id') id: string, @Body() body: DeactivateDto, @Req() req: AuthedRequest) {
    return this.catalogue.setProductActive(id, true, req.user!, body.reason);
  }

  @Post('products/:id/deactivate')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.Product)
  deactivate(@Param('id') id: string, @Body() body: DeactivateDto, @Req() req: AuthedRequest) {
    return this.catalogue.setProductActive(
      id,
      false,
      req.user!,
      body.reason,
      body.confirmStockWrittenOff,
    );
  }

  // packs
  @Get('products/:id/packs')
  @CheckAbility(Action.Read, Subject.Product)
  packs(@Param('id') id: string) {
    return this.catalogue.listPacks(id);
  }

  @Post('products/:id/packs')
  @CheckAbility(Action.Update, Subject.Product)
  createPack(@Param('id') id: string, @Body() body: CreatePackDto) {
    return this.catalogue.createPack(id, body);
  }

  @Patch('products/:id/packs/:packId')
  @CheckAbility(Action.Update, Subject.Product)
  updatePack(
    @Param('id') id: string,
    @Param('packId') packId: string,
    @Body() body: UpdatePackDto,
  ) {
    return this.catalogue.updatePack(id, packId, body);
  }

  // prices
  @Get('products/:id/prices')
  @CheckAbility(Action.Read, Subject.Price)
  prices(@Param('id') id: string) {
    return this.catalogue.priceHistory(id);
  }

  @Post('products/:id/prices')
  @CheckAbility(Action.Update, Subject.Price)
  setPrice(@Param('id') id: string, @Body() body: SetPriceDto, @Req() req: AuthedRequest) {
    return this.catalogue.setPrice(id, body, req.user!);
  }

  @Get('prices/produce-daily')
  @CheckAbility(Action.Read, Subject.Price)
  produceDaily() {
    return this.catalogue.produceDailyPrices();
  }

  @Post('prices/produce-daily')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.Price)
  saveProduceDaily(@Body() body: ProduceDailyDto, @Req() req: AuthedRequest) {
    return this.catalogue.saveProduceDailyPrices(body.items, req.user!);
  }

  // reorder settings
  @Get('products/:id/reorder-settings')
  @CheckAbility(Action.Read, Subject.Product)
  reorder(@Param('id') id: string) {
    return this.catalogue.getReorderSettings(id);
  }

  @Put('products/:id/reorder-settings')
  @CheckAbility(Action.Update, Subject.Product)
  putReorder(@Param('id') id: string, @Body() body: ReorderDto) {
    return this.catalogue.putReorderSettings(id, body.settings);
  }

  // ingredients (table only; the knowledge base arrives in Phase 4)
  @Get('products/:id/ingredients')
  @CheckAbility(Action.Read, Subject.Product)
  ingredients(@Param('id') id: string) {
    return this.catalogue.listIngredients(id);
  }

  @Post('products/:id/ingredients')
  @CheckAbility(Action.Update, Subject.Product)
  addIngredient(@Param('id') id: string, @Body() body: IngredientDto) {
    return this.catalogue.addIngredient(id, body.name, body.concentration);
  }

  @Delete('products/:id/ingredients/:rowId')
  @CheckAbility(Action.Update, Subject.Product)
  removeIngredient(@Param('id') id: string, @Param('rowId') rowId: string) {
    return this.catalogue.removeIngredient(id, rowId);
  }
}
