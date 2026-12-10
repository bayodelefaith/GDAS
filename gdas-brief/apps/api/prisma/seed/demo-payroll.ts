/**
 * Demo staff for payroll (development and testing only): a handful of made-up employees across the units, paid monthly and
 * weekly, so a payroll run can be tried end to end. Two are left with something to fix, so the run's checks show:
 * one has no bank details, one has no pay set up.
 *
 * It goes through the application's own employee service (encryption, audit, the pay saved as a pay component). It runs at
 * the end of the demo seed, and can be run alone on a database that already has the demo data; it skips itself when the
 * demo staff are already there.
 */
import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import dotenv from 'dotenv';
import { createEmployeeSchema, salaryComponentSchema } from '@gdas/shared';
import { AppModule } from '../../src/app.module';
import { loadAuthUser } from '../../src/auth/auth-user.loader';
import { EmployeesService } from '../../src/payroll/employees.service';
import { PrismaService } from '../../src/prisma/prisma.service';

const ADMIN_EMAIL = 'admin@demo.gdas.test';
const MARKER_CODE = 'DEMO-001';

type App = Awaited<ReturnType<typeof NestFactory.createApplicationContext>>;

const STAFF = [
  {
    staffCode: MARKER_CODE,
    fullName: 'Chiamaka Eze',
    designation: 'Store manager',
    unit: 'CATHEDRAL',
    payFrequency: 'MONTHLY',
    pay: '180000.00',
    extra: [
      ['HOUSING', 'Housing', '40000.00'],
      ['TRANSPORT', 'Transport', '20000.00'],
    ],
    bank: ['GTBank', '0123450001'],
  },
  {
    staffCode: 'DEMO-002',
    fullName: 'Ibrahim Musa',
    designation: 'Store assistant',
    unit: 'ODA',
    payFrequency: 'MONTHLY',
    pay: '95000.00',
    bank: ['Access Bank', '0123450002'],
  },
  {
    // No bank details: the run shows "Missing bank details" for this person.
    staffCode: 'DEMO-003',
    fullName: 'Funke Adeyemi',
    designation: 'Farm supervisor',
    unit: 'AKURE_FARM',
    payFrequency: 'MONTHLY',
    pay: '120000.00',
  },
  {
    staffCode: 'DEMO-004',
    fullName: 'Segun Ojo',
    designation: 'Farm hand (paid by the day)',
    unit: 'AKURE_FARM',
    payFrequency: 'WEEKLY',
    rateBasis: 'DAILY',
    pay: '4500.00',
    bank: ['First Bank', '0123450004'],
  },
  {
    // No pay entered: the run shows "No pay set up" with a link to set it.
    staffCode: 'DEMO-005',
    fullName: 'Blessing Okafor',
    designation: 'Driver',
    unit: 'SUPPLY',
    payFrequency: 'MONTHLY',
    bank: ['UBA', '0123450005'],
  },
] as const;

export async function seedDemoPayroll(app: App): Promise<void> {
  if (process.env.NODE_ENV === 'production')
    throw new Error('The demo staff are for development only and will not run in production.');
  const prisma = app.get(PrismaService);
  if (await prisma.employee.findUnique({ where: { staffCode: MARKER_CODE } })) {
    process.stdout.write('The demo staff are already in this database. Nothing was changed.\n');
    return;
  }
  const adminRow = await prisma.user.findUnique({ where: { email: ADMIN_EMAIL } });
  if (!adminRow) throw new Error(`Run the demo seed first: there is no ${ADMIN_EMAIL}.`);
  const admin = (await loadAuthUser(prisma, adminRow.id, 'demo-seed'))!;
  const employees = app.get(EmployeesService, { strict: false });
  const units = new Map((await prisma.unit.findMany()).map((u) => [u.code, u.id]));
  process.stdout.write('Seeding demo staff for payroll…\n');

  const startDate = '2025-01-06';
  for (const s of STAFF) {
    const bank = 'bank' in s ? s.bank : undefined;
    const row = await employees.create(
      createEmployeeSchema.parse({
        staffCode: s.staffCode,
        fullName: s.fullName,
        designation: s.designation,
        unitId: units.get(s.unit)!,
        startDate,
        payFrequency: s.payFrequency,
        rateBasis: 'rateBasis' in s ? s.rateBasis : 'FIXED',
        ...('pay' in s ? { pay: s.pay } : {}),
        email: `${s.fullName.toLowerCase().replace(/\s+/g, '.')}@demo.gdas.test`,
        ...(bank ? { bankName: bank[0], accountNumber: bank[1], bankAccountName: s.fullName } : {}),
      }),
      admin,
    );
    for (const [type, name, amount] of 'extra' in s ? s.extra : [])
      await employees.addComponent(
        row.id,
        salaryComponentSchema.parse({
          type,
          name,
          amount,
          isPensionable: true,
          effectiveFrom: startDate,
        }),
        admin,
      );
    process.stdout.write(`  ${s.staffCode} ${s.fullName}\n`);
  }
  process.stdout.write('Demo staff are in. Make a payroll run under Payroll to try it.\n');
}

async function main(): Promise<void> {
  dotenv.config({ path: path.resolve(__dirname, '../../../../.env'), quiet: true });
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    await seedDemoPayroll(app);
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
