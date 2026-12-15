/**
 * The demo Sales Manager (D42, development and testing only): sales@demo.gdas.test, working at Cathedral and Oda, an
 * advisor, with the demo password. Added after the first demo load, so it runs at the end of the demo seed and can be run
 * alone; it skips itself when the person is already there.
 */
import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import dotenv from 'dotenv';
import { Role } from '@gdas/shared';
import { AppModule } from '../../src/app.module';
import { hashSecret } from '../../src/auth/password';
import { PrismaService } from '../../src/prisma/prisma.service';
import { DEMO_PASSWORD } from './demo-constants';

export const DEMO_SALES_MANAGER_EMAIL = 'sales@demo.gdas.test';

type App = Awaited<ReturnType<typeof NestFactory.createApplicationContext>>;

export async function seedDemoSalesManager(app: App): Promise<void> {
  if (process.env.NODE_ENV === 'production')
    throw new Error(
      'The demo Sales Manager is for development only and will not run in production.',
    );
  const prisma = app.get(PrismaService);
  if (await prisma.user.findUnique({ where: { email: DEMO_SALES_MANAGER_EMAIL } })) {
    process.stdout.write(
      'The demo Sales Manager is already in this database. Nothing was changed.\n',
    );
    return;
  }
  const stores = await prisma.location.findMany({
    where: { code: { in: ['LOC-CAT', 'LOC-ODA'] } },
    select: { id: true },
  });
  if (stores.length !== 2) throw new Error('Run the base seed first: the two stores are missing.');
  await prisma.user.create({
    data: {
      name: 'Femi (Sales Manager)',
      email: DEMO_SALES_MANAGER_EMAIL,
      phone: '+2348010000007',
      role: Role.SALES_MANAGER,
      status: 'ACTIVE',
      passwordHash: await hashSecret(DEMO_PASSWORD),
      isAdvisor: true,
      mustChangePassword: false,
      locations: { create: stores.map((s) => ({ locationId: s.id })) },
    },
  });
  process.stdout.write(`  Sales Manager ${DEMO_SALES_MANAGER_EMAIL} (Cathedral and Oda) is in.\n`);
}

async function main(): Promise<void> {
  dotenv.config({ path: path.resolve(__dirname, '../../../../.env'), quiet: true });
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    await seedDemoSalesManager(app);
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
