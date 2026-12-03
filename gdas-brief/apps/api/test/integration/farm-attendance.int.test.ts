import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate, startOfBusinessWeek } from '@gdas/shared';
import { startTestApp, type TestApp } from '../helpers/harness';

const MONEY = /rate|pay|salary|bank|account|gross|net|amount|component/i;
const moneyKeys = (v: unknown, path = ''): string[] =>
  Array.isArray(v)
    ? v.flatMap((x, i) => moneyKeys(x, `${path}[${i}]`))
    : v && typeof v === 'object'
      ? Object.entries(v).flatMap(([k, x]) =>
          MONEY.test(k) ? [`${path}.${k}`] : moneyKeys(x, `${path}.${k}`),
        )
      : [];

/** docs/13 #15: the farm manager enters the week of the farm's weekly-paid workers, and never sees pay. */
describe('attendance at a farm', () => {
  let t: TestApp;
  type Client = Awaited<ReturnType<TestApp['as']>>;
  let ops: Client;
  let akure: Client;
  let ibadan: Client;
  let akureFarm: string;
  let ibadanFarm: string;
  let akureWorker: string;
  let monthly: string;
  let ibadanWorker: string;
  const tag = randomBytes(2).toString('hex');
  const monday = startOfBusinessWeek(businessDate());

  beforeAll(async () => {
    t = await startTestApp();
    const o = await t.createUser({ role: Role.OPS_MANAGER });
    ops = await t.as(o);
    akure = await t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }));
    ibadan = await t.as(
      await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-IBD'] }),
    );
    const farms = (await ops.get('/farms')).body as {
      items: { id: string; name: string; unitId?: string }[];
    };
    akureFarm = farms.items.find((f) => f.name === 'Akure farm')!.id;
    ibadanFarm = farms.items.find((f) => f.name === 'Ibadan farm')!.id;
    const unit = Object.fromEntries((await t.prisma.unit.findMany()).map((u) => [u.code, u.id]));
    const hire = async (code: string, unitId: string, payFrequency: 'WEEKLY' | 'MONTHLY') => {
      const r = await ops.post('/payroll/employees', {
        staffCode: `${code}-${tag}`,
        fullName: `Worker ${code}`,
        designation: 'Farm hand',
        unitId,
        startDate: '2025-01-01',
        payFrequency,
        rateBasis: payFrequency === 'WEEKLY' ? 'DAILY' : 'FIXED',
        bankName: 'GTBank',
        accountNumber: '0123456789',
        bankAccountName: `Worker ${code}`,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body.id as string;
    };
    akureWorker = await hire('AW', unit.AKURE_FARM!, 'WEEKLY');
    monthly = await hire('AM', unit.AKURE_FARM!, 'MONTHLY');
    ibadanWorker = await hire('IW', unit.IBADAN_FARM!, 'WEEKLY');
  });
  afterAll(async () => {
    await t?.close();
  });

  it('lists only the farm’s weekly-paid workers, with no pay, rate or bank detail', async () => {
    const res = await akure.get(`/farms/${akureFarm}/attendance?periodStart=${monday}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const ids = (res.body.workers as { employeeId: string }[]).map((w) => w.employeeId);
    expect(ids).toContain(akureWorker);
    expect(ids).not.toContain(monthly);
    expect(ids).not.toContain(ibadanWorker);
    expect(moneyKeys(res.body)).toEqual([]);
    // another farm's list is not theirs to see
    expect((await akure.get(`/farms/${ibadanFarm}/attendance?periodStart=${monday}`)).status).toBe(
      404,
    );
    // a week starts on a Monday
    const tuesday = new Date(Date.parse(`${monday}T00:00:00Z`) + 86_400_000)
      .toISOString()
      .slice(0, 10);
    expect((await akure.get(`/farms/${akureFarm}/attendance?periodStart=${tuesday}`)).status).toBe(
      400,
    );
  });

  it('the farm manager enters and corrects the week; Ops confirms it, after which the farm cannot change it', async () => {
    const enter = (who: Client, farmId: string, employeeId: string, days: string) =>
      who.put(`/farms/${farmId}/attendance`, {
        employeeId,
        periodStart: monday,
        daysWorked: days,
        overtimeHours: '2',
      });
    const first = await enter(akure, akureFarm, akureWorker, '5');
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toEqual({ employeeId: akureWorker, periodStart: monday, confirmed: false });
    expect((await enter(akure, akureFarm, akureWorker, '6')).status).toBe(200); // a correction
    // not a monthly worker, not another farm's worker, not through another farm
    expect((await enter(akure, akureFarm, monthly, '5')).status).toBe(404);
    expect((await enter(akure, akureFarm, ibadanWorker, '5')).status).toBe(404);
    expect((await enter(ibadan, akureFarm, akureWorker, '5')).status).toBe(404);

    const week = (await akure.get(`/farms/${akureFarm}/attendance?periodStart=${monday}`)).body;
    const mine = week.workers.find((w: { employeeId: string }) => w.employeeId === akureWorker);
    expect(mine.entry).toMatchObject({ daysWorked: '6', overtimeHours: '2', confirmed: false });

    // Ops sees it in payroll, and confirms it
    const payroll = (await ops.get(`/payroll/attendance?periodStart=${monday}&payFrequency=WEEKLY`))
      .body as { employeeId: string; entry: { id: string } | null }[];
    const entry = payroll.find((r) => r.employeeId === akureWorker)!.entry!;
    expect((await ops.post('/payroll/attendance/confirm', { ids: [entry.id] })).status).toBe(200);
    const locked = await enter(akure, akureFarm, akureWorker, '7');
    expect(locked.status).toBe(409);
    expect(JSON.stringify(locked.body)).toMatch(/confirmed/);
    // the farm manager still cannot reach payroll itself
    expect((await akure.get(`/payroll/attendance?periodStart=${monday}`)).status).toBe(403);
    expect(
      await t.prisma.auditLog.count({
        where: { action: 'ATTENDANCE_ENTERED', entityId: entry.id },
      }),
    ).toBe(2);
  });
});
