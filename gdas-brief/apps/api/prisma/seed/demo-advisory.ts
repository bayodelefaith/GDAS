/**
 * Demo advisory content (development and testing only). CLAUDE.md rule 8: advisory content is never invented for production.
 * Everything here is obviously made up: names start with "DEMO", the doses are round placeholder numbers, every protocol's
 * source says so, and every row is flagged `isDemo = true`. The production seed never loads this file, it refuses to run in
 * production, and it is safe to run twice (it looks for its own marker crop).
 *
 * It exists so the knowledge base screens, the consultation and the prescription can be tried before GDAS has entered its own
 * content. None of it is advice, and no figure here has been checked against any real product label.
 *
 * Run after the demo seed (it needs the demo Admin and the demo stores):  pnpm --filter @gdas/api db:seed:demo:advisory
 */
import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import dotenv from 'dotenv';
import { AppModule } from '../../src/app.module';
import { loadAuthUser } from '../../src/auth/auth-user.loader';
import { CatalogueService } from '../../src/catalogue/catalogue.service';
import { InventoryService } from '../../src/inventory/inventory.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ProblemsService } from '../../src/advisory/problems.service';
import { ProtocolsService } from '../../src/advisory/protocols.service';
import { ReferenceService } from '../../src/advisory/reference.service';

const ADMIN_EMAIL = 'admin@demo.gdas.test';
const MARKER_CROP = 'DEMO Maize';
const SOURCE = 'DEMO DATA: made-up figures, not a real recommendation';
const log = (m: string) => process.stdout.write(`  ${m}\n`);

type App = Awaited<ReturnType<typeof NestFactory.createApplicationContext>>;

export async function seedDemoAdvisory(app: App): Promise<void> {
  if (process.env.NODE_ENV === 'production')
    throw new Error(
      'The demo advisory content is for development only and will not run in production.',
    );
  const prisma = app.get(PrismaService);
  const get = <T>(cls: new (...args: never[]) => T): T => app.get(cls, { strict: false });

  if (await prisma.crop.findUnique({ where: { name: MARKER_CROP } })) {
    process.stdout.write(
      'The demo advisory content is already in this database. Nothing was changed.\n',
    );
    return;
  }
  const adminRow = await prisma.user.findUnique({ where: { email: ADMIN_EMAIL } });
  if (!adminRow) throw new Error(`Run the demo seed first: there is no ${ADMIN_EMAIL}.`);
  const admin = (await loadAuthUser(prisma, adminRow.id, 'demo-seed'))!;
  const ref = get(ReferenceService);
  const problems = get(ProblemsService);
  const protocols = get(ProtocolsService);
  const catalogue = get(CatalogueService);
  const inventory = get(InventoryService);
  process.stdout.write('Seeding demo advisory content…\n');

  // ------------------------------------------------------------------------------------------------ crops and animals
  const id = async <T extends { id: string }>(p: Promise<T>) => (await p).id;
  const maize = await id(ref.createCrop({ name: MARKER_CROP, botanicalName: 'DEMO' }));
  const tomato = await id(ref.createCrop({ name: 'DEMO Tomato' }));
  const stage = (cropId: string, name: string, sortOrder: number) =>
    id(ref.addStage(cropId, { name, sortOrder }));
  const maizeVeg = await stage(maize, 'DEMO Vegetative', 1);
  await stage(maize, 'DEMO Seedling', 0);
  await stage(maize, 'DEMO Grain filling', 2);
  await stage(tomato, 'DEMO Flowering', 0);
  const pig = await id(ref.createSpecies({ name: 'DEMO Pig' }));
  const goat = await id(ref.createSpecies({ name: 'DEMO Goat' }));
  const grower = await id(
    ref.addClass(pig, { name: 'DEMO Grower', minWeightKg: '15', maxWeightKg: '60' }),
  );
  await ref.addClass(pig, { name: 'DEMO Sow', minWeightKg: '150' });
  await ref.addClass(goat, { name: 'DEMO Kid', maxWeightKg: '15' });
  log('2 crops with stages, 2 animal species with classes');

  // ------------------------------------------------------------------------------------------------ ingredients
  const ing = (
    name: string,
    moaScheme: 'IRAC' | 'FRAC' | 'ANTHELMINTIC' | 'ANTIBIOTIC' | 'OTHER',
    moaGroup?: string,
  ) => id(ref.createIngredient({ name, moaScheme, ...(moaGroup ? { moaGroup } : {}) }));
  const one = await ing('DEMO Ingredient One', 'IRAC', '3A');
  const two = await ing('DEMO Ingredient Two', 'FRAC', 'M5');
  const three = await ing('DEMO Ingredient Three', 'IRAC', '3A'); // same group as One: the rotation warning
  const four = await ing('DEMO Ingredient Four', 'ANTHELMINTIC', 'A1');
  const five = await ing('DEMO Ingredient Five', 'ANTIBIOTIC');
  await ref.createDoNotMix({ ingredientAId: one, ingredientBId: two, note: 'DEMO: made up' });
  log('5 active ingredients and a do-not-mix pair');

  // ------------------------------------------------------------------------------------------------ products and stock
  const cat = async (name: string, kind: 'AGROCHEMICAL' | 'VET_DRUG') =>
    (await prisma.category.findFirst({ where: { name } }))?.id ??
    (await prisma.category.create({ data: { name, kind } })).id;
  const agroCat = await cat('Agrochemicals', 'AGROCHEMICAL');
  const vetCat = await cat('Veterinary drugs', 'VET_DRUG');
  // The base unit of a product that is dosed must be a measure (ml or g): a dose of 30 ml cannot be turned into "bottles".
  const product = async (
    name: string,
    categoryId: string,
    baseUom: 'ML' | 'G',
    packUnits: string,
    price: string,
    ingredientId: string,
    restricted = false,
  ) => {
    const created = (await catalogue.createProduct(
      {
        name,
        categoryId,
        type: 'INPUT',
        baseUom,
        allowDecimalQty: false,
        isRestricted: restricted,
        defaultPack: {
          name: `${packUnits} ${baseUom.toLowerCase()}`,
          uom: 'BOTTLE' as never,
          unitsPerPack: packUnits,
        },
        sellingPrice: price,
      },
      admin,
    )) as { id: string };
    await catalogue.addIngredient(
      created.id,
      (await prisma.activeIngredient.findUniqueOrThrow({ where: { id: ingredientId } })).name,
      'DEMO',
    );
    return created.id;
  };
  const spray = await product('DEMO Leaf spray 250 ml', agroCat, 'ML', '250', '3600', one);
  const spray2 = await product('DEMO Leaf spray B 250 ml', agroCat, 'ML', '250', '3900', three);
  const fungicide = await product('DEMO Fungicide 100 g', agroCat, 'G', '100', '2800', two);
  const drench = await product('DEMO Pig dewormer 50 ml', vetCat, 'ML', '50', '2400', four);
  const antibiotic = await product(
    'DEMO Restricted antibiotic 100 ml',
    vetCat,
    'ML',
    '100',
    '6500',
    five,
    true,
  );

  const places = new Map((await prisma.location.findMany()).map((l) => [l.code, l.id]));
  const stock = (productId: string, code: string, qty: string, cost: string) =>
    prisma.$transaction(async (tx) => {
      const p = await tx.product.findUniqueOrThrow({ where: { id: productId } });
      const batchNo = `DEMO-${p.sku}`;
      const batch = p.tracksBatch
        ? ((await tx.batch.findFirst({ where: { productId, batchNo } })) ??
          (await tx.batch.create({
            data: {
              productId,
              batchNo,
              expiryDate: new Date(Date.now() + 400 * 86_400_000),
              receivedAt: new Date(),
            },
          })))
        : null;
      await inventory.post(tx, {
        type: 'OPENING',
        productId,
        locationId: places.get(code)!,
        ...(batch ? { batchId: batch.id } : {}),
        qty,
        unitCost: cost,
        refType: 'OpeningStock',
        refId: 'demo-advisory',
        createdById: adminRow.id,
      });
    });
  // Quantities are in the base unit (ml or g); a 250 ml pack is 250.
  await stock(spray, 'LOC-CAT', '5000', '8');
  await stock(spray, 'LOC-ODA', '500', '8'); // enough for one pack
  await stock(fungicide, 'LOC-CAT', '2000', '20');
  await stock(drench, 'LOC-CAT', '1500', '30');
  await stock(antibiotic, 'LOC-CAT', '1000', '50');
  // spray B has no stock anywhere, so it shows as "not in stock" when offered as an alternative
  log('5 products (dosed in ml or g) with stock at the Cathedral store');

  // ------------------------------------------------------------------------------------------------ problems and symptoms
  const chewer = await id(
    problems.create({
      name: 'DEMO Leaf chewer',
      kind: 'PEST',
      subject: 'CROP',
      description: 'DEMO: made up',
      photoFileIds: [],
      hosts: [{ cropId: maize }, { cropId: tomato }],
    }),
  );
  const blight = await id(
    problems.create({
      name: 'DEMO Leaf blight',
      kind: 'DISEASE',
      subject: 'CROP',
      description: 'DEMO: made up',
      photoFileIds: [],
      hosts: [{ cropId: maize }],
    }),
  );
  const worms = await id(
    problems.create({
      name: 'DEMO Gut worms',
      kind: 'PARASITE',
      subject: 'ANIMAL',
      description: 'DEMO: made up',
      photoFileIds: [],
      hosts: [{ speciesId: pig }, { speciesId: goat }],
    }),
  );
  const infection = await id(
    problems.create({
      name: 'DEMO Chest infection',
      kind: 'ANIMAL_DISEASE',
      subject: 'ANIMAL',
      description: 'DEMO: made up',
      photoFileIds: [],
      hosts: [{ speciesId: pig }],
    }),
  );
  const sym = (description: string, subject: 'CROP' | 'ANIMAL') =>
    id(ref.createSymptom({ description, subject }));
  const holes = await sym('DEMO Holes in leaves', 'CROP');
  const frass = await sym('DEMO Sawdust-like droppings', 'CROP');
  const spots = await sym('DEMO Brown spots on leaves', 'CROP');
  const wilting = await sym('DEMO Wilting in the afternoon', 'CROP');
  const thin = await sym('DEMO Thin despite eating well', 'ANIMAL');
  const cough = await sym('DEMO Coughing', 'ANIMAL');
  const fever = await sym('DEMO Fever', 'ANIMAL');
  await problems.setSymptoms(chewer, [
    { symptomId: holes, weight: 4 },
    { symptomId: frass, weight: 5 },
    { symptomId: wilting, weight: 1 },
  ]);
  await problems.setSymptoms(blight, [
    { symptomId: spots, weight: 5 },
    { symptomId: wilting, weight: 2 },
  ]);
  await problems.setSymptoms(worms, [{ symptomId: thin, weight: 4 }]);
  await problems.setSymptoms(infection, [
    { symptomId: cough, weight: 4 },
    { symptomId: fever, weight: 3 },
  ]);
  log('4 problems, 7 symptoms with weights');

  // ------------------------------------------------------------------------------------------------ protocols
  const common = { sourceRef: SOURCE };
  const proto = (body: Record<string, unknown>) => protocols.create({ ...common, ...body }, admin);
  await proto({
    problemId: chewer,
    cropId: maize,
    productId: spray,
    efficacyRating: 4,
    isFirstLine: true,
    dosePerKnapsack: '10',
    dosePerKnapsackUom: 'ML',
    knapsackLitres: '15',
    sprayVolumeLitresPerHa: '300',
    roundsRecommended: 2,
    intervalDays: 7,
    maxApplicationsPerSeason: 3,
    phiDays: 7,
    reiHours: 12,
    method: 'DEMO: spray in the evening',
    ppe: 'DEMO: gloves and mask',
  });
  await proto({
    problemId: chewer,
    cropId: maize,
    productId: spray2,
    efficacyRating: 3,
    stageIds: [maizeVeg],
    dosePerKnapsack: '15',
    dosePerKnapsackUom: 'ML',
    roundsRecommended: 2,
    intervalDays: 10,
    phiDays: 14,
  });
  await proto({
    problemId: blight,
    cropId: maize,
    productId: fungicide,
    efficacyRating: 4,
    isFirstLine: true,
    dosePerHa: '500',
    dosePerHaUom: 'G',
    roundsRecommended: 3,
    intervalDays: 14,
    phiDays: 21,
  });
  await proto({
    problemId: chewer,
    cropId: tomato,
    productId: spray,
    efficacyRating: 3,
    dosePerKnapsack: '12',
    dosePerKnapsackUom: 'ML',
    roundsRecommended: 2,
    intervalDays: 7,
    phiDays: 3,
  });
  await proto({
    problemId: worms,
    speciesId: pig,
    productId: drench,
    efficacyRating: 4,
    isFirstLine: true,
    animalClassIds: [grower],
    dosePerKgBw: '0.1',
    dosePerKgBwUom: 'ML',
    route: 'oral',
    durationDays: 1,
    intervalDays: 21,
    withdrawalDaysMeat: 14,
  });
  await proto({
    problemId: infection,
    speciesId: pig,
    productId: antibiotic,
    efficacyRating: 4,
    isFirstLine: true,
    dosePerKgBw: '0.2',
    dosePerKgBwUom: 'ML',
    route: 'injection',
    durationDays: 3,
    intervalDays: 3,
    withdrawalDaysMeat: 28,
    withdrawalDaysMilk: 7,
  });
  log('6 protocols: crop and animal, one restricted product, one with a stage');

  // ------------------------------------------------------------------------------------------------ flag everything as demo
  const demoName = { name: { startsWith: 'DEMO' } };
  await prisma.crop.updateMany({ where: demoName, data: { isDemo: true } });
  await prisma.cropStage.updateMany({ where: demoName, data: { isDemo: true } });
  await prisma.animalSpecies.updateMany({ where: demoName, data: { isDemo: true } });
  await prisma.animalClass.updateMany({ where: demoName, data: { isDemo: true } });
  await prisma.activeIngredient.updateMany({ where: demoName, data: { isDemo: true } });
  await prisma.problem.updateMany({ where: demoName, data: { isDemo: true } });
  await prisma.symptom.updateMany({
    where: { description: { startsWith: 'DEMO' } },
    data: { isDemo: true },
  });
  await prisma.protocol.updateMany({ where: { sourceRef: SOURCE }, data: { isDemo: true } });
  log('every row flagged isDemo');

  process.stdout.write(
    '\nDemo advisory content is in. All of it is made up; none of it is advice.\n',
  );
}

async function main(): Promise<void> {
  dotenv.config({ path: path.resolve(__dirname, '../../../../.env'), quiet: true });
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    await seedDemoAdvisory(app);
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
