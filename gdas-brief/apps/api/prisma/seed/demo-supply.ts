/**
 * Demo supply orders (development and testing only), so the supply screens and the supply order PDF can be tried:
 * - one to an outside buyer, sourced, delivered with a little turned away, and priced (ready to invoice);
 * - one to our own Cathedral store, delivered: the stock is on its way to the store at cost (a transfer to receive);
 * - one just ordered.
 * Made-up sources and prices. It goes through the application's own supply services, as the supply officer (quantities)
 * and the Operations Manager (prices). It runs at the end of the demo seed and can be run alone; it skips itself when its
 * source is already there.
 */
import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import dotenv from 'dotenv';
import {
  addSourcingSchema,
  businessDate,
  createSupplyOrderSchema,
  createSupplySourceSchema,
  createTripSchema,
  deliverySchema,
  orderPricesSchema,
} from '@gdas/shared';
import { AppModule } from '../../src/app.module';
import { loadAuthUser } from '../../src/auth/auth-user.loader';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SupplyLogisticsService } from '../../src/supply/supply-logistics.service';
import { SupplyOrdersService } from '../../src/supply/supply-orders.service';
import { SupplySourcesService } from '../../src/supply/supply-sources.service';

const MARKER_SOURCE = 'DEMO Mile 12 market';

type App = Awaited<ReturnType<typeof NestFactory.createApplicationContext>>;
interface Order {
  id: string;
  lines: { id: string; productId: string }[];
}

export async function seedDemoSupply(app: App): Promise<void> {
  if (process.env.NODE_ENV === 'production')
    throw new Error(
      'The demo supply orders are for development only and will not run in production.',
    );
  const prisma = app.get(PrismaService);
  if (await prisma.supplySource.findFirst({ where: { name: MARKER_SOURCE } })) {
    process.stdout.write(
      'The demo supply orders are already in this database. Nothing was changed.\n',
    );
    return;
  }
  const userOf = async (email: string) => {
    const row = await prisma.user.findUnique({ where: { email } });
    if (!row) throw new Error(`Run the demo seed first: there is no ${email}.`);
    return (await loadAuthUser(prisma, row.id, 'demo-seed'))!;
  };
  const officer = await userOf('supply@demo.gdas.test');
  const ops = await userOf('ops@demo.gdas.test');
  const get = <T>(cls: new (...args: never[]) => T): T => app.get(cls, { strict: false });
  const sources = get(SupplySourcesService);
  const orders = get(SupplyOrdersService);
  const logistics = get(SupplyLogisticsService);
  const product = async (name: string) =>
    (await prisma.product.findFirstOrThrow({ where: { name }, select: { id: true } })).id;
  const tomatoes = await product('Tomatoes (fresh)');
  const pepper = await product('Pepper (fresh)');
  const hotel = (await prisma.customer.findFirstOrThrow({ where: { name: 'Greenfield Hotel' } }))
    .id;
  const cathedral = (await prisma.location.findUniqueOrThrow({ where: { code: 'LOC-CAT' } })).id;
  const today = businessDate();
  process.stdout.write('Seeding demo supply orders…\n');

  const market = (await sources.create(
    createSupplySourceSchema.parse({
      name: MARKER_SOURCE,
      location: 'Lagos',
      produceSupplied: 'Tomatoes, pepper',
    }),
    officer,
  )) as { id: string };
  const create = async (body: unknown) =>
    (await orders.create(createSupplyOrderSchema.parse(body), officer)) as unknown as Order;
  /** Collects every line in full from the market, priced by the Operations Manager, then delivers it on one trip. */
  const sourceAndDeliver = async (
    o: Order,
    kg: Record<string, string>,
    buy: Record<string, string>,
    turnedAway: Record<string, string> = {},
  ) => {
    for (const l of o.lines) {
      const after = (await orders.addSourcing(
        o.id,
        l.id,
        addSourcingSchema.parse({
          sourceId: market.id,
          collectedAt: today,
          qtyCollectedKg: kg[l.productId],
        }),
        officer,
      )) as unknown as { lines: { id: string; sourcings: { id: string }[] }[] };
      const sid = after.lines.find((x) => x.id === l.id)!.sourcings.slice(-1)[0]!.id;
      await orders.setPurchasePrice(sid, buy[l.productId]!, ops);
    }
    await logistics.createTrip(
      createTripSchema.parse({
        tripDate: today,
        vehicle: 'DEMO Bus 1',
        driverName: 'Musa',
        orders: [
          {
            supplyOrderId: o.id,
            lines: o.lines.map((l) => ({ lineId: l.id, kg: kg[l.productId] })),
          },
        ],
      }),
      officer,
    );
    await logistics.recordDelivery(
      o.id,
      deliverySchema.parse({
        receivedByName: 'Chef Bola',
        lines: o.lines.map((l) => ({
          lineId: l.id,
          qtyDeliveredKg: kg[l.productId],
          qtyRejectedKg: turnedAway[l.productId] ?? '0',
        })),
      }),
      officer,
    );
  };

  // 1. An outside buyer: delivered, a little turned away, priced, ready to invoice.
  const toHotel = await create({
    destinationType: 'EXTERNAL_BUYER',
    customerId: hotel,
    instructions: 'DEMO: deliver before 10am',
    lines: [
      { productId: tomatoes, qtyRequestedKg: '60' },
      { productId: pepper, qtyRequestedKg: '20' },
    ],
  });
  await sourceAndDeliver(
    toHotel,
    { [tomatoes]: '60', [pepper]: '20' },
    { [tomatoes]: '700', [pepper]: '1100' },
    { [tomatoes]: '2.5' },
  );
  await orders.setPrices(
    toHotel.id,
    orderPricesSchema.parse({
      lines: toHotel.lines.map((l) => ({
        lineId: l.id,
        pricePerKg: l.productId === tomatoes ? '950.00' : '1500.00',
      })),
    }),
    ops,
  );
  process.stdout.write('  to Greenfield Hotel: delivered and priced\n');

  // 2. Our own store: delivered; the stock is on its way to Cathedral at cost, for the store to receive.
  const toStore = await create({
    destinationType: 'OWN_STORE',
    destinationLocationId: cathedral,
    lines: [{ productId: tomatoes, qtyRequestedKg: '30' }],
  });
  await sourceAndDeliver(toStore, { [tomatoes]: '30' }, { [tomatoes]: '700' });
  process.stdout.write('  to Cathedral store: delivered, waiting for the store to receive\n');

  // 3. Just ordered.
  await create({
    destinationType: 'EXTERNAL_BUYER',
    customerId: hotel,
    lines: [{ productId: pepper, qtyRequestedKg: '15' }],
  });
  process.stdout.write('  to Greenfield Hotel: ordered\nDemo supply orders are in.\n');
}

async function main(): Promise<void> {
  dotenv.config({ path: path.resolve(__dirname, '../../../../.env'), quiet: true });
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    await seedDemoSupply(app);
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
