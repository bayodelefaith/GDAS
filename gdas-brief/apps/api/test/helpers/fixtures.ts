import { randomBytes } from 'node:crypto';
import { businessDate } from '@gdas/shared';
import type { TestApp } from './harness';

/** Creates a product (and category if needed) straight in the database. For ledger tests that do not exercise the catalogue API. */
export async function mkProduct(
  t: TestApp,
  opts: {
    name?: string;
    kind?: string;
    tracksBatch?: boolean;
    allowDecimalQty?: boolean;
    type?: 'INPUT' | 'PRODUCE' | 'SERVICE';
    baseUom?: string;
    sku?: string;
  } = {},
) {
  const kind = (opts.kind ?? 'OTHER') as never;
  const category =
    (await t.prisma.category.findFirst({ where: { kind } })) ??
    (await t.prisma.category.create({
      data: { name: `Cat ${kind} ${randomBytes(3).toString('hex')}`, kind },
    }));
  return t.prisma.product.create({
    data: {
      sku: opts.sku ?? `T-${randomBytes(4).toString('hex').toUpperCase()}`,
      name: opts.name ?? `Product ${randomBytes(3).toString('hex')}`,
      categoryId: category.id,
      type: opts.type ?? 'INPUT',
      baseUom: (opts.baseUom ?? 'EACH') as never,
      allowDecimalQty: opts.allowDecimalQty ?? false,
      tracksBatch: opts.tracksBatch ?? false,
      tracksExpiry: opts.tracksBatch ?? false,
    },
  });
}

export const locationId = async (t: TestApp, code: string) =>
  (await t.prisma.location.findUniqueOrThrow({ where: { code } })).id;

/**
 * A date this many days from today (Lagos), as YYYY-MM-DD. Batches in tests expire on these: a fixed date passes one day, and
 * then expired stock is rightly refused.
 */
export const inDays = (n: number): string => businessDate(new Date(Date.now() + n * 86_400_000));

export async function mkBatch(
  t: TestApp,
  productId: string,
  batchNo: string,
  opts: { expiry?: string | null; receivedAt?: string; blocked?: boolean } = {},
) {
  return t.prisma.batch.create({
    data: {
      productId,
      batchNo,
      expiryDate:
        opts.expiry === undefined || opts.expiry === null
          ? null
          : new Date(`${opts.expiry}T00:00:00Z`),
      receivedAt: new Date(opts.receivedAt ?? '2026-01-01T00:00:00Z'),
      isBlocked: opts.blocked ?? false,
    },
  });
}

/** Sum of ledger quantities for a product at a location, straight from the movements. */
export async function ledgerSum(t: TestApp, productId: string, locId: string): Promise<string> {
  const r = await t.prisma.stockMovement.aggregate({
    where: { productId, locationId: locId },
    _sum: { qty: true },
  });
  return (r._sum.qty ?? 0).toString();
}
