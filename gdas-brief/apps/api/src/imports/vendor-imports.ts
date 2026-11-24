import { CATEGORY_KINDS, Role, normalizePhone } from '@gdas/shared';
import type { ImportType } from './import-types';
import { dupInFile, norm, run } from './import-helpers';

/**
 * Vendor imports (Phase 3). Bank details are deliberately not importable: a spreadsheet of account numbers is exactly the
 * thing that gets emailed around, so they are entered on the vendor's page, where changes are audited and an Admin is told.
 */

const ADMIN_OPS = [Role.ADMIN, Role.OPS_MANAGER] as const;

type KindName = (typeof CATEGORY_KINDS)[number];
interface VendorPlan {
  create: {
    name: string;
    contactPerson: string | null;
    phones: string[];
    emails: string[];
    address: string | null;
    categoryKinds: KindName[];
    paymentTermsDays: number;
    paymentTermsText: string | null;
    taxId: string | null;
    notes: string | null;
  }[];
  update: { id: string; data: Record<string, unknown> }[];
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const splitList = (v: string | undefined): string[] =>
  (v ?? '')
    .split(/[;,]/)
    .map((x) => x.trim())
    .filter(Boolean);

export const vendors: ImportType<VendorPlan> = {
  key: 'vendors',
  label: 'Vendors',
  roles: ADMIN_OPS,
  columns: [
    {
      name: 'name',
      required: true,
      note: 'The vendor’s name. An existing vendor with the same name is updated.',
      example: 'Agro Supplies Ltd',
    },
    { name: 'contactPerson', note: 'Who to speak to.', example: 'Mr Okoro' },
    {
      name: 'phones',
      note: 'One or more, separated by semicolons. The first is the one orders are sent to.',
      example: '08031234567; 08051234567',
    },
    {
      name: 'emails',
      note: 'One or more, separated by semicolons. The first is the one orders are sent to.',
      example: 'orders@agrosupplies.example',
    },
    { name: 'address', note: 'Street and town.', example: '12 Market Road, Ibadan' },
    {
      name: 'categoryKinds',
      note: `What they sell, separated by semicolons. Choose from: ${CATEGORY_KINDS.join(', ')}.`,
      example: 'AGROCHEMICAL; FERTILIZER',
    },
    {
      name: 'paymentTermsDays',
      note: 'Days allowed to pay. 0 means pay on delivery.',
      example: '30',
    },
    { name: 'paymentTermsText', note: 'Terms in words.', example: '30 days from invoice' },
    { name: 'taxId', note: 'Tax number, if you have it.', example: '12345678-0001' },
    {
      name: 'notes',
      note: 'Anything else worth knowing. Bank details are not imported: enter them on the vendor’s page.',
      example: 'Delivers on Tuesdays',
    },
  ],
  async plan(rows, db) {
    const existing = await db.vendor.findMany();
    const byName = new Map(existing.map((v) => [norm(v.name), v]));
    const counts = { create: 0, update: 0, skip: 0 };
    return run(
      rows,
      { create: [], update: [] } as VendorPlan,
      (r, plan, seen) => {
        const name = r.str('name', { required: true, max: 120 });
        if (!name) return;
        if (dupInFile(r, seen, norm(name), 'name')) return;
        const phones = splitList(r.str('phones'));
        const emails = splitList(r.str('emails'));
        const kinds = splitList(r.str('categoryKinds')).map((k) => k.toUpperCase());
        const contactPerson = r.str('contactPerson', { max: 120 }) ?? null;
        const address = r.str('address', { max: 300 }) ?? null;
        const terms = r.int('paymentTermsDays', { min: 0, max: 365 });
        const termsText = r.str('paymentTermsText', { max: 200 }) ?? null;
        const taxId = r.str('taxId', { max: 60 }) ?? null;
        const notes = r.str('notes', { max: 1000 }) ?? null;
        const goodPhones: string[] = [];
        for (const ph of phones) {
          const n = normalizePhone(ph);
          if (!n) r.fail('phones', `"${ph}" is not a valid phone number.`);
          else goodPhones.push(n);
        }
        for (const e of emails)
          if (!EMAIL.test(e)) r.fail('emails', `"${e}" is not a valid email address.`);
        for (const k of kinds)
          if (!(CATEGORY_KINDS as readonly string[]).includes(k))
            r.fail(
              'categoryKinds',
              `"${k}" is not a kind of product. Use: ${CATEGORY_KINDS.join(', ')}.`,
            );
        const fields = {
          contactPerson,
          phones: goodPhones,
          emails: emails.map((e) => e.toLowerCase()),
          address,
          categoryKinds: kinds as KindName[],
          paymentTermsDays: terms ?? 0,
          paymentTermsText: termsText,
          taxId,
          notes,
        };
        const have = byName.get(norm(name));
        if (!have) {
          plan.create.push({ name, ...fields });
          counts.create += 1;
        } else {
          plan.update.push({ id: have.id, data: fields });
          counts.update += 1;
        }
      },
      counts,
    );
  },
  async apply(tx, plan) {
    for (const c of plan.create) await tx.vendor.create({ data: c });
    for (const u of plan.update)
      await tx.vendor.update({
        where: { id: u.id },
        data: { ...u.data, version: { increment: 1 } },
      });
  },
};

interface VendorProductPlan {
  create: {
    vendorId: string;
    productId: string;
    packId: string;
    leadTimeDays: number | null;
    minOrderQty: string | null;
    isPreferred: boolean;
    rank: number;
    price: string;
    effectiveFrom: Date;
  }[];
  /** A listing that already exists: its details, and a new price when it differs. */
  update: {
    id: string;
    productId: string;
    vendorId: string;
    leadTimeDays: number | null;
    minOrderQty: string | null;
    isPreferred: boolean;
    rank: number;
    price: { value: string; effectiveFrom: Date } | null;
  }[];
}

export const vendorProducts: ImportType<VendorProductPlan> = {
  key: 'vendor-products',
  label: 'Vendor products and prices',
  roles: ADMIN_OPS,
  columns: [
    {
      name: 'vendorName',
      required: true,
      note: 'An existing vendor. Import vendors first.',
      example: 'Agro Supplies Ltd',
    },
    { name: 'sku', required: true, note: 'SKU of an existing product.', example: 'AGR-000001' },
    {
      name: 'packName',
      required: true,
      note: 'The pack you buy it in. It must be marked as purchasable.',
      example: 'carton',
    },
    { name: 'price', required: true, note: 'Naira per pack, numbers only.', example: '108000.00' },
    {
      name: 'effectiveFrom',
      required: true,
      note: 'YYYY-MM-DD or DD/MM/YYYY. Imports may use past dates.',
      example: '2026-12-01',
    },
    { name: 'leadTimeDays', note: 'Days from order to delivery.', example: '7' },
    { name: 'minOrderQty', note: 'Smallest order, in packs.', example: '2' },
    {
      name: 'isPreferred',
      note: 'yes or no. Only one vendor and pack can be preferred for a product; the last one in the file wins.',
      example: 'yes',
    },
    { name: 'rank', note: '1 is the first choice, 2 the next, and so on.', example: '1' },
  ],
  async plan(rows, db) {
    const vendorRows = await db.vendor.findMany({ where: { isActive: true } });
    const vendorByName = new Map(vendorRows.map((v) => [norm(v.name), v]));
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
    const listings = await db.vendorProduct.findMany({
      where: {
        vendorId: { in: vendorRows.map((v) => v.id) },
        productId: { in: prods.map((p) => p.id) },
      },
      include: { prices: true },
    });
    const counts = { create: 0, update: 0, skip: 0 };
    return run(
      rows,
      { create: [], update: [] } as VendorProductPlan,
      (r, plan, seen) => {
        const vname = r.str('vendorName', { required: true, max: 120 });
        const sku = r.str('sku', { required: true })?.toUpperCase();
        const packName = r.str('packName', { required: true, max: 60 });
        const price = r.money('price', { required: true });
        const from = r.date('effectiveFrom', { required: true });
        const lead = r.int('leadTimeDays', { min: 0, max: 365 });
        const moq = r.qty('minOrderQty');
        const preferred = r.bool('isPreferred');
        const rank = r.int('rank', { min: 1, max: 99 });
        if (!vname || !sku || !packName || price === undefined || price === null || !from) return;
        if (dupInFile(r, seen, `${norm(vname)}|${sku}|${norm(packName)}|${from}`, 'sku')) return;
        if (Number(price) <= 0) return r.fail('price', 'A price must be more than zero.');
        const vendor = vendorByName.get(norm(vname));
        if (!vendor)
          return r.fail(
            'vendorName',
            `There is no active vendor called "${vname}". Import vendors first.`,
          );
        const product = bySku.get(sku);
        if (!product) return r.fail('sku', `Product ${sku} does not exist. Import products first.`);
        const pack = product.packs.find((k) => norm(k.name) === norm(packName));
        if (!pack)
          return r.fail('packName', `${sku} has no pack called "${packName}". Import packs first.`);
        if (!pack.isPurchasable)
          return r.fail('packName', `${packName} is not marked as a pack you can buy.`);
        const when = new Date(`${from}T00:00:00Z`);
        const have = listings.find(
          (l) => l.vendorId === vendor.id && l.productId === product.id && l.packId === pack.id,
        );
        const details = {
          leadTimeDays: lead ?? null,
          minOrderQty: moq === undefined || moq === null ? null : moq,
          isPreferred: preferred ?? false,
          rank: rank ?? 1,
        };
        if (!have) {
          plan.create.push({
            vendorId: vendor.id,
            productId: product.id,
            packId: pack.id,
            ...details,
            price,
            effectiveFrom: when,
          });
          counts.create += 1;
        } else {
          const same = have.prices.find((p) => p.effectiveFrom.getTime() === when.getTime());
          plan.update.push({
            id: have.id,
            productId: product.id,
            vendorId: vendor.id,
            ...details,
            price:
              same && same.price.toString() === Number(price).toFixed(2)
                ? null
                : { value: price, effectiveFrom: when },
          });
          counts.update += 1;
        }
      },
      counts,
    );
  },
  async apply(tx, plan, ctx) {
    const prefer = async (id: string, vendorId: string, productId: string) => {
      await tx.vendorProduct.updateMany({
        where: { productId, isPreferred: true, id: { not: id } },
        data: { isPreferred: false },
      });
      await tx.vendorProduct.update({ where: { id }, data: { isPreferred: true } });
      await tx.product.update({ where: { id: productId }, data: { preferredVendorId: vendorId } });
    };
    for (const c of plan.create) {
      const { price, effectiveFrom, isPreferred, ...rest } = c;
      const vp = await tx.vendorProduct.create({
        data: { ...rest, prices: { create: { price, effectiveFrom, setById: ctx.userId } } },
      });
      if (isPreferred) await prefer(vp.id, c.vendorId, c.productId);
    }
    for (const u of plan.update) {
      await tx.vendorProduct.update({
        where: { id: u.id },
        data: { leadTimeDays: u.leadTimeDays, minOrderQty: u.minOrderQty, rank: u.rank },
      });
      if (u.price)
        await tx.vendorProductPrice.upsert({
          where: {
            vendorProductId_effectiveFrom: {
              vendorProductId: u.id,
              effectiveFrom: u.price.effectiveFrom,
            },
          },
          create: {
            vendorProductId: u.id,
            price: u.price.value,
            effectiveFrom: u.price.effectiveFrom,
            setById: ctx.userId,
          },
          update: { price: u.price.value, setById: ctx.userId },
        });
      if (u.isPreferred) await prefer(u.id, u.vendorId, u.productId);
    }
  },
};
