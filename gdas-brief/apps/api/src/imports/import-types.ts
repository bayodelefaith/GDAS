import {
  CATEGORY_KINDS,
  PRODUCT_TYPES,
  Role,
  UOM_VALUES,
  businessDate as lagosToday,
} from '@gdas/shared';
import { CatalogueService } from '../catalogue/catalogue.service';
import { InventoryService } from '../inventory/inventory.service';
import { Prisma } from '../generated/prisma/client';
import { dupInFile, norm, run } from './import-helpers';
import { plots } from './farm-imports';
import { KB_IMPORT_TYPES } from './kb-imports';
import { vendorProducts, vendors } from './vendor-imports';

type Tx = Prisma.TransactionClient;

export interface ParsedRow {
  /** Row number in the sheet as the user sees it (header is row 1). */
  rowNumber: number;
  cells: Record<string, unknown>;
}
export interface RowIssue {
  row: number;
  column: string;
  message: string;
}
export interface ColumnSpec {
  name: string;
  required?: boolean;
  note: string;
  example: string;
}
export interface PlanOutcome<P> {
  issues: RowIssue[];
  warnings: RowIssue[];
  plan: P;
  counts: { create: number; update: number; skip: number };
}
export interface ApplyContext {
  userId: string;
  catalogue: CatalogueService;
  inventory: InventoryService;
  goLiveDate: string | null;
}
export interface ImportType<P = unknown> {
  key: string;
  label: string;
  /** Roles allowed to run this import (docs/08 section 1). */
  roles: readonly Role[];
  columns: readonly ColumnSpec[];
  plan(
    rows: ParsedRow[],
    db: Tx | import('../prisma/prisma.service').PrismaService,
    ctx: { catalogue: CatalogueService },
  ): Promise<PlanOutcome<P>>;
  apply(tx: Tx, plan: P, ctx: ApplyContext): Promise<void>;
}

const ADMIN_OPS = [Role.ADMIN, Role.OPS_MANAGER] as const;

// ------------------------------------------------------------------ categories

interface CategoryPlan {
  create: { name: string; kind: string }[];
}

const categories: ImportType<CategoryPlan> = {
  key: 'categories',
  label: 'Categories',
  roles: ADMIN_OPS,
  columns: [
    { name: 'name', required: true, note: 'Unique category name.', example: 'Agrochemicals' },
    {
      name: 'kind',
      required: true,
      note: `One of: ${CATEGORY_KINDS.join(', ')}.`,
      example: 'AGROCHEMICAL',
    },
  ],
  async plan(rows, db) {
    const existing = await db.category.findMany();
    const byName = new Map(existing.map((c) => [norm(c.name), c]));
    const counts = { create: 0, update: 0, skip: 0 };
    return run(
      rows,
      { create: [] } as CategoryPlan,
      (r, plan, seen) => {
        const name = r.str('name', { required: true, max: 80 });
        const kind = r.enum('kind', CATEGORY_KINDS, { required: true });
        if (!name || !kind || dupInFile(r, seen, norm(name), 'name')) return;
        const have = byName.get(norm(name));
        if (!have) {
          plan.create.push({ name, kind });
          counts.create += 1;
        } else if (have.kind !== kind)
          r.fail(
            'kind',
            `${have.name} already exists as ${have.kind}. The kind of an existing category cannot change.`,
          );
        else counts.skip += 1;
      },
      counts,
    );
  },
  async apply(tx, plan) {
    for (const c of plan.create)
      await tx.category.create({ data: { name: c.name, kind: c.kind as never } });
  },
};

/** A new selling price from now on. Prices are never edited, so past sales keep the price they were made at. */
const addPrice = (
  tx: Tx,
  productId: string,
  packId: string | null,
  sellingPrice: string,
  setById: string,
) =>
  tx.productPrice.create({
    data: { productId, packId, sellingPrice, effectiveFrom: new Date(), setById },
  });

// ------------------------------------------------------------------ products

type ProductData = Omit<Prisma.ProductUncheckedCreateInput, 'categoryId' | 'sku'> & {
  categoryId: string;
  sku: string;
};
interface FirstPack {
  name: string;
  uom: string;
  unitsPerPack: string;
  isDefaultSale: boolean;
}
interface ProductPlan {
  create: { data: ProductData; pack: FirstPack | null; sellingPrice: string | null }[];
  /** `data` is null when only the pack or the price changes. The price goes to the new pack, or to `pricePackId`. */
  update: {
    id: string;
    data: Prisma.ProductUncheckedUpdateInput | null;
    pack: FirstPack | null;
    pricePackId: string | null;
    sellingPrice: string | null;
  }[];
}

/** Units too small to sell one of. A price for one of these is nearly always meant for a pack. */
const MEASURED = ['ML', 'G', 'L', 'KG'];

const products: ImportType<ProductPlan> = {
  key: 'products',
  label: 'Products',
  roles: ADMIN_OPS,
  columns: [
    {
      name: 'sku',
      required: true,
      note: 'Your stock code. Unique. An existing SKU is updated: a blank cell leaves that detail as it is.',
      example: 'AGR-000001',
    },
    { name: 'name', required: true, note: 'Product name.', example: 'Insecticide X 250 ml' },
    {
      name: 'category',
      required: true,
      note: 'Name of an existing category.',
      example: 'Agrochemicals',
    },
    {
      name: 'type',
      required: true,
      note: `One of: ${PRODUCT_TYPES.join(', ')}.`,
      example: 'INPUT',
    },
    {
      name: 'baseUom',
      required: true,
      note: `Unit all stock is held in. One of: ${UOM_VALUES.join(', ')}.`,
      example: 'ML',
    },
    {
      name: 'allowDecimalQty',
      note: 'yes if quantities can have decimals (produce always does).',
      example: 'no',
    },
    { name: 'brand', note: 'Brand.', example: 'Acme' },
    { name: 'formulation', note: 'For example EC, WP.', example: 'EC' },
    { name: 'nafdacNo', note: 'NAFDAC registration number.', example: 'A7-1234' },
    {
      name: 'isRestricted',
      note: 'yes for restricted products (Admin confirms sales).',
      example: 'no',
    },
    {
      name: 'tracksBatch',
      note: 'yes/no. Required yes for agrochemicals, vet drugs, vaccines, seed and feed.',
      example: 'yes',
    },
    { name: 'tracksExpiry', note: 'yes/no.', example: 'yes' },
    { name: 'sellAtStore', note: 'yes/no. Default yes.', example: 'yes' },
    { name: 'useOnFarm', note: 'yes/no.', example: 'no' },
    { name: 'withdrawalDaysMeat', note: 'Label default, whole days.', example: '' },
    { name: 'withdrawalDaysMilk', note: 'Label default, whole days.', example: '' },
    { name: 'withdrawalDaysEggs', note: 'Label default, whole days.', example: '' },
    { name: 'sellWithinDays', note: 'Produce freshness, whole days.', example: '' },
    { name: 'barcode', note: 'Unique barcode.', example: '6001234567890' },
    {
      name: 'packName',
      note: 'The pack you sell, for example bottle. Leave blank if it has no pack. More packs go on the Packs sheet.',
      example: 'Bottle 250 ml',
    },
    {
      name: 'packUom',
      note: `What the pack is. One of: ${UOM_VALUES.join(', ')}. Blank uses PACK, or the unit above if stock is not counted in EACH.`,
      example: 'BOTTLE',
    },
    {
      name: 'unitsPerPack',
      note: 'How many of the unit above (baseUom) one pack holds. Needed for a new pack.',
      example: '250',
    },
    {
      name: 'sellingPrice',
      note: 'Price in naira for one pack, or for one baseUom if the product has no pack. Used from the moment you import. Blank leaves the price as it is.',
      example: '4500.00',
    },
    { name: 'notes', note: 'Free text.', example: '' },
  ],
  async plan(rows, db, ctx) {
    const [cats, existing] = await Promise.all([
      db.category.findMany(),
      db.product.findMany({
        where: {
          sku: {
            in: rows
              .map((r) =>
                String(r.cells['sku'] ?? '')
                  .trim()
                  .toUpperCase(),
              )
              .filter(Boolean),
          },
        },
        include: { packs: true },
      }),
    ]);
    const current = await ctx.catalogue.currentPrices(
      existing.map((p) => p.id),
      new Date(),
      db,
    );
    const catByName = new Map(cats.map((c) => [norm(c.name), c]));
    const bySku = new Map(existing.map((p) => [p.sku, p]));
    const moved = new Set(
      (
        await db.stockMovement.findMany({
          where: { productId: { in: existing.map((p) => p.id) } },
          distinct: ['productId'],
          select: { productId: true },
        })
      ).map((m) => m.productId),
    );
    const fileBarcodes = new Map<string, string>();
    const counts = { create: 0, update: 0, skip: 0 };

    const outcome = run(
      rows,
      { create: [], update: [] } as ProductPlan,
      (r, plan, seen) => {
        const sku = r.str('sku', { required: true, max: 40 })?.toUpperCase();
        const name = r.str('name', { required: true, max: 160 });
        const catName = r.str('category', { required: true });
        const type = r.enum('type', PRODUCT_TYPES, { required: true });
        const baseUom = r.enum('baseUom', UOM_VALUES, { required: true });
        const barcode = r.str('barcode', { max: 40 });
        const flags = {
          allowDecimalQty: r.bool('allowDecimalQty'),
          tracksBatch: r.bool('tracksBatch'),
          tracksExpiry: r.bool('tracksExpiry'),
        };
        const days = {
          withdrawalDaysMeat: r.int('withdrawalDaysMeat', { min: 0, max: 365 }),
          withdrawalDaysMilk: r.int('withdrawalDaysMilk', { min: 0, max: 365 }),
          withdrawalDaysEggs: r.int('withdrawalDaysEggs', { min: 0, max: 365 }),
          sellWithinDays: r.int('sellWithinDays', { min: 0, max: 365 }),
        };
        const rest = {
          brand: r.str('brand', { max: 80 }),
          formulation: r.str('formulation', { max: 80 }),
          nafdacNo: r.str('nafdacNo', { max: 40 }),
          notes: r.str('notes', { max: 1000 }),
          isRestricted: r.bool('isRestricted'),
          sellAtStore: r.bool('sellAtStore'),
          useOnFarm: r.bool('useOnFarm'),
        };
        const packName = r.str('packName', { max: 60 });
        const packUom = r.enum('packUom', UOM_VALUES);
        const unitsPerPack = r.qty('unitsPerPack', { allowZero: false });
        const sellingPrice = r.money('sellingPrice') ?? null;
        if (!sku || !name || !catName || !type || !baseUom) return;
        if (dupInFile(r, seen, sku, 'sku')) return;
        // A blank cell (or a column left out) keeps what is saved; only a new product falls back to the defaults. Otherwise a
        // sheet meant to rename a product would also clear its barcode and its restricted mark.
        const have = bySku.get(sku);
        const cat = catByName.get(norm(catName));
        if (!cat)
          return r.fail(
            'category',
            `Category "${catName}" does not exist. Import categories first.`,
          );
        if (barcode) {
          const other = fileBarcodes.get(barcode);
          if (other && other !== sku)
            return r.fail('barcode', `Barcode is already used by ${other} in this file.`);
          fileBarcodes.set(barcode, sku);
        }
        let norms;
        try {
          norms = ctx.catalogue.normaliseFlags(
            {
              type,
              baseUom,
              allowDecimalQty: flags.allowDecimalQty ?? have?.allowDecimalQty,
              tracksBatch: flags.tracksBatch ?? have?.tracksBatch,
              tracksExpiry: flags.tracksExpiry ?? have?.tracksExpiry,
            },
            cat.kind,
          );
        } catch (e) {
          return r.fail('tracksBatch', (e as Error).message);
        }
        const data = {
          name,
          categoryId: cat.id,
          type,
          baseUom,
          ...norms,
          barcode: barcode ?? have?.barcode ?? null,
          brand: rest.brand ?? have?.brand ?? null,
          formulation: rest.formulation ?? have?.formulation ?? null,
          nafdacNo: rest.nafdacNo ?? have?.nafdacNo ?? null,
          notes: rest.notes ?? have?.notes ?? null,
          isRestricted: rest.isRestricted ?? have?.isRestricted ?? false,
          sellAtStore: rest.sellAtStore ?? have?.sellAtStore ?? true,
          useOnFarm: rest.useOnFarm ?? have?.useOnFarm ?? false,
          isFeedOrVet: ['VET_DRUG', 'VACCINE', 'FEED'].includes(cat.kind),
          withdrawalDaysMeat: days.withdrawalDaysMeat ?? have?.withdrawalDaysMeat ?? null,
          withdrawalDaysMilk: days.withdrawalDaysMilk ?? have?.withdrawalDaysMilk ?? null,
          withdrawalDaysEggs: days.withdrawalDaysEggs ?? have?.withdrawalDaysEggs ?? null,
          sellWithinDays: days.sellWithinDays ?? have?.sellWithinDays ?? null,
        };
        // The pack this row names: one the product already has, or a new one. Sizes of saved packs change on the Packs sheet.
        if (!packName && (packUom || unitsPerPack))
          return r.fail('packName', 'Give the pack a name, for example bottle.');
        if (packName && type === 'SERVICE') return r.fail('packName', 'A service has no packs.');
        const named = packName && have?.packs.find((k) => norm(k.name) === norm(packName));
        if (named && unitsPerPack && !named.unitsPerPack.equals(unitsPerPack))
          return r.fail(
            'unitsPerPack',
            `${named.name} already holds ${named.unitsPerPack.toString()}. Change a pack's size on the Packs sheet.`,
          );
        let pack: FirstPack | null = null;
        if (packName && !named) {
          if (!unitsPerPack)
            return r.fail('unitsPerPack', `Say how many ${baseUom} one ${packName} holds.`);
          pack = {
            name: packName,
            uom: packUom ?? (baseUom === 'EACH' ? 'PACK' : baseUom),
            unitsPerPack,
            isDefaultSale: !have?.packs.some((k) => k.isDefaultSale),
          };
        }
        // With no pack named, the price is for the pack the product is sold in.
        const sold = have?.packs.filter((k) => k.isActive && k.isSellable) ?? [];
        const priced =
          named || sold.find((k) => k.isDefaultSale) || (sold.length === 1 ? sold[0]! : null);
        if (sellingPrice !== null && !pack && !priced) {
          if (sold.length > 1)
            return r.fail(
              'packName',
              'This product has several packs. Say which one the price is for.',
            );
          if (MEASURED.includes(baseUom) && type !== 'PRODUCE')
            r.warn(
              'sellingPrice',
              `This will be the price of one ${baseUom}, because the product has no pack. If it is the price of a bottle or bag, fill in packName and unitsPerPack.`,
            );
        }
        if (!have) {
          plan.create.push({ data: { ...data, sku } as ProductData, pack, sellingPrice });
          counts.create += 1;
          return;
        }
        const pricePackId = priced?.id ?? null;
        const saved = pack ? undefined : current.get(have.id)?.get(pricePackId)?.sellingPrice;
        const newPrice =
          sellingPrice !== null && !saved?.equals(sellingPrice) ? sellingPrice : null;
        const changed = (Object.keys(data) as (keyof typeof data)[]).filter(
          (k) =>
            String(data[k] ?? '') !== String((have as unknown as Record<string, unknown>)[k] ?? ''),
        );
        if (changed.length === 0 && !pack && newPrice === null) {
          counts.skip += 1;
          return;
        }
        const frozen = changed.filter(
          (k) => moved.has(have.id) && ['type', 'baseUom', 'tracksBatch'].includes(k),
        );
        if (frozen.length)
          return r.fail(
            frozen[0]!,
            `${sku} already has stock movements, so ${frozen.join(', ')} cannot change.`,
          );
        plan.update.push({
          id: have.id,
          data: changed.length ? (data as Prisma.ProductUncheckedUpdateInput) : null,
          pack,
          pricePackId,
          sellingPrice: newPrice,
        });
        counts.update += 1;
      },
      counts,
    );

    // Barcodes must not clash with products or packs outside this file.
    const wanted = [...fileBarcodes.keys()];
    if (wanted.length) {
      const [p, k] = await Promise.all([
        db.product.findMany({
          where: { barcode: { in: wanted } },
          select: { sku: true, barcode: true },
        }),
        db.productPack.findMany({ where: { barcode: { in: wanted } }, select: { barcode: true } }),
      ]);
      for (const row of rows) {
        const bc = String(row.cells['barcode'] ?? '').trim();
        const sku = String(row.cells['sku'] ?? '')
          .trim()
          .toUpperCase();
        if (!bc) continue;
        if (p.some((x) => x.barcode === bc && x.sku !== sku) || k.some((x) => x.barcode === bc))
          outcome.issues.push({
            row: row.rowNumber,
            column: 'barcode',
            message: 'Another product or pack already uses this barcode.',
          });
      }
    }
    return outcome;
  },
  async apply(tx, plan, ctx) {
    const packAndPrice = async (
      productId: string,
      row: { pack: FirstPack | null; sellingPrice: string | null },
      pricePackId: string | null,
    ) => {
      const made =
        row.pack &&
        (await tx.productPack.create({
          data: { productId, ...row.pack, uom: row.pack.uom as never },
        }));
      if (row.sellingPrice !== null)
        await addPrice(tx, productId, made?.id ?? pricePackId, row.sellingPrice, ctx.userId);
    };
    for (const p of plan.create) {
      const made = await tx.product.create({ data: { ...p.data, createdById: ctx.userId } });
      await packAndPrice(made.id, p, null);
    }
    for (const u of plan.update) {
      if (u.data)
        await tx.product.update({
          where: { id: u.id },
          data: { ...u.data, version: { increment: 1 } },
        });
      await packAndPrice(u.id, u, u.pricePackId);
    }
  },
};

// ------------------------------------------------------------------ packs

interface PackPlan {
  create: {
    productId: string;
    name: string;
    uom: string;
    unitsPerPack: string;
    barcode: string | null;
    isSellable: boolean;
    isPurchasable: boolean;
    isDefaultSale: boolean;
    sellingPrice: string | null;
  }[];
  update: { id: string; data: Prisma.ProductPackUpdateInput; sellingPrice: string | null }[];
}

const packs: ImportType<PackPlan> = {
  key: 'packs',
  label: 'Packs',
  roles: ADMIN_OPS,
  columns: [
    { name: 'sku', required: true, note: 'SKU of an existing product.', example: 'AGR-000001' },
    {
      name: 'packName',
      required: true,
      note: 'For example bottle, carton, 25kg bag. An existing pack is updated: a blank cell leaves that detail as it is.',
      example: 'bottle',
    },
    { name: 'uom', required: true, note: `One of: ${UOM_VALUES.join(', ')}.`, example: 'BOTTLE' },
    {
      name: 'unitsPerPack',
      required: true,
      note: 'How many base units one pack holds.',
      example: '250',
    },
    { name: 'barcode', note: 'Unique barcode of the pack.', example: '' },
    { name: 'isSellable', note: 'yes/no. Default yes.', example: 'yes' },
    { name: 'isPurchasable', note: 'yes/no. Default yes.', example: 'yes' },
    {
      name: 'isDefaultSale',
      note: 'yes for the pack sold by default. One per product.',
      example: 'yes',
    },
    {
      name: 'sellingPrice',
      note: 'Price in naira for one of this pack. Used from the moment you import. Blank leaves the price as it is.',
      example: '4500.00',
    },
  ],
  async plan(rows, db, ctx) {
    const skus = [
      ...new Set(
        rows
          .map((r) =>
            String(r.cells['sku'] ?? '')
              .trim()
              .toUpperCase(),
          )
          .filter(Boolean),
      ),
    ];
    const prods = await db.product.findMany({
      where: { sku: { in: skus } },
      include: { packs: true },
    });
    const bySku = new Map(prods.map((p) => [p.sku, p]));
    const moved = new Set(
      (
        await db.stockMovement.findMany({
          where: { productId: { in: prods.map((p) => p.id) } },
          distinct: ['productId'],
          select: { productId: true },
        })
      ).map((m) => m.productId),
    );
    const current = await ctx.catalogue.currentPrices(
      prods.map((p) => p.id),
      new Date(),
      db,
    );
    const defaults = new Map<string, string>();
    const counts = { create: 0, update: 0, skip: 0 };
    return run(
      rows,
      { create: [], update: [] } as PackPlan,
      (r, plan, seen) => {
        const sku = r.str('sku', { required: true })?.toUpperCase();
        const packName = r.str('packName', { required: true, max: 60 });
        const uom = r.enum('uom', UOM_VALUES, { required: true });
        const units = r.qty('unitsPerPack', { required: true, allowZero: false });
        const barcode = r.str('barcode', { max: 40 });
        const sellable = r.bool('isSellable');
        const purchasable = r.bool('isPurchasable');
        const isDefault = r.bool('isDefaultSale');
        const price = r.money('sellingPrice') ?? null;
        if (!sku || !packName || !uom || !units) return;
        if (dupInFile(r, seen, `${sku}|${norm(packName)}`, 'packName')) return;
        const product = bySku.get(sku);
        if (!product) return r.fail('sku', `Product ${sku} does not exist. Import products first.`);
        if (isDefault) {
          if (defaults.has(sku))
            return r.fail(
              'isDefaultSale',
              `${sku} already has a default sale pack (${defaults.get(sku)}) in this file.`,
            );
          defaults.set(sku, packName);
        }
        const have = product.packs.find((k) => norm(k.name) === norm(packName));
        const data = {
          uom,
          unitsPerPack: units,
          // As for products: blank keeps what is saved.
          barcode: barcode ?? have?.barcode ?? null,
          isSellable: sellable ?? have?.isSellable ?? true,
          isPurchasable: purchasable ?? have?.isPurchasable ?? true,
          isDefaultSale: isDefault ?? have?.isDefaultSale ?? false,
        };
        if (!have) {
          plan.create.push({
            productId: product.id,
            name: packName,
            ...data,
            sellingPrice: price,
          });
          counts.create += 1;
          return;
        }
        const saved = current.get(product.id)?.get(have.id)?.sellingPrice;
        const newPrice = price !== null && !saved?.equals(price) ? price : null;
        const same =
          newPrice === null &&
          have.uom === data.uom &&
          have.unitsPerPack.equals(data.unitsPerPack) &&
          (have.barcode ?? null) === data.barcode &&
          have.isSellable === data.isSellable &&
          have.isPurchasable === data.isPurchasable &&
          have.isDefaultSale === data.isDefaultSale;
        if (same) {
          counts.skip += 1;
          return;
        }
        if (moved.has(product.id) && !have.unitsPerPack.equals(data.unitsPerPack))
          return r.fail(
            'unitsPerPack',
            'This product already has stock movements, so the pack size cannot change. Add a new pack instead.',
          );
        // Left blank, the default mark is not written at all: another pack in this file may be taking it over.
        plan.update.push({
          id: have.id,
          data: { ...data, isDefaultSale: isDefault },
          sellingPrice: newPrice,
        });
        counts.update += 1;
      },
      counts,
    );
  },
  async apply(tx, plan, ctx) {
    for (const { sellingPrice, ...p } of plan.create) {
      if (p.isDefaultSale)
        await tx.productPack.updateMany({
          where: { productId: p.productId, isDefaultSale: true },
          data: { isDefaultSale: false },
        });
      const made = await tx.productPack.create({ data: { ...p, uom: p.uom as never } });
      if (sellingPrice !== null) await addPrice(tx, p.productId, made.id, sellingPrice, ctx.userId);
    }
    for (const u of plan.update) {
      const row = await tx.productPack.findUniqueOrThrow({ where: { id: u.id } });
      if (u.data.isDefaultSale)
        await tx.productPack.updateMany({
          where: { productId: row.productId, isDefaultSale: true, id: { not: u.id } },
          data: { isDefaultSale: false },
        });
      await tx.productPack.update({ where: { id: u.id }, data: u.data });
      if (u.sellingPrice !== null)
        await addPrice(tx, row.productId, u.id, u.sellingPrice, ctx.userId);
    }
  },
};

// ------------------------------------------------------------------ prices

interface PricePlan {
  create: { productId: string; packId: string | null; sellingPrice: string; effectiveFrom: Date }[];
  update: { id: string; sellingPrice: string }[];
}

const prices: ImportType<PricePlan> = {
  key: 'prices',
  label: 'Selling prices',
  roles: ADMIN_OPS,
  columns: [
    { name: 'sku', required: true, note: 'SKU of an existing product.', example: 'AGR-000001' },
    {
      name: 'packName',
      note: 'Pack the price is for. Leave blank for a price per base unit.',
      example: 'bottle',
    },
    { name: 'sellingPrice', required: true, note: 'Naira, numbers only.', example: '4500.00' },
    {
      name: 'effectiveFrom',
      required: true,
      note: 'YYYY-MM-DD or DD/MM/YYYY. Imports may use past dates (go-live prices).',
      example: '2026-12-01',
    },
  ],
  async plan(rows, db) {
    const skus = [
      ...new Set(
        rows
          .map((r) =>
            String(r.cells['sku'] ?? '')
              .trim()
              .toUpperCase(),
          )
          .filter(Boolean),
      ),
    ];
    const prods = await db.product.findMany({
      where: { sku: { in: skus } },
      include: { packs: true },
    });
    const bySku = new Map(prods.map((p) => [p.sku, p]));
    const existing = await db.productPrice.findMany({
      where: { productId: { in: prods.map((p) => p.id) } },
    });
    const counts = { create: 0, update: 0, skip: 0 };
    return run(
      rows,
      { create: [], update: [] } as PricePlan,
      (r, plan, seen) => {
        const sku = r.str('sku', { required: true })?.toUpperCase();
        const packName = r.str('packName', { max: 60 });
        const price = r.money('sellingPrice', { required: true });
        const from = r.date('effectiveFrom', { required: true });
        if (!sku || price === undefined || price === null || !from) return;
        if (dupInFile(r, seen, `${sku}|${norm(packName ?? '')}|${from}`, 'effectiveFrom')) return;
        const product = bySku.get(sku);
        if (!product) return r.fail('sku', `Product ${sku} does not exist. Import products first.`);
        const pack = packName ? product.packs.find((k) => norm(k.name) === norm(packName)) : null;
        if (packName && !pack)
          return r.fail('packName', `${sku} has no pack called "${packName}". Import packs first.`);
        const when = new Date(`${from}T00:00:00+01:00`);
        const have = existing.find(
          (e) =>
            e.productId === product.id &&
            (e.packId ?? null) === (pack?.id ?? null) &&
            e.effectiveFrom.getTime() === when.getTime(),
        );
        if (!have) {
          plan.create.push({
            productId: product.id,
            packId: pack?.id ?? null,
            sellingPrice: price,
            effectiveFrom: when,
          });
          counts.create += 1;
        } else if (have.sellingPrice.equals(price)) counts.skip += 1;
        else {
          plan.update.push({ id: have.id, sellingPrice: price });
          counts.update += 1;
        }
      },
      counts,
    );
  },
  async apply(tx, plan, ctx) {
    for (const p of plan.create)
      await tx.productPrice.create({ data: { ...p, setById: ctx.userId } });
    for (const u of plan.update)
      await tx.productPrice.update({
        where: { id: u.id },
        data: { sellingPrice: u.sellingPrice, setById: ctx.userId },
      });
  },
};

// ------------------------------------------------------------------ reorder

interface ReorderPlan {
  upsert: {
    productId: string;
    locationId: string;
    minLevel: string;
    reorderQty: string | null;
    coverDays: number | null;
  }[];
}

const reorder: ImportType<ReorderPlan> = {
  key: 'reorder',
  label: 'Reorder levels',
  roles: ADMIN_OPS,
  columns: [
    { name: 'sku', required: true, note: 'SKU of an existing product.', example: 'AGR-000001' },
    {
      name: 'locationCode',
      required: true,
      note: 'Code of a stock location, for example LOC-CAT.',
      example: 'LOC-CAT',
    },
    {
      name: 'minLevel',
      required: true,
      note: 'Alert when stock falls to this level, in base units.',
      example: '10',
    },
    { name: 'reorderQty', note: 'Suggested quantity to reorder, in base units.', example: '50' },
    { name: 'coverDays', note: 'Days of sales stock should cover.', example: '14' },
  ],
  async plan(rows, db) {
    const skus = [
      ...new Set(
        rows
          .map((r) =>
            String(r.cells['sku'] ?? '')
              .trim()
              .toUpperCase(),
          )
          .filter(Boolean),
      ),
    ];
    const [prods, locs] = await Promise.all([
      db.product.findMany({ where: { sku: { in: skus } } }),
      db.location.findMany({ where: { isActive: true, NOT: { type: 'PIGGERY' } } }),
    ]);
    const bySku = new Map(prods.map((p) => [p.sku, p]));
    const byCode = new Map(locs.map((l) => [l.code.toUpperCase(), l]));
    const existing = await db.reorderSetting.findMany({
      where: { productId: { in: prods.map((p) => p.id) } },
    });
    const counts = { create: 0, update: 0, skip: 0 };
    return run(
      rows,
      { upsert: [] } as ReorderPlan,
      (r, plan, seen) => {
        const sku = r.str('sku', { required: true })?.toUpperCase();
        const code = r.str('locationCode', { required: true })?.toUpperCase();
        const min = r.qty('minLevel', { required: true });
        const qty = r.qty('reorderQty');
        const cover = r.int('coverDays', { min: 0, max: 365 });
        if (!sku || !code || min === undefined || min === null) return;
        if (dupInFile(r, seen, `${sku}|${code}`, 'locationCode')) return;
        const product = bySku.get(sku);
        const loc = byCode.get(code);
        if (!product) return r.fail('sku', `Product ${sku} does not exist.`);
        if (!loc)
          return r.fail('locationCode', `Location ${code} does not exist or cannot hold stock.`);
        const have = existing.find((e) => e.productId === product.id && e.locationId === loc.id);
        const next = {
          productId: product.id,
          locationId: loc.id,
          minLevel: min,
          reorderQty: qty ?? null,
          coverDays: cover ?? null,
        };
        if (
          have &&
          have.minLevel.equals(min) &&
          (have.reorderQty?.toString() ?? null) ===
            ((qty ?? null) ? new Prisma.Decimal(qty!).toString() : null) &&
          (have.coverDays ?? null) === next.coverDays
        ) {
          counts.skip += 1;
          return;
        }
        plan.upsert.push(next);
        counts[have ? 'update' : 'create'] += 1;
      },
      counts,
    );
  },
  async apply(tx, plan) {
    for (const u of plan.upsert) {
      await tx.reorderSetting.upsert({
        where: { productId_locationId: { productId: u.productId, locationId: u.locationId } },
        update: { minLevel: u.minLevel, reorderQty: u.reorderQty, coverDays: u.coverDays },
        create: u,
      });
    }
  },
};

// ------------------------------------------------------------------ opening stock

interface OpeningPlan {
  locationId: string;
  items: {
    productId: string;
    batchNo: string | null;
    expiryDate: string | null;
    receivedDate: string | null;
    qty: string;
    unitCost: string;
  }[];
}

const openingStock: ImportType<OpeningPlan> = {
  key: 'opening-stock',
  label: 'Opening stock',
  roles: [Role.ADMIN],
  columns: [
    {
      name: 'locationCode',
      required: true,
      note: 'One import per location. For example LOC-CAT.',
      example: 'LOC-CAT',
    },
    { name: 'sku', required: true, note: 'SKU of an existing product.', example: 'AGR-000001' },
    {
      name: 'qtyBase',
      required: true,
      note: 'Quantity in base units (not packs).',
      example: '120',
    },
    {
      name: 'unitCost',
      required: true,
      note: 'Cost per base unit in naira, up to 4 decimals.',
      example: '18.0000',
    },
    { name: 'batchNo', note: 'Required for batch-tracked products.', example: 'B2026-01' },
    { name: 'expiryDate', note: 'Required for products that track expiry.', example: '2028-06-30' },
    {
      name: 'receivedDate',
      note: 'When the batch arrived. Defaults to the go-live date.',
      example: '',
    },
  ],
  async plan(rows, db) {
    const counts = { create: 0, update: 0, skip: 0 };
    const empty: OpeningPlan = { locationId: '', items: [] };
    const issues: RowIssue[] = [];
    const codes = [
      ...new Set(
        rows
          .map((r) =>
            String(r.cells['locationcode'] ?? '')
              .trim()
              .toUpperCase(),
          )
          .filter(Boolean),
      ),
    ];
    if (codes.length > 1)
      issues.push({
        row: 2,
        column: 'locationCode',
        message: `Use one location per import. This file has: ${codes.join(', ')}.`,
      });
    const loc =
      codes.length === 1
        ? await db.location.findFirst({
            where: { code: codes[0], isActive: true, NOT: { type: 'PIGGERY' } },
          })
        : null;
    if (codes.length === 1 && !loc)
      issues.push({
        row: 2,
        column: 'locationCode',
        message: `Location ${codes[0]} does not exist or cannot hold stock.`,
      });
    if (loc) {
      empty.locationId = loc.id;
      const other = await db.stockMovement.count({
        where: { locationId: loc.id, type: { not: 'OPENING' } },
      });
      if (other > 0)
        issues.push({
          row: 2,
          column: 'locationCode',
          message: `${loc.name} already has stock movements other than opening balances, so opening stock can no longer be imported.`,
        });
    }
    const skus = [
      ...new Set(
        rows
          .map((r) =>
            String(r.cells['sku'] ?? '')
              .trim()
              .toUpperCase(),
          )
          .filter(Boolean),
      ),
    ];
    const prods = await db.product.findMany({ where: { sku: { in: skus } } });
    const bySku = new Map(prods.map((p) => [p.sku, p]));
    const prior = loc
      ? await db.stockMovement.findMany({
          where: { locationId: loc.id, type: 'OPENING', productId: { in: prods.map((p) => p.id) } },
          include: { batch: { select: { batchNo: true } } },
        })
      : [];

    const outcome = run(
      rows,
      empty,
      (r, plan, seen) => {
        const sku = r.str('sku', { required: true })?.toUpperCase();
        r.str('locationCode', { required: true });
        const qty = r.qty('qtyBase', { required: true, allowZero: false });
        const cost = r.unitCost('unitCost', { required: true });
        const batchNo = r.str('batchNo', { max: 60 });
        const expiry = r.date('expiryDate');
        const received = r.date('receivedDate');
        if (!sku || !qty || cost === undefined || cost === null) return;
        const product = bySku.get(sku);
        if (!product) return r.fail('sku', `Product ${sku} does not exist. Import products first.`);
        if (product.type === 'SERVICE')
          return r.fail('sku', `${sku} is a service and has no stock.`);
        if (!product.allowDecimalQty && qty.includes('.') && Number(qty) % 1 !== 0)
          return r.fail('qtyBase', `${sku} is counted in whole units.`);
        if (product.tracksBatch && !batchNo)
          return r.fail('batchNo', `${sku} is batch tracked, so a batch number is required.`);
        if (!product.tracksBatch && batchNo)
          return r.fail('batchNo', `${sku} does not track batches. Leave the batch number blank.`);
        if (product.tracksExpiry && !expiry)
          return r.fail('expiryDate', `${sku} tracks expiry, so an expiry date is required.`);
        if (dupInFile(r, seen, `${sku}|${norm(batchNo ?? '')}`, 'sku')) return;
        const done = prior.find(
          (m) => m.productId === product.id && (m.batch?.batchNo ?? null) === (batchNo ?? null),
        );
        if (done) {
          if (done.qty.equals(qty)) counts.skip += 1;
          else
            r.fail(
              'qtyBase',
              `Opening stock for ${sku}${batchNo ? ` batch ${batchNo}` : ''} was already imported with a different quantity (${done.qty.toString()}). Opening stock cannot be changed by re-importing; use an adjustment.`,
            );
          return;
        }
        plan.items.push({
          productId: product.id,
          batchNo: batchNo ?? null,
          expiryDate: expiry ?? null,
          receivedDate: received ?? null,
          qty,
          unitCost: cost,
        });
        counts.create += 1;
      },
      counts,
    );
    outcome.issues.unshift(...issues);
    return outcome;
  },
  async apply(tx, plan, ctx) {
    const asOf = ctx.goLiveDate ?? lagosToday();
    const businessDate = new Date(`${asOf}T12:00:00+01:00`);
    await ctx.inventory.lockBalances(
      tx,
      plan.items.map((i) => ({ productId: i.productId, locationId: plan.locationId })),
    );
    for (const it of [...plan.items].sort((a, b) =>
      (a.productId + (a.batchNo ?? '')).localeCompare(b.productId + (b.batchNo ?? '')),
    )) {
      let batchId: string | undefined;
      if (it.batchNo) {
        const b = await tx.batch.upsert({
          where: { productId_batchNo: { productId: it.productId, batchNo: it.batchNo } },
          update: {},
          create: {
            productId: it.productId,
            batchNo: it.batchNo,
            expiryDate: it.expiryDate ? new Date(`${it.expiryDate}T00:00:00Z`) : null,
            receivedAt: new Date(`${it.receivedDate ?? asOf}T00:00:00Z`),
          },
        });
        batchId = b.id;
      }
      await ctx.inventory.post(tx, {
        type: 'OPENING',
        productId: it.productId,
        locationId: plan.locationId,
        batchId,
        qty: it.qty,
        unitCost: it.unitCost,
        businessDate,
        refType: 'Import',
        refId: 'opening-stock',
        createdById: ctx.userId,
      });
    }
  },
};

export const IMPORT_TYPES: Record<string, ImportType<never>> = Object.fromEntries(
  [
    categories,
    products,
    packs,
    prices,
    reorder,
    openingStock,
    vendors,
    vendorProducts,
    plots,
    ...KB_IMPORT_TYPES,
  ].map((t) => [t.key, t as unknown as ImportType<never>]),
);
