import { Injectable } from '@nestjs/common';
import {
  BATCH_TRACKED_KINDS,
  type CreateProductInput,
  ErrorCode,
  Role,
  stockAlertLevel,
  type UpdateProductInput,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { type AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { locationScope } from '../authz/abilities';

type Tx = Prisma.TransactionClient;
type Db = PrismaService | Tx;

const SKU_PREFIX: Record<string, string> = {
  AGROCHEMICAL: 'AGR',
  FERTILIZER: 'FER',
  SEED: 'SEED',
  VET_DRUG: 'VET',
  VACCINE: 'VAC',
  FEED: 'FEED',
  EQUIPMENT: 'EQP',
  KIT: 'KIT',
  GROWTH_BOOSTER: 'GRB',
  PRODUCE: 'PRD',
  SERVICE: 'SVC',
  OTHER: 'OTH',
};

export const NOW_SLACK_MS = 60_000;

const dupMessage = (target: unknown): string => {
  const t = String(target ?? '');
  if (t.includes('barcode')) return 'Another product or pack already uses that barcode.';
  if (t.includes('sku')) return 'Another product already uses that SKU.';
  if (t.includes('name')) return 'That name is already in use.';
  return 'That value is already in use.';
};

export function mapUnique(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
    throw new AppError(
      ErrorCode.DUPLICATE,
      dupMessage((e.meta as { target?: unknown } | undefined)?.target),
    );
  }
  throw e;
}

/**
 * D42: the Sales Manager edits the catalogue and store selling prices, but farm produce prices stay with the Admin and
 * Operations Manager (D12, D29), and whether a product is restricted stays with them too (D24).
 */
function salesManagerLimits(
  user: Pick<AuthUser, 'role'>,
  touches: { restricted?: boolean; produce?: boolean },
): void {
  if (user.role !== Role.SALES_MANAGER) return;
  if (touches.produce)
    throw new AppError(
      ErrorCode.FORBIDDEN,
      'Farm produce prices are set by the Admin or Operations Manager.',
    );
  if (touches.restricted)
    throw new AppError(
      ErrorCode.FORBIDDEN,
      'Only the Admin or Operations Manager marks a product as restricted.',
    );
}

@Injectable()
export class CatalogueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  // ------------------------------------------------------------------ categories

  listCategories(includeInactive = false) {
    return this.prisma.category.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  async createCategory(input: { name: string; kind: string }) {
    const row = await this.prisma.category
      .create({ data: { name: input.name, kind: input.kind as never } })
      .catch(mapUnique);
    await this.audit.record({
      action: 'CATEGORY_CREATED',
      entityType: 'Category',
      entityId: row.id,
      after: row,
    });
    return row;
  }

  async updateCategory(id: string, input: { name?: string; isActive?: boolean }) {
    const before = await this.prisma.category.findUnique({ where: { id } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Category not found.');
    const after = await this.prisma.category
      .update({ where: { id }, data: input })
      .catch(mapUnique);
    await this.audit.record({
      action: 'CATEGORY_UPDATED',
      entityType: 'Category',
      entityId: id,
      before,
      after,
    });
    return after;
  }

  // ------------------------------------------------------------------ prices

  /** Current price per (product, pack): latest effectiveFrom <= asOf; ties broken by the newest row. */
  async currentPrices(productIds: string[], asOf: Date = new Date(), db: Db = this.prisma) {
    if (productIds.length === 0)
      return new Map<
        string,
        Map<string | null, { sellingPrice: Prisma.Decimal; effectiveFrom: Date }>
      >();
    const rows = await db.productPrice.findMany({
      where: { productId: { in: productIds }, effectiveFrom: { lte: asOf } },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    const out = new Map<
      string,
      Map<string | null, { sellingPrice: Prisma.Decimal; effectiveFrom: Date }>
    >();
    for (const r of rows) {
      const perProduct = out.get(r.productId) ?? new Map();
      if (!perProduct.has(r.packId))
        perProduct.set(r.packId, { sellingPrice: r.sellingPrice, effectiveFrom: r.effectiveFrom });
      out.set(r.productId, perProduct);
    }
    return out;
  }

  // ------------------------------------------------------------------ products

  private async nextSku(tx: Tx, kind: string): Promise<string> {
    const key = `sku.${kind}`;
    await tx.$executeRaw`INSERT INTO "number_sequences" ("id","key","prefix","nextValue","padding","resetPolicy","updatedAt")
      VALUES (${`seq_${key}`}, ${key}, ${SKU_PREFIX[kind] ?? 'OTH'}, 1, 6, 'NONE', now()) ON CONFLICT ("key") DO NOTHING`;
    const rows = await tx.$queryRaw<
      { id: string; prefix: string; nextValue: number }[]
    >`SELECT "id","prefix","nextValue" FROM "number_sequences" WHERE "key" = ${key} FOR UPDATE`;
    const seq = rows[0]!;
    await tx.numberSequence.update({
      where: { id: seq.id },
      data: { nextValue: seq.nextValue + 1 },
    });
    return `${seq.prefix}-${String(seq.nextValue).padStart(6, '0')}`;
  }

  private async hasMovements(productId: string, db: Db = this.prisma): Promise<boolean> {
    return (await db.stockMovement.count({ where: { productId }, take: 1 })) > 0;
  }

  /** Rules that depend on type and category (docs/modules/inventory section 1, business rules section 2). */
  normaliseFlags(
    input: {
      type: string;
      baseUom: string;
      allowDecimalQty?: boolean;
      tracksBatch?: boolean;
      tracksExpiry?: boolean;
    },
    kind: string,
  ) {
    const required = BATCH_TRACKED_KINDS.includes(kind);
    if (required && input.tracksBatch === false) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Products in this category must track batches.',
      );
    }
    if (input.type === 'PRODUCE') {
      if (input.baseUom !== 'KG')
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Produce is stocked and sold in kg.');
      if (input.allowDecimalQty === false)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Produce must allow decimal quantities.');
    }
    if (input.type === 'SERVICE' && (input.tracksBatch || input.tracksExpiry)) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'A service has no stock, so it cannot track batches or expiry.',
      );
    }
    return {
      allowDecimalQty: input.type === 'PRODUCE' ? true : (input.allowDecimalQty ?? false),
      tracksBatch: input.type === 'SERVICE' ? false : (input.tracksBatch ?? required),
      tracksExpiry: input.type === 'SERVICE' ? false : (input.tracksExpiry ?? required),
    };
  }

  private async assertBarcodeFree(
    db: Db,
    barcode: string | null | undefined,
    ignore: { productId?: string; packId?: string } = {},
  ) {
    if (!barcode) return;
    const [p, k] = await Promise.all([
      db.product.findFirst({
        where: { barcode, ...(ignore.productId ? { id: { not: ignore.productId } } : {}) },
        select: { id: true },
      }),
      db.productPack.findFirst({
        where: { barcode, ...(ignore.packId ? { id: { not: ignore.packId } } : {}) },
        select: { id: true },
      }),
    ]);
    if (p || k)
      throw new AppError(ErrorCode.DUPLICATE, 'Another product or pack already uses that barcode.');
  }

  async createProduct(input: CreateProductInput, user: AuthUser) {
    salesManagerLimits(user, {
      restricted: input.isRestricted === true,
      produce: input.type === 'PRODUCE' && input.sellingPrice !== undefined,
    });
    const category = await this.prisma.category.findUnique({ where: { id: input.categoryId } });
    if (!category || !category.isActive)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose an active category.');
    const flags = this.normaliseFlags(input, category.kind);
    const { defaultPack, sellingPrice, sku, ...rest } = input;

    const id = await this.prisma
      .$transaction(async (tx) => {
        await this.assertBarcodeFree(tx, rest.barcode);
        await this.assertBarcodeFree(tx, defaultPack?.barcode);
        const product = await tx.product.create({
          data: {
            ...rest,
            ...flags,
            sku: sku ?? (await this.nextSku(tx, category.kind)),
            createdById: user.id,
          } as Prisma.ProductUncheckedCreateInput,
        });
        let packId: string | null = null;
        if (defaultPack) {
          const pack = await tx.productPack.create({
            data: {
              productId: product.id,
              name: defaultPack.name,
              uom: defaultPack.uom,
              unitsPerPack: defaultPack.unitsPerPack,
              barcode: defaultPack.barcode ?? null,
              isSellable: true,
              isPurchasable: true,
              isDefaultSale: true,
            },
          });
          packId = pack.id;
        }
        if (sellingPrice !== undefined) {
          await tx.productPrice.create({
            data: {
              productId: product.id,
              packId,
              sellingPrice,
              effectiveFrom: new Date(),
              setById: user.id,
            },
          });
        }
        await this.audit.record(
          {
            action: 'PRODUCT_CREATED',
            entityType: 'Product',
            entityId: product.id,
            after: { ...product, defaultPack, sellingPrice },
          },
          tx,
        );
        return product.id;
      })
      .catch(mapUnique);
    return this.getProduct(id, user);
  }

  async updateProduct(id: string, input: UpdateProductInput, user?: AuthUser) {
    const { version, ...patch } = input;
    await this.prisma
      .$transaction(async (tx) => {
        const before = await tx.product.findUnique({ where: { id }, include: { category: true } });
        if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Product not found.');
        if (user)
          salesManagerLimits(user, {
            restricted:
              input.isRestricted !== undefined && input.isRestricted !== before.isRestricted,
          });
        const moved = await this.hasMovements(id, tx);

        // Fields that change what existing stock means are frozen once stock has moved.
        const frozen: [boolean, string][] = [
          [
            patch.sku !== undefined && patch.sku !== before.sku,
            'The SKU cannot change after stock has moved.',
          ],
          [
            patch.baseUom !== undefined && patch.baseUom !== before.baseUom,
            'The base unit cannot change after stock has moved.',
          ],
          [
            patch.tracksBatch !== undefined && patch.tracksBatch !== before.tracksBatch,
            'Batch tracking cannot change after stock has moved.',
          ],
          [
            patch.type !== undefined && patch.type !== before.type,
            'The product type cannot change after stock has moved.',
          ],
        ];
        if (moved)
          for (const [bad, msg] of frozen)
            if (bad) throw new AppError(ErrorCode.INVALID_STATE, msg);

        let kind = before.category.kind as string;
        if (patch.categoryId && patch.categoryId !== before.categoryId) {
          const cat = await tx.category.findUnique({ where: { id: patch.categoryId } });
          if (!cat || !cat.isActive)
            throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose an active category.');
          kind = cat.kind;
        }
        const merged = {
          type: patch.type ?? before.type,
          baseUom: patch.baseUom ?? before.baseUom,
          allowDecimalQty: patch.allowDecimalQty ?? before.allowDecimalQty,
          tracksBatch: patch.tracksBatch ?? before.tracksBatch,
          tracksExpiry: patch.tracksExpiry ?? before.tracksExpiry,
        };
        this.normaliseFlags(merged, kind);
        if (patch.barcode !== undefined)
          await this.assertBarcodeFree(tx, patch.barcode, { productId: id });

        const res = await tx.product.updateMany({
          where: { id, version },
          data: { ...patch, version: { increment: 1 } } as Prisma.ProductUpdateManyMutationInput,
        });
        if (res.count === 0)
          throw new AppError(
            ErrorCode.VERSION_CONFLICT,
            'Someone else changed this product. Reload and try again.',
          );
        const after = await tx.product.findUniqueOrThrow({ where: { id } });
        await this.audit.record(
          { action: 'PRODUCT_UPDATED', entityType: 'Product', entityId: id, before, after },
          tx,
        );
      })
      .catch(mapUnique);
    return this.getProductPlain(id);
  }

  async setProductActive(
    id: string,
    active: boolean,
    user: AuthUser,
    reason: string,
    confirmStockWrittenOff?: boolean,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.product.findUnique({ where: { id } });
      if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Product not found.');
      if (before.isActive === active)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          active ? 'The product is already active.' : 'The product is already inactive.',
        );
      if (!active) {
        const held = await tx.stockBalance.aggregate({
          where: { productId: id },
          _sum: { qtyOnHand: true },
        });
        const qty = held._sum.qtyOnHand ?? new Prisma.Decimal(0);
        // Stock on hand must be sold, moved or written off first; only an Admin may override (docs/modules/inventory section 1).
        if (qty.gt(0) && !(user.role === Role.ADMIN && confirmStockWrittenOff)) {
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'This product still has stock. Sell, transfer or write it off first.',
            { qtyOnHand: qty.toString() },
          );
        }
      }
      await tx.product.update({
        where: { id },
        data: { isActive: active, version: { increment: 1 } },
      });
      await this.audit.record(
        {
          action: active ? 'PRODUCT_ACTIVATED' : 'PRODUCT_DEACTIVATED',
          entityType: 'Product',
          entityId: id,
          before: { isActive: before.isActive },
          after: { isActive: active },
          reason,
        },
        tx,
      );
    });
    return this.getProductPlain(id);
  }

  private async getProductPlain(id: string) {
    const p = await this.prisma.product.findUnique({
      where: { id },
      include: {
        category: true,
        packs: { orderBy: { createdAt: 'asc' } },
        ingredients: { include: { activeIngredient: true } },
      },
    });
    if (!p) throw new AppError(ErrorCode.NOT_FOUND, 'Product not found.');
    const prices = (await this.currentPrices([id])).get(id);
    return this.toDto(p, prices);
  }

  async getProduct(id: string, _user: AuthUser) {
    return this.getProductPlain(id);
  }

  private toDto(
    p: Prisma.ProductGetPayload<{
      include: {
        category: true;
        packs: true;
        ingredients: { include: { activeIngredient: true } };
      };
    }>,
    prices: Map<string | null, { sellingPrice: Prisma.Decimal; effectiveFrom: Date }> | undefined,
  ) {
    const { ingredients, packs, category, ...rest } = p;
    return {
      ...rest,
      category: { id: category.id, name: category.name, kind: category.kind },
      sellingPrice: prices?.get(null)?.sellingPrice ?? null, // price per base unit
      packs: packs.map((k) => ({
        ...k,
        sellingPrice: prices?.get(k.id)?.sellingPrice ?? null,
        priceEffectiveFrom: prices?.get(k.id)?.effectiveFrom ?? null,
      })),
      ingredients: ingredients.map((i) => ({
        id: i.id,
        activeIngredientId: i.activeIngredientId,
        name: i.activeIngredient.name,
        concentration: i.concentration,
      })),
    };
  }

  async listProducts(q: {
    page: number;
    pageSize: number;
    q?: string;
    categoryId?: string;
    type?: string;
    active: string;
    sort: string;
  }) {
    const where: Prisma.ProductWhereInput = {
      ...(q.active === 'all' ? {} : { isActive: q.active === 'true' }),
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.type ? { type: q.type as never } : {}),
      ...(q.q
        ? {
            OR: [
              { name: { contains: q.q, mode: 'insensitive' } },
              { sku: { contains: q.q, mode: 'insensitive' } },
              { barcode: { contains: q.q } },
              { brand: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const orderBy: Prisma.ProductOrderByWithRelationInput =
      q.sort === '-name'
        ? { name: 'desc' }
        : q.sort === 'sku'
          ? { sku: 'asc' }
          : q.sort === '-createdAt'
            ? { createdAt: 'desc' }
            : { name: 'asc' };
    const [total, rows] = await Promise.all([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        orderBy,
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          category: true,
          packs: { orderBy: { createdAt: 'asc' } },
          ingredients: { include: { activeIngredient: true } },
        },
      }),
    ]);
    const prices = await this.currentPrices(rows.map((r) => r.id));
    return {
      items: rows.map((r) => this.toDto(r, prices.get(r.id))),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  // ------------------------------------------------------------------ packs

  async listPacks(productId: string) {
    await this.requireProduct(productId);
    const packs = await this.prisma.productPack.findMany({
      where: { productId },
      orderBy: { createdAt: 'asc' },
    });
    const prices = (await this.currentPrices([productId])).get(productId);
    return {
      items: packs.map((k) => ({ ...k, sellingPrice: prices?.get(k.id)?.sellingPrice ?? null })),
    };
  }

  private async requireProduct(id: string, db: Db = this.prisma) {
    const p = await db.product.findUnique({ where: { id } });
    if (!p) throw new AppError(ErrorCode.NOT_FOUND, 'Product not found.');
    return p;
  }

  async createPack(
    productId: string,
    input: {
      name: string;
      uom: string;
      unitsPerPack: string;
      barcode?: string | null;
      isSellable?: boolean;
      isPurchasable?: boolean;
      isDefaultSale?: boolean;
    },
  ) {
    const id = await this.prisma
      .$transaction(async (tx) => {
        const product = await this.requireProduct(productId, tx);
        if (product.type === 'SERVICE')
          throw new AppError(ErrorCode.INVALID_STATE, 'A service has no packs.');
        await this.assertBarcodeFree(tx, input.barcode);
        const hasDefault =
          (await tx.productPack.count({
            where: { productId, isDefaultSale: true, isActive: true },
          })) > 0;
        const wantsDefault = input.isDefaultSale ?? (!hasDefault && (input.isSellable ?? true));
        if (wantsDefault)
          await tx.productPack.updateMany({
            where: { productId, isDefaultSale: true },
            data: { isDefaultSale: false },
          });
        const pack = await tx.productPack.create({
          data: {
            productId,
            name: input.name,
            uom: input.uom as never,
            unitsPerPack: input.unitsPerPack,
            barcode: input.barcode ?? null,
            isSellable: input.isSellable ?? true,
            isPurchasable: input.isPurchasable ?? true,
            isDefaultSale: wantsDefault,
          },
        });
        await this.audit.record(
          { action: 'PACK_CREATED', entityType: 'ProductPack', entityId: pack.id, after: pack },
          tx,
        );
        return pack.id;
      })
      .catch(mapUnique);
    return this.prisma.productPack.findUniqueOrThrow({ where: { id } });
  }

  async updatePack(
    productId: string,
    packId: string,
    input: {
      name?: string;
      unitsPerPack?: string;
      barcode?: string | null;
      isSellable?: boolean;
      isPurchasable?: boolean;
      isDefaultSale?: boolean;
      isActive?: boolean;
    },
  ) {
    await this.prisma
      .$transaction(async (tx) => {
        const before = await tx.productPack.findFirst({ where: { id: packId, productId } });
        if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Pack not found.');
        if (
          input.unitsPerPack !== undefined &&
          !new Prisma.Decimal(input.unitsPerPack).eq(before.unitsPerPack) &&
          (await this.hasMovements(productId, tx))
        ) {
          // Stock history is in base units, but documents quote packs; changing the size would silently change what they mean.
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'The pack size cannot change after stock has moved. Add a new pack instead.',
          );
        }
        if (input.barcode !== undefined)
          await this.assertBarcodeFree(tx, input.barcode, { packId });
        if (input.isDefaultSale)
          await tx.productPack.updateMany({
            where: { productId, isDefaultSale: true, id: { not: packId } },
            data: { isDefaultSale: false },
          });
        const deactivating = input.isActive === false || input.isSellable === false;
        const after = await tx.productPack.update({
          where: { id: packId },
          data: {
            ...input,
            ...(deactivating && before.isDefaultSale ? { isDefaultSale: false } : {}),
          },
        });
        await this.audit.record(
          { action: 'PACK_UPDATED', entityType: 'ProductPack', entityId: packId, before, after },
          tx,
        );
      })
      .catch(mapUnique);
    return this.prisma.productPack.findUniqueOrThrow({ where: { id: packId } });
  }

  // ------------------------------------------------------------------ prices

  async priceHistory(productId: string) {
    await this.requireProduct(productId);
    const rows = await this.prisma.productPrice.findMany({
      where: { productId },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });
    const names = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.setById))] } },
      select: { id: true, name: true },
    });
    const nameOf = new Map(names.map((n) => [n.id, n.name]));
    const now = new Date();
    return {
      items: rows.map((r) => ({
        ...r,
        setByName: nameOf.get(r.setById) ?? null,
        isFuture: r.effectiveFrom > now,
      })),
    };
  }

  async setPrice(
    productId: string,
    input: { packId?: string | null; sellingPrice: string; effectiveFrom?: Date; reason?: string },
    user: AuthUser,
    db?: Tx,
  ) {
    const run = async (tx: Tx) => {
      const product = await this.requireProduct(productId, tx);
      salesManagerLimits(user, { produce: product.type === 'PRODUCE' });
      if (product.type === 'SERVICE' && input.packId)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'A service has no packs.');
      if (input.packId) {
        const pack = await tx.productPack.findFirst({ where: { id: input.packId, productId } });
        if (!pack)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'That pack does not belong to this product.',
          );
      }
      const effectiveFrom = input.effectiveFrom ?? new Date();
      // Past-dated prices would rewrite what earlier sales should have charged.
      if (effectiveFrom.getTime() < Date.now() - NOW_SLACK_MS)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'The price cannot take effect in the past.',
        );
      const before = (await this.currentPrices([productId], new Date(), tx))
        .get(productId)
        ?.get(input.packId ?? null);
      const row = await tx.productPrice.create({
        data: {
          productId,
          packId: input.packId ?? null,
          sellingPrice: input.sellingPrice,
          effectiveFrom,
          setById: user.id,
        },
      });
      await this.audit.record(
        {
          action: 'PRICE_CHANGED',
          entityType: 'Product',
          entityId: productId,
          before: before ? { sellingPrice: before.sellingPrice } : null,
          after: { packId: row.packId, sellingPrice: row.sellingPrice, effectiveFrom },
          reason: input.reason,
        },
        tx,
      );
      return row;
    };
    return db ? run(db) : this.prisma.$transaction(run);
  }

  /** The daily produce price screen: today's price per kg for every active produce item. */
  async produceDailyPrices() {
    const produce = await this.prisma.product.findMany({
      where: { type: 'PRODUCE', isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, sku: true, name: true },
    });
    const prices = await this.currentPrices(produce.map((p) => p.id));
    return {
      items: produce.map((p) => ({
        ...p,
        pricePerKg: prices.get(p.id)?.get(null)?.sellingPrice ?? null,
        since: prices.get(p.id)?.get(null)?.effectiveFrom ?? null,
      })),
    };
  }

  async saveProduceDailyPrices(items: { productId: string; pricePerKg: string }[], user: AuthUser) {
    salesManagerLimits(user, { produce: true });
    return this.prisma.$transaction(async (tx) => {
      const products = await tx.product.findMany({
        where: { id: { in: items.map((i) => i.productId) } },
      });
      if (products.length !== new Set(items.map((i) => i.productId)).size)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'One of the items does not exist.');
      const bad = products.find((p) => p.type !== 'PRODUCE');
      if (bad)
        throw new AppError(ErrorCode.VALIDATION_FAILED, `${bad.name} is not a produce item.`);
      const current = await this.currentPrices(
        products.map((p) => p.id),
        new Date(),
        tx,
      );
      let changed = 0;
      for (const it of items) {
        const before = current.get(it.productId)?.get(null)?.sellingPrice;
        if (before && before.eq(it.pricePerKg)) continue; // unchanged rows add no noise to the history
        await this.setPrice(
          it.productId,
          { packId: null, sellingPrice: it.pricePerKg, reason: 'Daily produce price' },
          user,
          tx,
        );
        changed += 1;
      }
      return { saved: items.length, changed };
    });
  }

  // ------------------------------------------------------------------ reorder settings

  async getReorderSettings(productId: string) {
    await this.requireProduct(productId);
    return {
      items: await this.prisma.reorderSetting.findMany({
        where: { productId },
        include: { location: { select: { id: true, code: true, name: true } } },
        orderBy: { location: { name: 'asc' } },
      }),
    };
  }

  async putReorderSettings(
    productId: string,
    settings: {
      locationId: string;
      minLevel: string;
      reorderQty?: string | null;
      coverDays?: number | null;
    }[],
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.requireProduct(productId, tx);
      const ids = settings.map((s) => s.locationId);
      if (new Set(ids).size !== ids.length)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Each location can appear only once.');
      const locations = await tx.location.findMany({
        where: { id: { in: ids }, isActive: true, NOT: { type: 'PIGGERY' } },
      });
      if (locations.length !== ids.length)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'One of the locations is not valid for stock.',
        );
      const before = await tx.reorderSetting.findMany({ where: { productId } });
      await tx.reorderSetting.deleteMany({ where: { productId, locationId: { notIn: ids } } });
      for (const s of settings) {
        await tx.reorderSetting.upsert({
          where: { productId_locationId: { productId, locationId: s.locationId } },
          update: {
            minLevel: s.minLevel,
            reorderQty: s.reorderQty ?? null,
            coverDays: s.coverDays ?? null,
          },
          create: {
            productId,
            locationId: s.locationId,
            minLevel: s.minLevel,
            reorderQty: s.reorderQty ?? null,
            coverDays: s.coverDays ?? null,
          },
        });
      }
      const after = await tx.reorderSetting.findMany({ where: { productId } });
      await this.audit.record(
        {
          action: 'REORDER_SETTINGS_CHANGED',
          entityType: 'Product',
          entityId: productId,
          before,
          after,
        },
        tx,
      );
      return { items: after };
    });
  }

  // ------------------------------------------------------------------ ingredients (table only; the knowledge base is Phase 4)

  async addIngredient(productId: string, name: string, concentration?: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.requireProduct(productId, tx);
      const ingredient = await tx.activeIngredient.upsert({
        where: { name },
        update: {},
        create: { name },
      });
      const row = await tx.productIngredient
        .create({
          data: {
            productId,
            activeIngredientId: ingredient.id,
            concentration: concentration ?? null,
          },
        })
        .catch(() => {
          throw new AppError(
            ErrorCode.DUPLICATE,
            'That ingredient is already listed for this product.',
          );
        });
      await this.audit.record(
        {
          action: 'PRODUCT_INGREDIENT_ADDED',
          entityType: 'Product',
          entityId: productId,
          after: { name, concentration },
        },
        tx,
      );
      return {
        id: row.id,
        activeIngredientId: ingredient.id,
        name,
        concentration: row.concentration,
      };
    });
  }

  async removeIngredient(productId: string, ingredientRowId: string) {
    const row = await this.prisma.productIngredient.findFirst({
      where: { id: ingredientRowId, productId },
      include: { activeIngredient: true },
    });
    if (!row) throw new AppError(ErrorCode.NOT_FOUND, 'Ingredient not found.');
    await this.prisma.productIngredient.delete({ where: { id: row.id } });
    await this.audit.record({
      action: 'PRODUCT_INGREDIENT_REMOVED',
      entityType: 'Product',
      entityId: productId,
      before: { name: row.activeIngredient.name },
    });
    return { ok: true };
  }

  async listIngredients(productId: string) {
    await this.requireProduct(productId);
    const rows = await this.prisma.productIngredient.findMany({
      where: { productId },
      include: { activeIngredient: true },
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        activeIngredientId: r.activeIngredientId,
        name: r.activeIngredient.name,
        concentration: r.concentration,
      })),
    };
  }

  // ------------------------------------------------------------------ POS lookup

  /**
   * Search by barcode (product or pack), SKU or name, with the selling price and the stock at one location.
   * Scoped roles can only ask about their own locations.
   */
  async lookup(
    user: AuthUser,
    q: { barcode?: string; q?: string; locationId?: string; categoryId?: string; browse?: 'true' },
  ) {
    const scope = locationScope(user);
    let locationId = q.locationId ?? (scope && scope.length === 1 ? scope[0] : undefined);
    if (locationId && scope && !scope.includes(locationId))
      throw new AppError(ErrorCode.FORBIDDEN, 'You cannot look up stock at that location.');
    if (!locationId && scope === null) locationId = undefined;

    let matchedPackId: string | null = null;
    let where: Prisma.ProductWhereInput;
    if (q.barcode) {
      const pack = await this.prisma.productPack.findFirst({
        where: { barcode: q.barcode },
        select: { id: true, productId: true },
      });
      matchedPackId = pack?.id ?? null;
      where = pack
        ? { id: pack.productId }
        : { OR: [{ barcode: q.barcode }, { sku: q.barcode.toUpperCase() }] };
    } else if (q.q) {
      const term = q.q;
      where = {
        OR: [
          { name: { contains: term, mode: 'insensitive' } },
          { sku: { contains: term, mode: 'insensitive' } },
          { brand: { contains: term, mode: 'insensitive' } },
          { barcode: term },
        ],
      };
    } else {
      where = {};
    }
    if (q.categoryId) where = { ...where, categoryId: q.categoryId };
    const browsing = !q.barcode && !q.q;
    const rows = await this.prisma.product.findMany({
      where: { ...where, isActive: true, sellAtStore: true },
      take: browsing ? 60 : 20,
      orderBy: { name: 'asc' },
      include: {
        category: true,
        packs: { where: { isActive: true, isSellable: true }, orderBy: { createdAt: 'asc' } },
        ingredients: { include: { activeIngredient: true } },
      },
    });
    return { items: await this.lookupRows(rows, locationId, matchedPackId) };
  }

  /** The same rows search returns (price, packs, stock here), for products picked by id, in the order given. */
  async lookupByIds(productIds: string[], locationId: string) {
    if (productIds.length === 0) return [];
    const rows = await this.prisma.product.findMany({
      where: { id: { in: productIds }, isActive: true, sellAtStore: true },
      include: {
        category: true,
        packs: { where: { isActive: true, isSellable: true }, orderBy: { createdAt: 'asc' } },
        ingredients: { include: { activeIngredient: true } },
      },
    });
    const order = new Map(productIds.map((id, i) => [id, i]));
    rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    return this.lookupRows(rows, locationId, null);
  }

  private async lookupRows(
    rows: Parameters<CatalogueService['toDto']>[0][],
    locationId: string | undefined,
    matchedPackId: string | null,
  ) {
    const prices = await this.currentPrices(rows.map((r) => r.id));
    const balances = locationId
      ? await this.prisma.stockBalance.findMany({
          where: { locationId, productId: { in: rows.map((r) => r.id) } },
        })
      : [];
    const qtyOf = new Map(balances.map((b) => [b.productId, b.qtyOnHand]));
    // What the till tile says about the stock here: how low it is, and where else there is some when there is none here.
    // Quantities only, never cost: the cashier sees stock, not value.
    const minOf = new Map<string, Prisma.Decimal>();
    const elsewhere = new Map<
      string,
      { locationId: string; locationName: string; qtyOnHand: string }[]
    >();
    let fraction = '0.5';
    if (locationId) {
      for (const s of await this.prisma.reorderSetting.findMany({
        where: { locationId, productId: { in: rows.map((r) => r.id) } },
        select: { productId: true, minLevel: true },
      }))
        minOf.set(s.productId, s.minLevel);
      try {
        fraction = String(await this.settings.getNumber('inventory.outSoonFraction'));
      } catch {
        /* not seeded: the default in docs/12 (Q29) */
      }
      const none = rows
        .filter((r) => (qtyOf.get(r.id) ?? new Prisma.Decimal(0)).lte(0))
        .map((r) => r.id);
      if (none.length > 0) {
        const others = await this.prisma.stockBalance.findMany({
          where: {
            productId: { in: none },
            locationId: { not: locationId },
            qtyOnHand: { gt: 0 },
            location: { type: 'STORE', isActive: true },
          },
          include: { location: { select: { name: true } } },
          orderBy: { qtyOnHand: 'desc' },
        });
        for (const o of others)
          elsewhere.set(o.productId, [
            ...(elsewhere.get(o.productId) ?? []),
            {
              locationId: o.locationId,
              locationName: o.location.name,
              qtyOnHand: o.qtyOnHand.toString(),
            },
          ]);
      }
    }
    return rows.map((r) => {
      const here = locationId ? (qtyOf.get(r.id) ?? new Prisma.Decimal(0)) : null;
      const min = minOf.get(r.id);
      return {
        ...this.toDto(r, prices.get(r.id)),
        matchedPackId:
          matchedPackId && r.packs.some((k) => k.id === matchedPackId) ? matchedPackId : null,
        locationId: locationId ?? null,
        qtyOnHand: here,
        stockLevel:
          here === null
            ? null
            : stockAlertLevel({
                qty: here.toString(),
                minLevel: min === undefined ? null : min.toString(),
                outSoonFraction: fraction,
              }),
        otherStores: elsewhere.get(r.id) ?? [],
      };
    });
  }
}
