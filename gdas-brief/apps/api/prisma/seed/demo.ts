/**
 * Demo seed (development and testing only). It fills a database with enough believable data to try every screen built so
 * far, from Phase 0 to Phase 3: people in every role, a catalogue with prices, stock in batches (some low, some about to
 * expire), customers and sales, vendors with price lists, purchase orders at every stage, receipts, invoices, payments,
 * returns and the alerts they raise.
 *
 * It does not write rows around the rules. It starts the application's own service container and calls the same services
 * the API calls, so stock goes through the ledger, numbers come from their sequences, approvals and the audit log are
 * real, and money is exact. It refuses to run in production, and refuses to run twice (it looks for its own marker user).
 *
 * Advisory content (CLAUDE.md rule 8) is kept apart in `demo-advisory.ts`: obviously made-up rows, all flagged `isDemo`.
 * It runs at the end of this seed, and can be run alone on a database that already has the demo data.
 */
import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import dotenv from 'dotenv';
import { Role, businessDate } from '@gdas/shared';
import { AppModule } from '../../src/app.module';
import { hashSecret } from '../../src/auth/password';
import { loadAuthUser } from '../../src/auth/auth-user.loader';
import { CatalogueService } from '../../src/catalogue/catalogue.service';
import { encryptField } from '../../src/common/field-crypto';
import type { AuthUser } from '../../src/common/request-context';
import { CustomersService } from '../../src/customers/customers.service';
import { AlertStateService } from '../../src/inventory/alert-state.service';
import { InventoryService } from '../../src/inventory/inventory.service';
import { StockAlertsService } from '../../src/inventory/stock-alerts.service';
import { TransfersService } from '../../src/inventory/transfers.service';
import { NotificationsService } from '../../src/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { GoodsReceiptsService } from '../../src/purchasing/goods-receipts.service';
import { PayablesService } from '../../src/purchasing/payables.service';
import { PoSendService } from '../../src/purchasing/po-send.service';
import { PurchaseOrdersService } from '../../src/purchasing/purchase-orders.service';
import { PurchasingAlertsService } from '../../src/purchasing/purchasing-alerts.service';
import { ReorderService } from '../../src/purchasing/reorder.service';
import { VendorInvoicesService } from '../../src/purchasing/vendor-invoices.service';
import { VendorPaymentsService } from '../../src/purchasing/vendor-payments.service';
import { VendorReturnsService } from '../../src/purchasing/vendor-returns.service';
import { VendorsService } from '../../src/purchasing/vendors.service';
import { SalesService } from '../../src/sales/sales.service';
import { ShiftsService } from '../../src/sales/shifts.service';
import { SettingsService } from '../../src/settings/settings.service';
import { runBaseSeed } from './base';
import { seedDemoAdvisory } from './demo-advisory';
import { seedDemoPayroll } from './demo-payroll';
import { seedDemoSupply } from './demo-supply';
import { seedDemoSalesManager } from './demo-sales-manager';
import { DEMO_PASSWORD, DEMO_PIN, DEMO_TOTP } from './demo-constants';

const MARKER_EMAIL = 'admin@demo.gdas.test';
const log = (m: string) => process.stdout.write(`  ${m}\n`);

const addDays = (bd: string, n: number): string => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dateOf = (bd: string) => new Date(`${bd}T00:00:00Z`);

async function main(): Promise<void> {
  dotenv.config({ path: path.resolve(__dirname, '../../../../.env'), quiet: true });
  if (process.env.NODE_ENV === 'production')
    throw new Error('The demo seed is for development only and will not run in production.');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    await seed(app);
  } finally {
    await app.close();
  }
}

type App = Awaited<ReturnType<typeof NestFactory.createApplicationContext>>;

async function seed(app: App): Promise<void> {
  const prisma = app.get(PrismaService);
  const get = <T>(cls: new (...args: never[]) => T): T => app.get(cls, { strict: false });

  if (await prisma.user.findUnique({ where: { email: MARKER_EMAIL } })) {
    process.stdout.write('The demo data is already in this database. Nothing was changed.\n');
    return;
  }
  const today = businessDate();
  process.stdout.write('Seeding demo data…\n');

  // The base seed is safe to repeat; running it first adds anything a newer build needs (settings, templates).
  await runBaseSeed(prisma);
  log('base data checked');

  // ------------------------------------------------------------------------------------------------ people
  const places = new Map((await prisma.location.findMany()).map((l) => [l.code, l.id]));
  const place = (code: string) => places.get(code)!;
  const env = process.env as Record<string, string | undefined>;
  const fieldKey = env.FIELD_ENCRYPTION_KEY!;
  const people: {
    key: string;
    email: string;
    name: string;
    phone: string;
    role: Role;
    locations: string[];
    pin?: boolean;
    discountLimitPct?: string;
  }[] = [
    {
      key: 'admin',
      email: 'admin@demo.gdas.test',
      name: 'Demo Admin',
      phone: '+2348010000001',
      role: Role.ADMIN,
      locations: [],
    },
    {
      key: 'ops',
      email: 'ops@demo.gdas.test',
      name: 'Demo Operations Manager',
      phone: '+2348010000002',
      role: Role.OPS_MANAGER,
      locations: [],
    },
    {
      key: 'cathedral',
      email: 'attendant.cathedral@demo.gdas.test',
      name: 'Ngozi (Cathedral attendant)',
      phone: '+2348010000003',
      role: Role.STORE_ATTENDANT,
      locations: ['LOC-CAT'],
      pin: true,
      discountLimitPct: '0.05',
    },
    {
      key: 'oda',
      email: 'attendant.oda@demo.gdas.test',
      name: 'Tunde (Oda attendant)',
      phone: '+2348010000004',
      role: Role.STORE_ATTENDANT,
      locations: ['LOC-ODA'],
      pin: true,
      discountLimitPct: '0.05',
    },
    {
      key: 'farm',
      email: 'farm.akure@demo.gdas.test',
      name: 'Bisi (Akure farm manager)',
      phone: '+2348010000005',
      role: Role.FARM_MANAGER,
      locations: ['LOC-AKR'],
    },
    {
      key: 'supply',
      email: 'supply@demo.gdas.test',
      name: 'Kunle (Supply officer)',
      phone: '+2348010000006',
      role: Role.SUPPLY_OFFICER,
      locations: ['LOC-SUP-HOLD'],
    },
  ];
  const passwordHash = await hashSecret(DEMO_PASSWORD);
  const pinHash = await hashSecret(DEMO_PIN);
  const ids: Record<string, string> = {};
  for (const p of people) {
    const totp = (DEMO_TOTP as Record<string, string>)[p.email];
    const u = await prisma.user.create({
      data: {
        name: p.name,
        email: p.email,
        phone: p.phone,
        role: p.role,
        status: 'ACTIVE',
        passwordHash,
        pinHash: p.pin ? pinHash : null,
        isAdvisor: p.role === Role.STORE_ATTENDANT || p.role === Role.ADMIN,
        discountLimitPct: p.discountLimitPct ?? null,
        mustChangePassword: false,
        ...(totp ? { totpEnabled: true, totpSecretEnc: encryptField(totp, fieldKey) } : {}),
        locations: { create: p.locations.map((c) => ({ locationId: place(c) })) },
      },
    });
    ids[p.key] = u.id;
  }
  const as = async (key: string): Promise<AuthUser> =>
    (await loadAuthUser(prisma, ids[key]!, 'demo-seed'))!;
  const [admin, ops, cathedral, oda] = [
    await as('admin'),
    await as('ops'),
    await as('cathedral'),
    await as('oda'),
  ];
  log(`${people.length} people (password ${DEMO_PASSWORD}, PIN ${DEMO_PIN} for attendants)`);

  // ------------------------------------------------------------------------------------------------ catalogue
  const catalogue = get(CatalogueService);
  const categories = new Map((await prisma.category.findMany()).map((c) => [c.name, c.id]));
  interface P {
    name: string;
    category: string;
    type?: 'INPUT' | 'PRODUCE' | 'SERVICE';
    uom: string;
    pack: { name: string; uom: string; units: string };
    price: string;
    carton?: { name: string; units: string };
    batch?: boolean;
    decimal?: boolean;
    restricted?: boolean;
    barcode?: string;
  }
  const products: P[] = [
    {
      name: 'Glyphosate herbicide 1 L',
      category: 'Agrochemicals',
      uom: 'BOTTLE',
      pack: { name: 'Bottle', uom: 'BOTTLE', units: '1' },
      price: '4500',
      carton: { name: 'Carton of 12', units: '12' },
      barcode: '6001000000011',
    },
    {
      name: 'NPK 15-15-15 fertilizer 50 kg',
      category: 'Fertilizers',
      uom: 'BAG',
      pack: { name: 'Bag', uom: 'BAG', units: '1' },
      price: '21000',
      barcode: '6001000000028',
    },
    {
      name: 'Hybrid maize seed 2 kg',
      category: 'Seeds',
      uom: 'PACK',
      pack: { name: 'Pack', uom: 'PACK', units: '1' },
      price: '6500',
      carton: { name: 'Carton of 10', units: '10' },
      batch: true,
      barcode: '6001000000035',
    },
    {
      name: 'Newcastle disease vaccine 100-dose vial',
      category: 'Vaccines',
      uom: 'EACH',
      pack: { name: 'Vial', uom: 'EACH', units: '1' },
      price: '3800',
      carton: { name: 'Box of 10 vials', units: '10' },
      batch: true,
      barcode: '6001000000042',
    },
    {
      name: 'Oxytetracycline injection 100 ml',
      category: 'Veterinary drugs',
      uom: 'BOTTLE',
      pack: { name: 'Bottle', uom: 'BOTTLE', units: '1' },
      price: '5200',
      restricted: true,
      barcode: '6001000000059',
    },
    {
      name: 'Broiler starter feed 25 kg',
      category: 'Feed',
      uom: 'BAG',
      pack: { name: 'Bag', uom: 'BAG', units: '1' },
      price: '16500',
      barcode: '6001000000066',
    },
    {
      name: 'Knapsack sprayer 16 L',
      category: 'Equipment',
      uom: 'EACH',
      pack: { name: 'Each', uom: 'EACH', units: '1' },
      price: '28000',
      barcode: '6001000000073',
    },
    {
      name: 'Cattle drench 1 L',
      category: 'Veterinary drugs',
      uom: 'BOTTLE',
      pack: { name: 'Bottle', uom: 'BOTTLE', units: '1' },
      price: '7800',
      carton: { name: 'Carton of 12', units: '12' },
      barcode: '6001000000080',
    },
    {
      name: 'Poultry drinker 5 L',
      category: 'Equipment',
      uom: 'EACH',
      pack: { name: 'Each', uom: 'EACH', units: '1' },
      price: '3200',
      barcode: '6001000000097',
    },
    {
      name: 'Foliar growth booster 500 ml',
      category: 'Growth boosters',
      uom: 'BOTTLE',
      pack: { name: 'Bottle', uom: 'BOTTLE', units: '1' },
      price: '4200',
      barcode: '6001000000103',
    },
    {
      name: 'Insecticide 250 ml',
      category: 'Agrochemicals',
      uom: 'BOTTLE',
      pack: { name: 'Bottle', uom: 'BOTTLE', units: '1' },
      price: '3600',
      carton: { name: 'Carton of 24', units: '24' },
      barcode: '6001000000110',
    },
    {
      name: 'Tomatoes (fresh)',
      category: 'Produce',
      type: 'PRODUCE',
      uom: 'KG',
      pack: { name: 'Kilogram', uom: 'KG', units: '1' },
      price: '1200',
      decimal: true,
    },
    {
      name: 'Pepper (fresh)',
      category: 'Produce',
      type: 'PRODUCE',
      uom: 'KG',
      pack: { name: 'Kilogram', uom: 'KG', units: '1' },
      price: '1800',
      decimal: true,
    },
    {
      name: 'Irrigation service (per hour)',
      category: 'Services',
      type: 'SERVICE',
      uom: 'EACH',
      pack: { name: 'Hour', uom: 'EACH', units: '1' },
      price: '15000',
    },
  ];
  const prod = new Map<string, { id: string; packId: string; cartonId?: string }>();
  for (const p of products) {
    const created = await catalogue.createProduct(
      {
        name: p.name,
        categoryId: categories.get(p.category)!,
        type: p.type ?? 'INPUT',
        baseUom: p.uom as never,
        allowDecimalQty: p.decimal ?? false,
        isRestricted: p.restricted ?? false,
        // Whether a product tracks batches follows its category (agrochemicals, drugs, vaccines, seed, feed).
        // A service is sold by its hour but has no pack to stock or buy.
        ...(p.type === 'SERVICE'
          ? {}
          : {
              defaultPack: {
                name: p.pack.name,
                uom: p.pack.uom as never,
                unitsPerPack: p.pack.units,
                ...(p.barcode ? { barcode: p.barcode } : {}),
              },
            }),
        sellingPrice: p.price,
      },
      admin,
    );
    const id = (created as { id: string }).id;
    const packs = await prisma.productPack.findMany({ where: { productId: id } });
    let cartonId: string | undefined;
    if (p.carton) {
      const c = await catalogue.createPack(id, {
        name: p.carton.name,
        uom: 'CARTON',
        unitsPerPack: p.carton.units,
        isSellable: false,
        isPurchasable: true,
      });
      cartonId = (c as { id: string }).id;
    }
    prod.set(p.name, { id, packId: packs[0]?.id ?? '', ...(cartonId ? { cartonId } : {}) });
  }
  const P = (name: string) => prod.get(name)!;
  log(`${products.length} products with packs, barcodes and selling prices`);

  // ------------------------------------------------------------------------------------------------ stock
  const inventory = get(InventoryService);
  const open = (
    productName: string,
    locationCode: string,
    qty: string,
    cost: string,
    batch?: { no: string; expiryInDays: number },
  ) =>
    prisma.$transaction(async (tx) => {
      const productId = P(productName).id;
      const tracked = (await tx.product.findUniqueOrThrow({ where: { id: productId } }))
        .tracksBatch;
      // A product that tracks batches always arrives in one; give it an ordinary lot when none was asked for.
      const lot =
        batch ??
        (tracked ? { no: `LOT-${locationCode.slice(4)}-01`, expiryInDays: 400 } : undefined);
      // One lot can sit in several places, so it is made once and reused.
      const b = lot
        ? ((await tx.batch.findFirst({ where: { productId, batchNo: lot.no } })) ??
          (await tx.batch.create({
            data: {
              productId,
              batchNo: lot.no,
              expiryDate: dateOf(addDays(today, lot.expiryInDays)),
              receivedAt: new Date(),
            },
          })))
        : null;
      await inventory.post(tx, {
        type: 'OPENING',
        productId,
        locationId: place(locationCode),
        ...(b ? { batchId: b.id } : {}),
        qty,
        unitCost: cost,
        refType: 'OpeningStock',
        refId: 'demo-seed',
        createdById: ids.admin!,
      });
    });
  // Cathedral
  await open('Glyphosate herbicide 1 L', 'LOC-CAT', '40', '3200');
  await open('NPK 15-15-15 fertilizer 50 kg', 'LOC-CAT', '25', '17000');
  await open('Hybrid maize seed 2 kg', 'LOC-CAT', '60', '4800', {
    no: 'MZ-24-11',
    expiryInDays: 300,
  });
  await open('Newcastle disease vaccine 100-dose vial', 'LOC-CAT', '30', '2600', {
    no: 'ND-24-09',
    expiryInDays: 20,
  }); // close to expiring
  await open('Newcastle disease vaccine 100-dose vial', 'LOC-CAT', '40', '2700', {
    no: 'ND-25-02',
    expiryInDays: 75,
  });
  await open('Newcastle disease vaccine 100-dose vial', 'LOC-CAT', '4', '2500', {
    no: 'ND-24-06',
    expiryInDays: -6,
  }); // already expired
  await open('Oxytetracycline injection 100 ml', 'LOC-CAT', '12', '3900');
  await open('Broiler starter feed 25 kg', 'LOC-CAT', '30', '13000');
  await open('Knapsack sprayer 16 L', 'LOC-CAT', '6', '21000');
  await open('Cattle drench 1 L', 'LOC-CAT', '3', '5600'); // below its reorder level
  await open('Poultry drinker 5 L', 'LOC-CAT', '20', '2300');
  await open('Foliar growth booster 500 ml', 'LOC-CAT', '15', '3000');
  await open('Insecticide 250 ml', 'LOC-CAT', '8', '2500'); // below its reorder level
  // Oda
  await open('Glyphosate herbicide 1 L', 'LOC-ODA', '18', '3250');
  await open('NPK 15-15-15 fertilizer 50 kg', 'LOC-ODA', '12', '17200');
  await open('Broiler starter feed 25 kg', 'LOC-ODA', '16', '13100');
  await open('Hybrid maize seed 2 kg', 'LOC-ODA', '25', '4800', {
    no: 'MZ-24-11',
    expiryInDays: 300,
  });
  await open('Tomatoes (fresh)', 'LOC-ODA', '80', '800');
  await open('Pepper (fresh)', 'LOC-ODA', '25', '1200');
  // Akure farm
  await open('NPK 15-15-15 fertilizer 50 kg', 'LOC-AKR', '10', '17000');
  await open('Hybrid maize seed 2 kg', 'LOC-AKR', '20', '4800', {
    no: 'MZ-24-11',
    expiryInDays: 300,
  });
  await open('Broiler starter feed 25 kg', 'LOC-AKR', '10', '13000');
  log('opening stock through the ledger, in batches where they matter');

  const reorder: [string, string, string][] = [
    ['Glyphosate herbicide 1 L', 'LOC-CAT', '15'],
    ['NPK 15-15-15 fertilizer 50 kg', 'LOC-CAT', '10'],
    ['Hybrid maize seed 2 kg', 'LOC-CAT', '20'],
    ['Newcastle disease vaccine 100-dose vial', 'LOC-CAT', '25'],
    ['Cattle drench 1 L', 'LOC-CAT', '12'],
    ['Insecticide 250 ml', 'LOC-CAT', '10'],
    ['Broiler starter feed 25 kg', 'LOC-CAT', '12'],
    ['Glyphosate herbicide 1 L', 'LOC-ODA', '10'],
    ['NPK 15-15-15 fertilizer 50 kg', 'LOC-ODA', '8'],
  ];
  for (const [name, code, min] of reorder)
    await prisma.reorderSetting.create({
      data: { productId: P(name).id, locationId: place(code), minLevel: min },
    });

  // ------------------------------------------------------------------------------------------------ customers and sales
  const customers = get(CustomersService);
  const newCustomer = async (input: Parameters<CustomersService['create']>[0]) =>
    (await customers.create(input, admin)) as { id: string };
  const mama = await newCustomer({
    name: 'Mama Tunde Farms',
    phone: '+2348020000001',
    type: 'FARMER',
    isSupplyBuyer: false,
    consentSms: true,
    consentEmail: false,
    address: 'Iwo Road, Ibadan',
  });
  const chief = await newCustomer({
    name: 'Chief Adebayo Poultry',
    phone: '+2348020000002',
    type: 'FARMER',
    isSupplyBuyer: false,
    consentSms: true,
    consentEmail: true,
    email: 'chief.adebayo@example.com',
  });
  await newCustomer({
    name: 'Ibrahim (walk-in)',
    phone: '+2348020000003',
    type: 'FARMER',
    isSupplyBuyer: false,
    consentSms: false,
    consentEmail: false,
  });
  await newCustomer({
    name: 'Greenfield Hotel',
    phone: '+2348020000004',
    type: 'INSTITUTION',
    isSupplyBuyer: true,
    consentSms: false,
    consentEmail: true,
    email: 'kitchen@greenfield.example.com',
  });
  await customers.approveCredit(
    mama.id,
    { creditLimit: '150000', reason: 'Long-standing customer' },
    admin,
  );
  await customers.approveCredit(
    chief.id,
    { creditLimit: '300000', reason: 'Large poultry farm' },
    admin,
  );
  log('4 customers, 2 with approved credit');

  const shifts = get(ShiftsService);
  const sales = get(SalesService);
  await shifts.open(cathedral, { locationId: place('LOC-CAT'), openingFloat: '10000' });
  await shifts.open(oda, { locationId: place('LOC-ODA'), openingFloat: '5000' });
  const sell = async (
    who: AuthUser,
    location: string,
    lines: { name: string; qty: string }[],
    pay: 'CASH' | 'TRANSFER' | 'CREDIT',
    customerId?: string,
  ) => {
    const s = await sales.create(who, {
      locationId: place(location),
      ...(customerId ? { customerId } : {}),
    });
    const priced = (await sales.setLines(who, (s as { id: string }).id, {
      lines: lines.map((l) => ({ productId: P(l.name).id, qty: l.qty })),
    })) as unknown as { id: string; total: { toString(): string } };
    return sales.complete(who, priced.id, {
      payments: [
        {
          method: pay,
          amount: priced.total.toString(),
          ...(pay === 'TRANSFER' ? { reference: 'TRF-DEMO-1' } : {}),
        },
      ],
    });
  };
  await sell(
    cathedral,
    'LOC-CAT',
    [
      { name: 'Hybrid maize seed 2 kg', qty: '4' },
      { name: 'NPK 15-15-15 fertilizer 50 kg', qty: '2' },
    ],
    'CASH',
  );
  await sell(cathedral, 'LOC-CAT', [{ name: 'Glyphosate herbicide 1 L', qty: '6' }], 'TRANSFER');
  await sell(
    cathedral,
    'LOC-CAT',
    [
      { name: 'Broiler starter feed 25 kg', qty: '5' },
      { name: 'Poultry drinker 5 L', qty: '4' },
    ],
    'CREDIT',
    mama.id,
  );
  await sell(cathedral, 'LOC-CAT', [{ name: 'Foliar growth booster 500 ml', qty: '2' }], 'CASH');
  await sell(
    oda,
    'LOC-ODA',
    [
      { name: 'Tomatoes (fresh)', qty: '12.500' },
      { name: 'Pepper (fresh)', qty: '3.250' },
    ],
    'CASH',
  );
  await sell(
    oda,
    'LOC-ODA',
    [{ name: 'NPK 15-15-15 fertilizer 50 kg', qty: '3' }],
    'CREDIT',
    chief.id,
  );
  // A credit sale that is long overdue, so receivables, reminders and the credit rules have something to show.
  const old = await prisma.invoice.findFirstOrThrow({ where: { customerId: chief.id } });
  await prisma.invoice.update({
    where: { id: old.id },
    data: { issueDate: dateOf(addDays(today, -52)), dueDate: dateOf(addDays(today, -22)) },
  });
  log('shifts open at both stores, 6 sales (cash, transfer, credit), one invoice overdue');

  const transfers = get(TransfersService);
  const tr = (await transfers.create(oda, {
    fromLocationId: place('LOC-ODA'),
    toLocationId: place('LOC-CAT'),
    notes: 'Cathedral is short of fertilizer',
    lines: [{ productId: P('NPK 15-15-15 fertilizer 50 kg').id, qtyRequested: '4' }],
  })) as { id: string };
  await transfers.submit(oda, tr.id);
  log('a transfer waiting for approval');

  // ------------------------------------------------------------------------------------------------ vendors
  const vendors = get(VendorsService);
  const vendor = async (input: Parameters<VendorsService['create']>[0]) =>
    (await vendors.create(input)) as { id: string };
  const agro = await vendor({
    name: 'Agro Supplies Ltd',
    contactPerson: 'Mr Bello',
    phones: ['+2348031110001'],
    emails: ['orders@agrosupplies.example.com'],
    address: 'Challenge, Ibadan',
    categoryKinds: ['AGROCHEMICAL', 'FERTILIZER', 'GROWTH_BOOSTER'],
    paymentTermsDays: 14,
    bankName: 'GTBank',
    bankAccountNo: '0123456789',
    bankAccountName: 'Agro Supplies Ltd',
  } as never);
  const vetcare = await vendor({
    name: 'VetCare Distributors',
    contactPerson: 'Dr Okafor',
    phones: ['+2348031110002'],
    emails: ['sales@vetcare.example.com'],
    address: 'Ikeja, Lagos',
    categoryKinds: ['VET_DRUG', 'VACCINE'],
    paymentTermsDays: 7,
    bankName: 'Access Bank',
    bankAccountNo: '0987654321',
    bankAccountName: 'VetCare Distributors',
  } as never);
  const seeds = await vendor({
    name: 'Green Seeds Nigeria',
    contactPerson: 'Mrs Yusuf',
    phones: ['+2348031110003'],
    emails: ['hello@greenseeds.example.com'],
    address: 'Zaria Road, Kaduna',
    categoryKinds: ['SEED', 'FEED', 'EQUIPMENT'],
    paymentTermsDays: 0,
  } as never);
  const list = async (
    vendorId: string,
    name: string,
    price: string,
    o: { carton?: boolean; lead?: number; preferred?: boolean; moq?: string } = {},
  ) =>
    vendors.addProduct(
      vendorId,
      {
        productId: P(name).id,
        packId: o.carton ? P(name).cartonId! : P(name).packId,
        price,
        leadTimeDays: o.lead ?? 5,
        ...(o.moq ? { minOrderQty: o.moq } : {}),
        isPreferred: o.preferred ?? true,
        rank: 1,
      },
      admin,
    );
  await list(agro.id, 'Glyphosate herbicide 1 L', '36000', { carton: true });
  await list(agro.id, 'Insecticide 250 ml', '54000', { carton: true });
  await list(agro.id, 'NPK 15-15-15 fertilizer 50 kg', '17500', { lead: 7 });
  await list(agro.id, 'Foliar growth booster 500 ml', '3100', { lead: 4 });
  await list(vetcare.id, 'Newcastle disease vaccine 100-dose vial', '26000', {
    carton: true,
    lead: 3,
  });
  await list(vetcare.id, 'Cattle drench 1 L', '62000', { carton: true, lead: 3 });
  await list(vetcare.id, 'Oxytetracycline injection 100 ml', '4000', { lead: 3 });
  await list(seeds.id, 'Hybrid maize seed 2 kg', '48000', { carton: true, lead: 10 });
  await list(seeds.id, 'Broiler starter feed 25 kg', '13500', { lead: 6 });
  await list(seeds.id, 'Knapsack sprayer 16 L', '22000', { lead: 8 });
  log('3 vendors with price lists and preferred vendors');

  // ------------------------------------------------------------------------------------------------ purchasing
  const pos = get(PurchaseOrdersService);
  const send = get(PoSendService);
  const grns = get(GoodsReceiptsService);
  const reorderSvc = get(ReorderService);
  const invoices = get(VendorInvoicesService);
  const payments = get(VendorPaymentsService);
  const returns = get(VendorReturnsService);
  const line = (name: string, packs: string, price?: string, carton = false) => ({
    productId: P(name).id,
    packId: carton ? P(name).cartonId! : P(name).packId,
    qtyPacks: packs,
    ...(price ? { unitPrice: price } : {}),
  });
  const order = async (
    who: AuthUser,
    vendorId: string,
    location: string,
    lines: ReturnType<typeof line>[],
  ) =>
    (await pos.create(who, {
      vendorId,
      deliveryLocationId: place(location),
      deliverToPiggery: false,
      lines,
    } as never)) as { id: string; number: string };
  const emailsOf = (v: { id: string }) => prisma.vendor.findUniqueOrThrow({ where: { id: v.id } });
  const sendOut = async (who: AuthUser, poId: string, v: { id: string }) => {
    const row = await emailsOf(v);
    await send.send(who, poId, { emailTo: [row.emails[0]!], smsTo: [row.phones[0]!] } as never);
  };
  const receive = async (who: AuthUser, poId: string, packs: string[]) => {
    const row = await prisma.purchaseOrder.findUniqueOrThrow({
      where: { id: poId },
      include: { lines: { orderBy: { lineNo: 'asc' }, include: { product: true } } },
    });
    const g = (await grns.create(who, {
      poId,
      lines: row.lines.map((l, i) => ({
        poLineId: l.id,
        qtyPacks: packs[i] ?? '0',
        condition: 'OK',
        photoFileIds: [],
        // A storekeeper writes the batch and expiry off the carton for anything that tracks them.
        ...(l.product.tracksBatch ? { batchNo: `${row.number}-${i + 1}` } : {}),
        ...(l.product.tracksExpiry ? { expiryDate: addDays(today, 365) } : {}),
      })),
    } as never)) as { id: string };
    await grns.post(who, g.id);
    return g.id;
  };

  // 1. Sent by the Operations Manager, partly delivered, with an invoice that is 6% over the agreed price.
  const po1 = await order(ops, agro.id, 'LOC-CAT', [
    line('Glyphosate herbicide 1 L', '4', undefined, true),
  ]);
  await pos.approve(ops, po1.id);
  await sendOut(ops, po1.id, agro);
  const g1 = await receive(cathedral, po1.id, ['2']);
  await invoices.create(ops, {
    vendorId: agro.id,
    invoiceNo: 'AGRO-2026-0415',
    invoiceDate: addDays(today, -3),
    amount: '76320',
    poIds: [po1.id],
    grnIds: [g1],
    lines: [
      {
        productId: P('Glyphosate herbicide 1 L').id,
        packId: P('Glyphosate herbicide 1 L').cartonId!,
        qtyPacks: '2',
        unitPrice: '38160',
      },
    ],
  } as never);

  // 2. Over ₦200,000: only an Admin approves and sends it. It is late, so it shows in the late alert.
  const po2 = await order(ops, vetcare.id, 'LOC-CAT', [
    line('Newcastle disease vaccine 100-dose vial', '8', undefined, true),
    line('Cattle drench 1 L', '1', undefined, true),
  ]);
  await pos.approve(admin, po2.id);
  await sendOut(admin, po2.id, vetcare);
  await prisma.purchaseOrder.update({
    where: { id: po2.id },
    data: { promisedDate: dateOf(addDays(today, -4)), expectedDate: dateOf(addDays(today, -4)) },
  });

  // 3. A second order to the same vendor on the same day: together they pass ₦200,000, so it is flagged to the Admin.
  const po3 = await order(ops, agro.id, 'LOC-ODA', [
    line('NPK 15-15-15 fertilizer 50 kg', '5'),
    line('Foliar growth booster 500 ml', '2'),
  ]);
  await pos.approve(ops, po3.id);
  await prisma.purchaseOrder.update({
    where: { id: po3.id },
    data: { approvedAt: new Date(Date.now() - 30 * 3_600_000) },
  }); // approved, not sent for over a day

  // 4. Drafts started by store staff from the reorder list: quantities only, no prices.
  await reorderSvc.draftOrders(cathedral, {
    items: [{ productId: P('Cattle drench 1 L').id, locationId: place('LOC-CAT'), qtyPacks: '2' }],
  } as never);
  const waiting = await reorderSvc.draftOrders(oda, {
    items: [
      {
        productId: P('Broiler starter feed 25 kg').id,
        locationId: place('LOC-ODA'),
        qtyPacks: '10',
      },
    ],
  } as never);
  const waitingId = (waiting as { orders: { id: string }[] }).orders[0]!.id;
  await pos.submit(oda, waitingId);

  // 5. Fully received and paid, so the invoice list, payments and the statement have a settled history.
  const po5 = await order(ops, seeds.id, 'LOC-CAT', [line('Knapsack sprayer 16 L', '3')]);
  await pos.approve(ops, po5.id);
  await sendOut(ops, po5.id, seeds);
  const g5 = await receive(cathedral, po5.id, ['3']);
  await pos.close(ops, po5.id, {} as never);
  const inv5 = (await invoices.create(ops, {
    vendorId: seeds.id,
    invoiceNo: 'GSN-8841',
    invoiceDate: addDays(today, -12),
    amount: '66000',
    poIds: [po5.id],
    grnIds: [g5],
  } as never)) as { id: string };
  await payments.create(ops, {
    vendorId: seeds.id,
    amount: '66000',
    method: 'TRANSFER',
    reference: 'TRF-GSN-8841',
    allocations: [{ invoiceId: inv5.id, amount: '66000' }],
    acknowledgeVariance: false,
  } as never);

  // 6. Invoices that are due soon and overdue, for the payables aging and the daily payment alert.
  await invoices.create(ops, {
    vendorId: vetcare.id,
    invoiceNo: 'VC-20771',
    invoiceDate: addDays(today, -5),
    dueDate: addDays(today, 2),
    amount: '124000',
    poIds: [],
    grnIds: [],
  } as never);
  await invoices.create(ops, {
    vendorId: agro.id,
    invoiceNo: 'AGRO-2026-0388',
    invoiceDate: addDays(today, -40),
    dueDate: addDays(today, -26),
    amount: '45000',
    poIds: [],
    grnIds: [],
  } as never);
  // A part payment: it goes to the oldest invoice that is due, which leaves that one part paid and overdue.
  await payments.create(ops, {
    vendorId: agro.id,
    amount: '10000',
    method: 'CASH',
    acknowledgeVariance: false,
  } as never);

  // 7. A return to the vendor: the Operations Manager asks, the Admin approves, and a credit note results.
  const ret = (await returns.create(ops, {
    vendorId: agro.id,
    grnId: g1,
    locationId: place('LOC-CAT'),
    reason: 'One carton arrived with leaking bottles',
    lines: [{ productId: P('Glyphosate herbicide 1 L').id, qtyBase: '6' }],
  } as never)) as { id: string };
  await returns.submit(ops, ret.id);
  await returns.approve(admin, ret.id, {});
  log(
    '7 purchase orders at every stage, a receipt, invoices (one with a price difference), payments and a return',
  );

  // ------------------------------------------------------------------------------------------------ alerts and messages
  const notifications = get(NotificationsService);
  const settings = get(SettingsService);
  const stockAlerts = new StockAlertsService(
    prisma,
    notifications,
    settings,
    get(AlertStateService),
  );
  await stockAlerts.lowStockScan();
  await stockAlerts.expiryScan();
  await stockAlerts.dispatchPending();
  const purchasingAlerts = new PurchasingAlertsService(
    prisma,
    notifications,
    settings,
    get(PayablesService),
  );
  await purchasingAlerts.lateScan();
  await purchasingAlerts.vendorDueScan();
  log(
    'low stock, expiry, late and unsent order and vendor payment alerts raised and sent to the bell',
  );

  // Two messages that failed, so the message log shows what a failure looks like (the rest are sent for real by the worker).
  const failed = (
    to: string,
    channel: 'EMAIL' | 'SMS',
    status: 'BOUNCED' | 'FAILED',
    why: string,
  ) =>
    prisma.outboundMessage.create({
      data: {
        channel,
        templateKey: channel === 'EMAIL' ? 'po.send' : 'po.send_notice',
        templateVersion: 1,
        toAddress: to,
        subject: channel === 'EMAIL' ? 'Purchase order (demo bounce)' : null,
        body:
          channel === 'EMAIL'
            ? 'Demo: this email bounced.'
            : 'Demo: this text could not be delivered.',
        attachmentFileIds: [],
        status,
        attempts: channel === 'SMS' ? 5 : 1,
        lastError: why,
        sentAt: new Date(),
        entityType: 'PurchaseOrder',
        entityId: po1.id,
      },
    });
  await failed(
    'old-address@agrosupplies.example.com',
    'EMAIL',
    'BOUNCED',
    'Bounced: 550 5.1.1 mailbox does not exist',
  );
  await failed('+2348039999999', 'SMS', 'FAILED', 'The network did not deliver the SMS (rejected)');

  await seedDemoAdvisory(app);
  await seedDemoPayroll(app);
  await seedDemoSupply(app);
  await seedDemoSalesManager(app);

  process.stdout.write('\nDemo data is in.\n');
  process.stdout.write(`  Password for every demo account: ${DEMO_PASSWORD}\n`);
  for (const p of people)
    process.stdout.write(
      `  ${p.role.padEnd(15)} ${p.email}${p.pin ? `   (PIN ${DEMO_PIN})` : ''}\n`,
    );
  process.stdout.write(
    '  No two-step code is needed while two-step is off (D38); with TWO_FACTOR=required, Admin and Operations Manager get theirs from `pnpm --filter @gdas/api demo:code`.\n',
  );
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
