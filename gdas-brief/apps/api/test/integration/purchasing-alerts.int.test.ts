import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { PayablesService } from '../../src/purchasing/payables.service';
import { PurchasingAlertsService } from '../../src/purchasing/purchasing-alerts.service';
import { NotificationsService } from '../../src/notifications/notifications.service';
import type { SmsProvider } from '../../src/notifications/providers/providers';
import { SmsBalanceService } from '../../src/notifications/sms-balance.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SettingsService } from '../../src/settings/settings.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const date = (bd: string) => new Date(`${bd}T00:00:00Z`);

/** Phase 3, slice 6: late and unsent orders, vendor payments due, and the SMS balance warning. */
describe('purchasing alerts and the SMS balance warning', () => {
  let t: TestApp;
  let alerts: PurchasingAlertsService;
  let notifications: NotificationsService;
  let settings: SettingsService;
  let admin: Client;
  let adminId: string;
  let opsId: string;
  let attId: string;
  let cat: string;
  let n = 0;
  const today = businessDate();

  beforeAll(async () => {
    t = await startTestApp();
    notifications = t.app.get(NotificationsService);
    settings = t.app.get(SettingsService);
    alerts = new PurchasingAlertsService(
      t.app.get(PrismaService),
      notifications,
      settings,
      t.app.get(PayablesService),
    );
    cat = await locationId(t, 'LOC-CAT');
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    opsId = (await t.createUser({ role: Role.OPS_MANAGER })).id;
    attId = (await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] })).id;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await t?.close();
  });

  // ---- fixtures ------------------------------------------------------------------------------------------------
  const vendor = async () => {
    const r = await admin.post('/vendors', { name: `Alert Vendor ${++n}` });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return { id: r.body.id as string, name: r.body.name as string };
  };
  /** An approved order for a new vendor; `state` moves it on. */
  const order = async (
    state: Partial<{
      status:
        | 'SENT'
        | 'CONFIRMED'
        | 'PARTIALLY_RECEIVED'
        | 'RECEIVED'
        | 'CLOSED'
        | 'CANCELLED'
        | 'APPROVED';
      promised: string | null;
      expected: string | null;
      approvedHoursAgo: number;
      total: string;
    }> = {},
  ) => {
    const v = await vendor();
    const p = await mkProduct(t, { name: `Alert item ${++n}` });
    const pack = await t.prisma.productPack.create({
      data: {
        productId: p.id,
        name: 'carton',
        uom: 'EACH',
        unitsPerPack: '1',
        isPurchasable: true,
      },
    });
    const r = await admin.post('/purchase-orders', {
      vendorId: v.id,
      deliveryLocationId: cat,
      lines: [{ productId: p.id, packId: pack.id, qtyPacks: '2', unitPrice: '1000' }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((await admin.post(`/purchase-orders/${r.body.id}/approve`)).status).toBe(201);
    const status = state.status ?? 'SENT';
    const po = await t.prisma.purchaseOrder.update({
      where: { id: r.body.id },
      data: {
        status,
        ...(status === 'APPROVED' ? {} : { sentAt: new Date() }),
        ...(status === 'CANCELLED' ? { cancelReason: 'Test cancellation' } : {}),
        promisedDate: state.promised ? date(state.promised) : null,
        expectedDate: state.expected ? date(state.expected) : null,
        ...(state.approvedHoursAgo !== undefined
          ? { approvedAt: new Date(Date.now() - state.approvedHoursAgo * 3_600_000) }
          : {}),
        ...(state.total ? { total: state.total } : {}),
      },
    });
    return { id: po.id, number: po.number, vendor: v };
  };
  const bell = (userId: string, type: string, entityId?: string) =>
    t.prisma.inAppNotification.findMany({
      where: { userId, type, ...(entityId ? { entityId } : {}) },
    });
  const dispatches = (prefix: string) =>
    t.prisma.alertDispatch.count({ where: { key: { startsWith: prefix } } });

  // ============================================================================== late orders
  describe('late orders', () => {
    it('tells Admin and Operations Manager about an order past its promised date, and nobody else', async () => {
      const o = await order({ promised: addDays(today, -3) });
      await alerts.lateScan();
      for (const id of [adminId, opsId]) {
        const rows = await bell(id, 'alert.po_late', o.id);
        expect(rows, id).toHaveLength(1);
        expect(rows[0]!.title).toBe(`Late order ${o.number}`);
        expect(rows[0]!.body).toContain(o.vendor.name);
        expect(rows[0]!.body).toContain('3 days ago');
        expect(rows[0]!.link).toBe(`/purchasing/orders/${o.id}`);
        expect(
          await t.prisma.outboundMessage.count({
            where: { userId: id, templateKey: 'alert.po_late', entityId: o.id },
          }),
        ).toBe(1);
      }
      expect(await bell(attId, 'alert.po_late', o.id)).toHaveLength(0);
    });

    it('uses the promised date when there is one, otherwise the expected date', async () => {
      const promisedFuture = await order({
        promised: addDays(today, 5),
        expected: addDays(today, -9),
      });
      const expectedPast = await order({ promised: null, expected: addDays(today, -1) });
      const noDates = await order({ promised: null, expected: null });
      const dueToday = await order({ promised: today });
      await alerts.lateScan();
      expect(await bell(adminId, 'alert.po_late', promisedFuture.id)).toHaveLength(0);
      expect(await bell(adminId, 'alert.po_late', expectedPast.id)).toHaveLength(1);
      expect(await bell(adminId, 'alert.po_late', noDates.id)).toHaveLength(0);
      expect(await bell(adminId, 'alert.po_late', dueToday.id)).toHaveLength(0); // due today is not yet late
    });

    it('covers sent, confirmed and part-delivered orders, and not drafts, received, closed or cancelled ones', async () => {
      const past = addDays(today, -2);
      const yes = [
        await order({ status: 'SENT', promised: past }),
        await order({ status: 'CONFIRMED', promised: past }),
        await order({ status: 'PARTIALLY_RECEIVED', promised: past }),
      ];
      const no = [
        await order({ status: 'RECEIVED', promised: past }),
        await order({ status: 'CLOSED', promised: past }),
        await order({ status: 'CANCELLED', promised: past }),
        await order({ status: 'APPROVED', promised: past }),
      ];
      await alerts.lateScan();
      for (const o of yes)
        expect(await bell(adminId, 'alert.po_late', o.id), o.number).toHaveLength(1);
      for (const o of no)
        expect(await bell(adminId, 'alert.po_late', o.id), o.number).toHaveLength(0);
    });

    it('says it once a day: a second run the same day is silent, the next day it says it again', async () => {
      const o = await order({ promised: addDays(today, -1) });
      await alerts.lateScan();
      await alerts.lateScan();
      expect(await bell(adminId, 'alert.po_late', o.id)).toHaveLength(1);
      await alerts.lateScan(addDays(today, 1));
      expect(await bell(adminId, 'alert.po_late', o.id)).toHaveLength(2);
    });

    it('stops once the order is received', async () => {
      const o = await order({ promised: addDays(today, -1) });
      await t.prisma.purchaseOrder.update({ where: { id: o.id }, data: { status: 'RECEIVED' } });
      await alerts.lateScan(addDays(today, 2));
      expect(await bell(adminId, 'alert.po_late', o.id)).toHaveLength(0);
    });

    it('if telling fails, the day is not used up: the next run tells them', async () => {
      const o = await order({ promised: addDays(today, -1) });
      vi.spyOn(notifications, 'notify').mockRejectedValueOnce(new Error('the mail system is down'));
      await alerts.lateScan();
      expect(await bell(adminId, 'alert.po_late', o.id)).toHaveLength(0);
      expect(
        await t.prisma.alertDispatch.count({ where: { key: `po_late:${o.id}:${today}` } }),
      ).toBe(0);
      vi.restoreAllMocks();
      await alerts.lateScan();
      expect(await bell(adminId, 'alert.po_late', o.id)).toHaveLength(1);
    });

    it('two scans at once tell each person once', async () => {
      const o = await order({ promised: addDays(today, -1) });
      await Promise.all([alerts.lateScan(), alerts.lateScan()]);
      expect(await bell(adminId, 'alert.po_late', o.id)).toHaveLength(1);
      expect(await bell(opsId, 'alert.po_late', o.id)).toHaveLength(1);
    });
  });

  // ============================================================================== approved but not sent
  describe('approved orders nobody has sent', () => {
    it('after 24 hours an order within the Operations Manager’s limit is flagged to Admin and Ops', async () => {
      const o = await order({ status: 'APPROVED', approvedHoursAgo: 30, total: '150000.00' });
      await alerts.lateScan();
      for (const id of [adminId, opsId]) {
        const rows = await bell(id, 'alert.po_unsent', o.id);
        expect(rows, id).toHaveLength(1);
        expect(rows[0]!.title).toBe(`Order ${o.number} has not been sent`);
        expect(rows[0]!.body).toContain('30 hours ago');
      }
      expect(await bell(attId, 'alert.po_unsent', o.id)).toHaveLength(0);
    });

    it('an order above the limit is flagged to Admin only: only Admin can send it', async () => {
      const o = await order({ status: 'APPROVED', approvedHoursAgo: 30, total: '250000.00' });
      await alerts.lateScan();
      expect(await bell(adminId, 'alert.po_unsent', o.id)).toHaveLength(1);
      expect(await bell(opsId, 'alert.po_unsent', o.id)).toHaveLength(0);
    });

    it('exactly at the limit is still the Operations Manager’s to send', async () => {
      const o = await order({ status: 'APPROVED', approvedHoursAgo: 30, total: '200000.00' });
      await alerts.lateScan();
      expect(await bell(opsId, 'alert.po_unsent', o.id)).toHaveLength(1);
    });

    it('does not flag a recently approved order, or one that has been sent', async () => {
      const fresh = await order({ status: 'APPROVED', approvedHoursAgo: 2 });
      const sent = await order({ status: 'SENT', approvedHoursAgo: 48 });
      await alerts.lateScan();
      expect(await bell(adminId, 'alert.po_unsent', fresh.id)).toHaveLength(0);
      expect(await bell(adminId, 'alert.po_unsent', sent.id)).toHaveLength(0);
    });

    it('follows the setting for how many hours to wait', async () => {
      const o = await order({ status: 'APPROVED', approvedHoursAgo: 3 });
      await alerts.lateScan();
      expect(await bell(adminId, 'alert.po_unsent', o.id)).toHaveLength(0);
      await settings.set('purchasing.unsentReminderHours', 1, new Date(), adminId);
      try {
        await alerts.lateScan();
        expect(await bell(adminId, 'alert.po_unsent', o.id)).toHaveLength(1);
      } finally {
        await new Promise((r) => setTimeout(r, 5));
        await settings.set('purchasing.unsentReminderHours', 24, new Date(), adminId);
      }
    });

    it('says it once a day', async () => {
      const o = await order({ status: 'APPROVED', approvedHoursAgo: 30 });
      await alerts.lateScan();
      await alerts.lateScan();
      expect(await bell(adminId, 'alert.po_unsent', o.id)).toHaveLength(1);
      expect(await dispatches(`po_unsent:${o.id}:`)).toBe(1);
    });
  });

  // ============================================================================== vendor payments due
  describe('vendor payments due', () => {
    let seq = 0;
    const invoice = async (o: {
      due: string;
      amount?: string;
      paid?: string;
      status?: 'UNPAID' | 'PART_PAID' | 'PAID' | 'OVERDUE' | 'CANCELLED';
      vendor?: { id: string; name: string };
    }) => {
      const v = o.vendor ?? (await vendor());
      const inv = await t.prisma.vendorInvoice.create({
        data: {
          vendorId: v.id,
          invoiceNo: `DUE-${Date.now()}-${++seq}`,
          invoiceDate: date(addDays(o.due, -30) > today ? today : addDays(o.due, -30)),
          dueDate: date(o.due),
          amount: o.amount ?? '10000.00',
          amountPaid: o.paid ?? '0',
          status: o.status ?? 'UNPAID',
          enteredById: adminId,
          ...(o.status === 'CANCELLED' ? { cancelReason: 'Entered twice' } : {}),
        },
      });
      return { id: inv.id, invoiceNo: inv.invoiceNo, vendor: v };
    };
    const forInvoice = async (userId: string, inv: { invoiceNo: string }) =>
      (await bell(userId, 'alert.vendor_payment_due')).filter((m) =>
        m.body.includes(inv.invoiceNo),
      );
    const status = async (id: string) =>
      (await t.prisma.vendorInvoice.findUniqueOrThrow({ where: { id } })).status;

    it('lists what is due in the next 3 days, due today and overdue, in one message per person, with what is still owed', async () => {
      const soon = await invoice({ due: addDays(today, 2), amount: '10000.00' });
      const now = await invoice({ due: today, amount: '5000.00' });
      const late = await invoice({
        due: addDays(today, -5),
        amount: '8000.00',
        paid: '3000.00',
        status: 'PART_PAID',
      });
      const r = await alerts.vendorDueScan();
      expect(r.announced).toBeGreaterThanOrEqual(3);
      const msgs = await forInvoice(adminId, soon);
      expect(msgs).toHaveLength(1);
      const body = msgs[0]!.body;
      for (const inv of [soon, now, late]) expect(body).toContain(inv.invoiceNo);
      expect(body).toContain(`${soon.vendor.name}, invoice ${soon.invoiceNo}: ₦10,000.00 due `);
      expect(body).toContain(`invoice ${now.invoiceNo}: ₦5,000.00 due today`);
      expect(body).toContain(`invoice ${late.invoiceNo}: ₦5,000.00 overdue by 5 days`); // 8,000 less 3,000 paid
      expect(msgs[0]!.title).toMatch(/vendor invoices to pay \(\d+ overdue\)$/);
      expect(msgs[0]!.link).toBe('/purchasing/payables');
      expect((await forInvoice(opsId, soon)).length).toBe(1);
      expect(await forInvoice(attId, soon)).toHaveLength(0);
      const mail = await t.prisma.outboundMessage.findMany({
        where: { userId: opsId, templateKey: 'alert.vendor_payment_due' },
      });
      expect(mail.some((m) => m.body.includes(soon.invoiceNo))).toBe(true);
    });

    it('leaves out what is not due soon, what is paid, what is cancelled, and what is fully settled', async () => {
      const far = await invoice({ due: addDays(today, 10) });
      const paid = await invoice({
        due: addDays(today, -2),
        amount: '1000.00',
        paid: '1000.00',
        status: 'PAID',
      });
      const cancelled = await invoice({ due: addDays(today, -2), status: 'CANCELLED' });
      const settledButOpen = await invoice({
        due: addDays(today, -2),
        amount: '1000.00',
        paid: '1000.00',
        status: 'UNPAID',
      });
      await invoice({ due: today }); // so a message exists
      await alerts.vendorDueScan();
      for (const inv of [far, paid, cancelled, settledButOpen])
        expect(await forInvoice(adminId, inv), inv.invoiceNo).toHaveLength(0);
    });

    it('marks overdue invoices overdue in the stored status too', async () => {
      const late = await invoice({ due: addDays(today, -4) });
      const soon = await invoice({ due: addDays(today, 1) });
      const r = await alerts.vendorDueScan();
      expect(r.markedOverdue).toBeGreaterThanOrEqual(1);
      expect(await status(late.id)).toBe('OVERDUE');
      expect(await status(soon.id)).toBe('UNPAID');
    });

    it('announces an invoice once a day in each state: a second run is silent, a new invoice is announced alone', async () => {
      const first = await invoice({ due: addDays(today, 1) });
      await alerts.vendorDueScan();
      const before = (await bell(adminId, 'alert.vendor_payment_due')).length;
      const quiet = await alerts.vendorDueScan();
      expect(quiet.announced).toBe(0);
      expect((await bell(adminId, 'alert.vendor_payment_due')).length).toBe(before);
      const second = await invoice({ due: addDays(today, 2) });
      await alerts.vendorDueScan();
      expect(await forInvoice(adminId, second)).toHaveLength(1);
      expect(await forInvoice(adminId, first)).toHaveLength(1); // not repeated in the new message
    });

    it('the next day an unpaid invoice is announced again, as overdue once it is late', async () => {
      const inv = await invoice({ due: today });
      await alerts.vendorDueScan();
      await alerts.vendorDueScan(addDays(today, 1));
      const msgs = await forInvoice(adminId, inv);
      expect(msgs).toHaveLength(2);
      expect(msgs.some((m) => m.body.includes('overdue by 1 day'))).toBe(true);
    });

    it('follows the setting for how many days ahead to warn', async () => {
      const inv = await invoice({ due: addDays(today, 6) });
      await alerts.vendorDueScan();
      expect(await forInvoice(adminId, inv)).toHaveLength(0);
      await settings.set('purchasing.vendorDueWarnDays', 7, new Date(), adminId);
      try {
        await alerts.vendorDueScan();
        expect(await forInvoice(adminId, inv)).toHaveLength(1);
      } finally {
        await new Promise((r) => setTimeout(r, 5));
        await settings.set('purchasing.vendorDueWarnDays', 3, new Date(), adminId);
      }
    });

    it('if telling fails, the scan fails and the invoices are announced on the next run', async () => {
      const inv = await invoice({ due: addDays(today, 1) });
      vi.spyOn(notifications, 'notify').mockRejectedValueOnce(new Error('the mail system is down'));
      await expect(alerts.vendorDueScan()).rejects.toThrow('the mail system is down');
      expect(await forInvoice(adminId, inv)).toHaveLength(0);
      vi.restoreAllMocks();
      await alerts.vendorDueScan();
      expect(await forInvoice(adminId, inv)).toHaveLength(1);
    });
  });

  // ============================================================================== SMS balance
  describe('the SMS balance warning', () => {
    const service = (balance: number | Error, off: string | null = null) =>
      new SmsBalanceService(t.app.get(PrismaService), notifications, settings, {
        send: async () => ({ providerMessageId: 'x' }),
        balance: async () => {
          if (balance instanceof Error) throw balance;
          return { balance, currency: 'NGN' };
        },
        problem: async () => off,
      } satisfies SmsProvider);
    const lowAlerts = (userId: string) => bell(userId, 'alert.sms_balance_low');

    it('says nothing while the balance is at or above the warning level', async () => {
      const before = (await lowAlerts(adminId)).length;
      for (const b of [1000, 5000]) {
        const r = await service(b).check(`2030-01-0${b === 1000 ? 1 : 2}`);
        expect(r).toMatchObject({ low: false, announced: false, threshold: 1000 });
      }
      expect((await lowAlerts(adminId)).length).toBe(before);
    });

    it('below the level, tells every Admin by the bell and by email, and nobody else', async () => {
      const day = '2030-02-01';
      const r = await service(250).check(day);
      expect(r).toEqual({
        balance: 250,
        currency: 'NGN',
        threshold: 1000,
        low: true,
        announced: true,
      });
      const rows = await lowAlerts(adminId);
      const row = rows.find((x) => x.body.includes('250 NGN'));
      expect(row).toBeDefined();
      expect(row!.title).toBe('The SMS balance is low');
      expect(
        await t.prisma.outboundMessage.count({
          where: { userId: adminId, templateKey: 'alert.sms_balance_low' },
        }),
      ).toBeGreaterThanOrEqual(1);
      expect(await lowAlerts(opsId)).toHaveLength(0);
      expect(await lowAlerts(attId)).toHaveLength(0);
    });

    it('says it once a day', async () => {
      const day = '2030-03-01';
      const first = await service(100).check(day);
      const second = await service(100).check(day);
      expect([first.announced, second.announced]).toEqual([true, false]);
      const next = await service(100).check('2030-03-02');
      expect(next.announced).toBe(true);
    });

    it('checks nothing while no SMS company is set up', async () => {
      const r = await service(new Error('not asked'), 'Text messages are off').check('2030-05-01');
      expect(r).toMatchObject({ balance: null, low: false, announced: false });
    });

    it('if the gateway cannot be reached the check fails, so the Jobs screen shows it', async () => {
      await expect(service(new Error('the gateway is down')).check('2030-04-01')).rejects.toThrow(
        'the gateway is down',
      );
      expect(await dispatches('sms_balance:2030-04-01')).toBe(0);
    });

    it('if telling fails the day is not used up', async () => {
      const day = '2030-05-01';
      vi.spyOn(notifications, 'notify').mockRejectedValueOnce(new Error('the mail system is down'));
      await expect(service(100).check(day)).rejects.toThrow('the mail system is down');
      expect(await dispatches(`sms_balance:${day}`)).toBe(0);
      vi.restoreAllMocks();
      expect((await service(100).check(day)).announced).toBe(true);
    });
  });
});
