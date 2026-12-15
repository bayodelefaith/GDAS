import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { startTestApp, type TestApp } from '../helpers/harness';

type Client = Awaited<ReturnType<TestApp['as']>>;

/** D37: entries recorded on a phone without signal and sent later. */
describe('entries recorded without signal', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let akure: Client;
  let ibadan: Client;
  let akureFarm: string;
  let opsId: string;
  let akureId: string;
  const today = businessDate();

  const newTask = async (title: string) => {
    const r = await akure.post('/farm-tasks', { farmId: akureFarm, title, dueDate: today });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return (r.body as { id: string }).id;
  };
  /** A request as the phone sends it when the signal comes back. */
  const sent = (
    who: Client,
    path: string,
    entry: string,
    body: object = {},
    recordedAt?: string,
    label?: string,
  ) => {
    const req = who.post(path, body).set('X-Offline-Entry', entry);
    if (recordedAt) req.set('X-Offline-Recorded-At', recordedAt);
    if (label) req.set('X-Offline-Label', encodeURIComponent(label));
    return req;
  };

  beforeAll(async () => {
    t = await startTestApp();
    admin = await t.as(await t.createUser({ role: Role.ADMIN }));
    const o = await t.createUser({ role: Role.OPS_MANAGER });
    opsId = o.id;
    ops = await t.as(o);
    const a = await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] });
    akureId = a.id;
    akure = await t.as(a);
    ibadan = await t.as(
      await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-IBD'] }),
    );
    const farms = (await admin.get('/farms')).body as { items: { id: string; name: string }[] };
    akureFarm = farms.items.find((f) => f.name === 'Akure farm')!.id;
  });
  afterAll(async () => {
    await t?.close();
  });

  it('saves an entry once however many times it arrives, at the time it was really recorded', async () => {
    const task = await newTask('Weed the north block');
    const entry = randomUUID();
    const when = new Date(Date.now() - 2 * 24 * 3600_000).toISOString();

    const first = await sent(akure, `/farm-tasks/${task}/complete`, entry, {}, when);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    // The answer was lost on the way back, so the phone sends it again: same answer, nothing done twice.
    const again = await sent(akure, `/farm-tasks/${task}/complete`, entry, {}, when);
    expect(again.status).toBe(200);
    expect(again.headers['idempotent-replay']).toBe('true');
    expect(again.body).toEqual(first.body);

    const row = await t.prisma.farmTask.findUniqueOrThrow({ where: { id: task } });
    expect(row.status).toBe('DONE');
    expect(row.completedAt?.toISOString()).toBe(when);
    const stored = await t.prisma.offlineEntry.findUniqueOrThrow({ where: { id: entry } });
    expect(stored).toMatchObject({ status: 'DONE', userId: akureId, attempts: 1 });
    expect(stored.recordedAt.toISOString()).toBe(when);
  });

  it('takes a phone clock that runs ahead as now', async () => {
    const task = await newTask('Check the drip lines');
    const before = Date.now();
    const r = await sent(
      akure,
      `/farm-tasks/${task}/complete`,
      randomUUID(),
      {},
      new Date(Date.now() + 3 * 24 * 3600_000).toISOString(),
    );
    expect(r.status).toBe(200);
    const row = await t.prisma.farmTask.findUniqueOrThrow({ where: { id: task } });
    expect(row.completedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(row.completedAt!.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it('refuses the header on anything that needs a live check, and a reused reference', async () => {
    const r = await sent(akure, '/crop-cycles', randomUUID(), { farmId: akureFarm });
    expect(r.status).toBe(400);
    expect((r.body as { error: { message: string } }).error.message).toMatch(/without signal/);
    expect((await sent(akure, '/farm-tasks', 'short', {})).status).toBe(400);

    const task = await newTask('Mulch the beds');
    const entry = randomUUID();
    expect((await sent(akure, `/farm-tasks/${task}/complete`, entry)).status).toBe(200);
    // The same reference for something else is a fault on the phone, never a second save.
    const other = await newTask('Stake the tomatoes');
    expect((await sent(akure, `/farm-tasks/${other}/complete`, entry)).status).toBe(400);
    // Nor can another person replay someone's entry.
    expect((await sent(ibadan, `/farm-tasks/${task}/complete`, entry)).status).toBe(400);
  });

  it('keeps a refused entry for the person, the Admin and the Operations Manager, until it is discarded', async () => {
    const task = await newTask('Spray the edges');
    expect((await akure.post(`/farm-tasks/${task}/cancel`, {})).status).toBe(200);
    const entry = randomUUID();
    const r = await sent(
      akure,
      `/farm-tasks/${task}/complete`,
      entry,
      {},
      undefined,
      'Task done: Spray the edges',
    );
    expect(r.status).toBe(409);

    type Refused = {
      items: { id: string; label: string; errorMessage: string; userName: string }[];
    };
    const mine = (await akure.get('/offline-entries/refused')).body as Refused;
    expect(mine.items.find((i) => i.id === entry)).toMatchObject({
      label: 'Task done: Spray the edges',
      errorMessage: 'This task is already dealt with.',
    });
    expect(
      ((await ops.get('/offline-entries/refused')).body as Refused).items.some(
        (i) => i.id === entry,
      ),
    ).toBe(true);
    expect(
      ((await ibadan.get('/offline-entries/refused')).body as Refused).items.some(
        (i) => i.id === entry,
      ),
    ).toBe(false);
    expect(
      await t.prisma.inAppNotification.count({
        where: { userId: opsId, type: 'alert.field_entry_failed' },
      }),
    ).toBeGreaterThanOrEqual(1);

    // Sent again with the same answer: the Admin and Operations Manager are not told twice.
    const notesBefore = await t.prisma.inAppNotification.count({
      where: { userId: opsId, type: 'alert.field_entry_failed' },
    });
    expect((await sent(akure, `/farm-tasks/${task}/complete`, entry)).status).toBe(409);
    expect(
      await t.prisma.inAppNotification.count({
        where: { userId: opsId, type: 'alert.field_entry_failed' },
      }),
    ).toBe(notesBefore);

    expect((await ibadan.post(`/offline-entries/${entry}/discard`)).status).toBe(403);
    expect((await akure.post(`/offline-entries/${entry}/discard`)).status).toBe(200);
    expect(
      ((await akure.get('/offline-entries/refused')).body as Refused).items.some(
        (i) => i.id === entry,
      ),
    ).toBe(false);
    const resent = await sent(akure, `/farm-tasks/${task}/complete`, entry);
    expect(resent.status).toBe(409);
    expect((resent.body as { error: { details: { offline: string } } }).error.details.offline).toBe(
      'DISCARDED',
    );
  });

  it('a live save whose answer was lost is not made twice when the phone sends it again', async () => {
    const task = await newTask('Turn the compost');
    const entry = randomUUID();
    const live = await akure
      .post(`/farm-tasks/${task}/complete`)
      .set('X-Offline-Entry', entry)
      .set('X-Offline-Live', '1');
    expect(live.status).toBe(200);
    // The phone never heard back, kept it, and sends it when the signal returns.
    const later = await sent(akure, `/farm-tasks/${task}/complete`, entry);
    expect(later.status).toBe(200);
    expect(later.headers['idempotent-replay']).toBe('true');

    // A live attempt that is refused leaves nothing for the office to chase: the person saw it on the form.
    const refused = randomUUID();
    const r = await akure
      .post(`/farm-tasks/${task}/complete`)
      .set('X-Offline-Entry', refused)
      .set('X-Offline-Live', '1');
    expect(r.status).toBe(409);
    expect(await t.prisma.offlineEntry.findUnique({ where: { id: refused } })).toBeNull();
  });

  it('a saved entry cannot be discarded', async () => {
    const task = await newTask('Clear the ditch');
    const entry = randomUUID();
    expect((await sent(akure, `/farm-tasks/${task}/complete`, entry)).status).toBe(200);
    expect((await ops.post(`/offline-entries/${entry}/discard`)).status).toBe(409);
  });
});
