import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { ReceivablesService } from '../../src/receivables/receivables.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;

describe('customers and receivables (Phase 2, slice 1)', () => {
  let t: TestApp;
  let rec: ReceivablesService;
  let admin: Client;
  let ops: Client;
  let att: Client; // Cathedral attendant
  let attOda: Client;
  let supply: Client;
  let cat: string;
  let oda: string;
  let unitId: string;
  let phoneSeq = 0;

  beforeAll(async () => {
    t = await startTestApp();
    rec = t.app.get(ReceivablesService);
    admin = await t.as(await t.createUser({ role: Role.ADMIN }));
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    attOda = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
    );
    supply = await t.as(await t.createUser({ role: Role.SUPPLY_OFFICER }));
    cat = await locationId(t, 'LOC-CAT');
    oda = await locationId(t, 'LOC-ODA');
    unitId = (await t.prisma.location.findUniqueOrThrow({ where: { id: cat } })).unitId;
  });
  afterAll(async () => {
    await t?.close();
  });

  const phone = () => `0803${String(10_000_000 + ++phoneSeq).slice(1)}`; // 0803 + 7 digits = 11 digits, valid and distinct
  const mkCustomer = async (over: Record<string, unknown> = {}, as: Client = att) => {
    const res = await as.post('/customers', {
      name: `Customer ${phoneSeq + 1}`,
      phone: phone(),
      ...over,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string };
  };
  const approve = (id: string, creditLimit: string) =>
    admin.post(`/customers/${id}/credit/approve`, { creditLimit });
  const invoice = (customerId: string, amount: string, issueDate: string, dueDate: string) =>
    t.prisma.$transaction((tx) =>
      rec.issueInvoice(tx, {
        source: 'STORE_CREDIT_SALE',
        customerId,
        unitId,
        locationId: cat,
        amount,
        issueDate,
        dueDate,
      }),
    );
  const bal = async (invoiceId: string) => {
    const i = await t.prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    return { paid: i.amountPaid.toFixed(2), status: i.status };
  };

  describe('creating and finding customers', () => {
    it('normalises the phone to E.164 and records who captured consent', async () => {
      const res = await att.post('/customers', {
        name: 'Ade Farmer',
        phone: '0803 123 4567',
        email: 'Ade@Example.com',
        consentSms: true,
        consentEmail: true,
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        phone: '+2348031234567',
        email: 'ade@example.com',
        creditStatus: 'CASH_ONLY',
        consentSms: true,
      });
      expect(res.body.consentCapturedAt).toBeTruthy();
      const row = await t.prisma.customer.findUniqueOrThrow({ where: { id: res.body.id } });
      expect(row.consentCapturedById).toBeTruthy();
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'CUSTOMER_CREATED', entityId: res.body.id },
        }),
      ).toBe(1);
    });

    it('a second customer with the same number is refused and the existing one is offered', async () => {
      const first = await mkCustomer({ phone: '08055550001' });
      const res = await att.post('/customers', {
        name: 'Someone else',
        phone: '+234 805 555 0001',
      });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('DUPLICATE');
      expect(res.body.error.details.existingCustomerId).toBe(first.id);
    });

    it('refuses a bad phone number and email consent without an email', async () => {
      expect((await att.post('/customers', { name: 'X', phone: '12345' })).status).toBe(400);
      const r = await att.post('/customers', { name: 'Y', phone: phone(), consentEmail: true });
      expect(r.status).toBe(400);
    });

    it('finds customers by phone (any format) and by name for the POS chip', async () => {
      const c = await mkCustomer({ name: 'Zainab Okafor', phone: '08077770001' });
      const byPhone = await att.get('/customers/lookup?phone=0807 777 0001');
      expect(byPhone.body.items.map((i: { id: string }) => i.id)).toEqual([c.id]);
      const byName = await att.get('/customers/lookup?q=zainab');
      expect(byName.body.items.some((i: { id: string }) => i.id === c.id)).toBe(true);
      expect((await att.get('/customers/lookup')).status).toBe(400);
    });

    it('lists with search and paging', async () => {
      await mkCustomer({ name: 'Searchable Person', phone: '08066660001' });
      const res = await att.get('/customers?q=searchable&pageSize=5');
      expect(res.status).toBe(200);
      expect(res.body.items.length).toBeGreaterThanOrEqual(1);
      expect(res.body.items.every((i: { name: string }) => /searchable/i.test(i.name))).toBe(true);
    });

    it('says when each customer last bought, and counts those recorded from a date', async () => {
      const name = `Visitor ${phoneSeq}`;
      const c = await mkCustomer({ name });
      const shift = await t.prisma.shift.create({
        data: {
          locationId: cat,
          userId: (await t.prisma.user.findFirstOrThrow()).id,
          businessDate: new Date('2026-11-20T00:00:00Z'),
          openingFloat: '0',
        },
      });
      for (const [at, status] of [
        ['2026-11-18T09:00:00.000Z', 'COMPLETED'],
        ['2026-11-20T11:30:00.000Z', 'COMPLETED'],
        ['2026-11-21T08:00:00.000Z', 'VOIDED'],
      ] as const) {
        await t.prisma.sale.create({
          data: {
            locationId: cat,
            shiftId: shift.id,
            cashierId: shift.userId,
            customerId: c.id,
            status,
            number: `R-LV-${at}`,
            subtotal: '1000',
            total: '1000',
            paidNow: '1000',
            completedAt: new Date(at),
            businessDate: new Date(`${at.slice(0, 10)}T00:00:00Z`),
          },
        });
      }
      const res = await att.get(`/customers?q=${encodeURIComponent(name)}`);
      expect(res.status).toBe(200);
      // the voided sale is not a visit
      expect(res.body.items[0].lastVisitAt).toBe('2026-11-20T11:30:00.000Z');
      const quietName = `Never bought ${phoneSeq}`;
      await mkCustomer({ name: quietName });
      const quiet = await att.get(`/customers?q=${encodeURIComponent(quietName)}`);
      expect(quiet.body.items[0].lastVisitAt).toBeNull();

      const all = (await att.get('/customers?pageSize=1')).body.total;
      expect((await att.get('/customers?createdFrom=2000-01-01&pageSize=1')).body.total).toBe(all);
      expect((await att.get('/customers?createdFrom=2999-01-01&pageSize=1')).body.total).toBe(0);
      expect((await att.get('/customers?createdFrom=yesterday')).status).toBe(400);
    });

    it('edits basic details but cannot change credit through the edit endpoint', async () => {
      const c = await mkCustomer();
      const ok = await att.patch(`/customers/${c.id}`, { address: '1 Farm Road' });
      expect(ok.status).toBe(200);
      expect(ok.body.address).toBe('1 Farm Road');
      const sneaky = await att.patch(`/customers/${c.id}`, {
        creditLimit: '1000000',
        creditStatus: 'APPROVED',
      });
      expect(sneaky.status).toBe(400); // strict schema
    });
  });

  describe('who sees what', () => {
    it('attendants see status and available credit but never the limit; Admin and Ops see the limit', async () => {
      const c = await mkCustomer();
      expect((await approve(c.id, '200000')).status).toBe(201);
      await invoice(c.id, '150000', '2026-11-01', '2026-12-01');

      const asAtt = (await att.get(`/customers/${c.id}`)).body;
      expect(asAtt.creditStatus).toBe('APPROVED');
      expect(asAtt.availableCredit).toBe('50000.00'); // C1
      expect(asAtt.outstanding).toBe('150000.00');
      expect(asAtt).not.toHaveProperty('creditLimit');

      for (const who of [admin, ops]) {
        const body = (await who.get(`/customers/${c.id}`)).body;
        expect(body.creditLimit).toBe('200000');
        expect(body.availableCredit).toBe('50000.00');
      }
    });

    it('the supply officer sees only supply buyers, and only name and contact details', async () => {
      const buyer = await mkCustomer({ isSupplyBuyer: true, address: 'Market Rd' });
      const retail = await mkCustomer({ isSupplyBuyer: false });
      const list = (await supply.get('/customers?pageSize=100')).body.items as { id: string }[];
      expect(list.some((i) => i.id === buyer.id)).toBe(true);
      expect(list.some((i) => i.id === retail.id)).toBe(false);
      const one = (await supply.get(`/customers/${buyer.id}`)).body;
      expect(Object.keys(one).sort()).toEqual(
        ['address', 'email', 'id', 'isSupplyBuyer', 'name', 'phone', 'type'].sort(),
      );
      expect((await supply.get(`/customers/${retail.id}`)).status).toBe(404);
    });
  });

  describe('credit control', () => {
    it('only the Admin can approve, change, pause, reinstate; Ops and attendants get 403', async () => {
      const c = await mkCustomer();
      for (const who of [ops, att, supply]) {
        const r = await who.post(`/customers/${c.id}/credit/approve`, { creditLimit: '1000' });
        expect(r.status).toBe(403);
      }
      expect((await ops.post(`/customers/${c.id}/credit/pause`, { reason: 'x' })).status).toBe(403);
    });

    it('approve → change limit → pause → reinstate, each audited, with the state rules enforced', async () => {
      const c = await mkCustomer();
      expect(
        (await admin.post(`/customers/${c.id}/credit/limit`, { creditLimit: '5', reason: 'r' }))
          .status,
      ).toBe(409); // cash-only
      const a = await approve(c.id, '100000');
      expect(a.body).toMatchObject({ creditStatus: 'APPROVED', creditLimit: '100000' });
      expect((await approve(c.id, '5')).status).toBe(409); // already approved

      const l = await admin.post(`/customers/${c.id}/credit/limit`, {
        creditLimit: '150000',
        reason: 'Good payer',
      });
      expect(l.body.creditLimit).toBe('150000');

      const p = await admin.post(`/customers/${c.id}/credit/pause`, { reason: 'Slow to pay' });
      expect(p.body).toMatchObject({ creditStatus: 'PAUSED', pausedReason: 'Slow to pay' });
      expect(
        (await admin.post(`/customers/${c.id}/credit/pause`, { reason: 'again' })).status,
      ).toBe(409);

      const r = await admin.post(`/customers/${c.id}/credit/reinstate`, {});
      expect(r.body).toMatchObject({ creditStatus: 'APPROVED', pausedReason: null });
      expect((await admin.post(`/customers/${c.id}/credit/reinstate`, {})).status).toBe(409);

      const actions = (
        await t.prisma.auditLog.findMany({
          where: { entityType: 'Customer', entityId: c.id },
          orderBy: { at: 'asc' },
        })
      ).map((x) => x.action);
      expect(actions).toEqual([
        'CUSTOMER_CREATED',
        'CREDIT_APPROVED',
        'CREDIT_LIMIT_CHANGED',
        'CREDIT_PAUSED',
        'CREDIT_REINSTATED',
      ]);
    });

    it('the database itself refuses a cash-only customer with a limit', async () => {
      const c = await mkCustomer();
      await expect(
        t.prisma.customer.update({ where: { id: c.id }, data: { creditLimit: 500 } }),
      ).rejects.toThrow();
    });
  });

  describe('customer payments and allocation', () => {
    it('C2: 70,000 over invoices due 1 Oct (40,000) and 15 Oct (50,000) pays 40,000 then 30,000', async () => {
      const c = await mkCustomer();
      const later = await invoice(c.id, '50000', '2026-09-15', '2026-10-15');
      const earlier = await invoice(c.id, '40000', '2026-09-01', '2026-10-01');

      const res = await admin.post('/customer-payments', {
        customerId: c.id,
        amount: '70000',
        method: 'TRANSFER',
        reference: 'TRF-1',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.number).toMatch(/^RCP-\d{4}-\d{6}$/);
      const byInvoice = Object.fromEntries(
        res.body.allocations.map((a: { invoiceId: string; amount: string }) => [
          a.invoiceId,
          a.amount,
        ]),
      );
      expect(byInvoice[earlier.id]).toBe('40000');
      expect(byInvoice[later.id]).toBe('30000');
      expect(res.body.unallocated).toBe('0');
      expect(res.body.customerOutstanding).toBe('20000.00');
      expect(await bal(earlier.id)).toEqual({ paid: '40000.00', status: 'PAID' });
      expect((await bal(later.id)).paid).toBe('30000.00');
    });

    it('what is not allocated stays on the payment and can be allocated later', async () => {
      const c = await mkCustomer();
      const inv1 = await invoice(c.id, '1000', '2026-11-01', '2026-12-01');
      const pay = await admin.post('/customer-payments', {
        customerId: c.id,
        amount: '1500',
        method: 'CASH',
        locationId: cat,
      });
      expect(pay.body.unallocated).toBe('500');
      expect((await bal(inv1.id)).status).toBe('PAID');

      const inv2 = await invoice(c.id, '800', '2026-11-05', '2099-12-05');
      const again = await admin.post(`/customer-payments/${pay.body.id}/allocate`, {
        allocations: [{ invoiceId: inv2.id, amount: '500' }],
      });
      expect(again.status, JSON.stringify(again.body)).toBe(201);
      expect(again.body.unallocated).toBe('0');
      expect(await bal(inv2.id)).toEqual({ paid: '500.00', status: 'PART_PAID' });
      // the same payment cannot be allocated past what it holds
      const over = await admin.post(`/customer-payments/${pay.body.id}/allocate`, {
        allocations: [{ invoiceId: inv2.id, amount: '1' }],
      });
      expect(over.status).toBe(400);
    });

    it('explicit allocations are honoured; allocating more than an invoice balance is refused and changes nothing', async () => {
      const c = await mkCustomer();
      const a = await invoice(c.id, '1000', '2026-11-01', '2026-12-01');
      const b = await invoice(c.id, '2000', '2026-11-02', '2026-12-02');
      const bad = await admin.post('/customer-payments', {
        customerId: c.id,
        amount: '5000',
        method: 'TRANSFER',
        allocations: [{ invoiceId: b.id, amount: '2500' }],
      });
      expect(bad.status).toBe(400);
      expect(await bal(b.id)).toEqual({ paid: '0.00', status: 'ISSUED' });
      expect(await t.prisma.customerPayment.count({ where: { customerId: c.id } })).toBe(0);

      const ok = await admin.post('/customer-payments', {
        customerId: c.id,
        amount: '5000',
        method: 'TRANSFER',
        allocations: [{ invoiceId: b.id, amount: '2000' }],
      });
      expect(ok.status).toBe(201);
      expect(ok.body.unallocated).toBe('3000');
      expect((await bal(a.id)).paid).toBe('0.00'); // not auto-spread
      expect((await bal(b.id)).status).toBe('PAID');
    });

    it('two payments at once never pay an invoice more than it is for', async () => {
      const c = await mkCustomer();
      const inv = await invoice(c.id, '1000', '2026-11-01', '2026-12-01');
      const results = await Promise.all(
        [1, 2, 3].map(() =>
          admin.post('/customer-payments', {
            customerId: c.id,
            amount: '1000',
            method: 'TRANSFER',
          }),
        ),
      );
      expect(results.every((r) => r.status === 201)).toBe(true);
      expect((await bal(inv.id)).paid).toBe('1000.00');
      const unallocated = results.map((r) => Number(r.body.unallocated)).sort();
      expect(unallocated).toEqual([0, 1000, 1000]); // one payment cleared it; the others stayed on account
    });

    it('attendants record payments at their own store only; cash needs a store', async () => {
      const c = await mkCustomer();
      await invoice(c.id, '1000', '2026-11-01', '2026-12-01');
      // cash needs the attendant's own open shift
      const noShift = await att.post('/customer-payments', {
        customerId: c.id,
        amount: '200',
        method: 'CASH',
        locationId: cat,
      });
      expect(noShift.status).toBe(409);
      expect(
        (await att.post('/shifts/open', { locationId: cat, openingFloat: '1000' })).status,
      ).toBe(201);
      const own = await att.post('/customer-payments', {
        customerId: c.id,
        amount: '200',
        method: 'CASH',
        locationId: cat,
      });
      expect(own.status).toBe(201);
      expect(
        (await t.prisma.customerPayment.findUniqueOrThrow({ where: { id: own.body.id } })).shiftId,
      ).toBeTruthy();
      const other = await att.post('/customer-payments', {
        customerId: c.id,
        amount: '200',
        method: 'CASH',
        locationId: oda,
      });
      expect(other.status).toBe(403);
      const none = await att.post('/customer-payments', {
        customerId: c.id,
        amount: '200',
        method: 'TRANSFER',
      });
      expect(none.status).toBe(403); // no location given: an attendant has to say which store
      expect(
        (
          await admin.post('/customer-payments', {
            customerId: c.id,
            amount: '200',
            method: 'CASH',
          })
        ).status,
      ).toBe(400);
      // an attendant at another store cannot read this store's payment
      expect((await attOda.get(`/customer-payments/${own.body.id}`)).status).toBe(403);
      // CREDIT is a sale method, never a payment method
      expect(
        (
          await admin.post('/customer-payments', {
            customerId: c.id,
            amount: '1',
            method: 'CREDIT',
          })
        ).status,
      ).toBe(400);
    });

    it('supply officer cannot record payments or read invoices', async () => {
      const c = await mkCustomer({ isSupplyBuyer: true });
      expect(
        (
          await supply.post('/customer-payments', {
            customerId: c.id,
            amount: '10',
            method: 'TRANSFER',
          })
        ).status,
      ).toBe(403);
      expect((await supply.get('/invoices')).status).toBe(403);
    });
  });

  describe('invoices, aging and statements', () => {
    it('cancels an unpaid invoice (Ops may) but not one with payments; write-off is Admin only', async () => {
      const c = await mkCustomer();
      const unpaid = await invoice(c.id, '700', '2026-11-01', '2026-12-01');
      const cancelled = await ops.post(`/invoices/${unpaid.id}/cancel`, {
        reason: 'Entered twice',
      });
      expect(cancelled.body.status).toBe('CANCELLED');

      const part = await invoice(c.id, '900', '2026-11-01', '2026-12-01');
      await admin.post('/customer-payments', {
        customerId: c.id,
        amount: '100',
        method: 'TRANSFER',
      });
      expect((await ops.post(`/invoices/${part.id}/cancel`, { reason: 'x' })).status).toBe(409);

      expect((await ops.post(`/invoices/${part.id}/write-off`, { reason: 'x' })).status).toBe(403);
      const wo = await admin.post(`/invoices/${part.id}/write-off`, {
        reason: 'Customer cannot be found',
      });
      expect(wo.status, JSON.stringify(wo.body)).toBe(201);
      expect(wo.body.status).toBe('WRITTEN_OFF');
      expect((await att.get(`/customers/${c.id}`)).body.outstanding).toBe('0.00'); // written-off balance no longer owed
    });

    it('outstanding counts every source, but not cancelled or written-off invoices', async () => {
      const c = await mkCustomer();
      await invoice(c.id, '100', '2026-11-01', '2026-12-01');
      await t.prisma.$transaction((tx) =>
        rec.issueInvoice(tx, {
          source: 'SUPPLY',
          customerId: c.id,
          unitId,
          supplyOrderId: `so-${c.id}`,
          amount: '250',
          issueDate: '2026-11-02',
        }),
      );
      expect(Number((await att.get(`/customers/${c.id}`)).body.outstanding)).toBe(350);
    });

    it('issuing an invoice defaults the due date to issue date + credit terms (30 days)', async () => {
      const c = await mkCustomer();
      const inv = await t.prisma.$transaction((tx) =>
        rec.issueInvoice(tx, {
          source: 'STORE_CREDIT_SALE',
          customerId: c.id,
          unitId,
          amount: '10',
          issueDate: '2026-11-21',
        }),
      );
      expect(inv.dueDate.toISOString().slice(0, 10)).toBe('2026-12-21');
      expect(inv.number).toMatch(/^INV-\d{4}-\d{6}$/);
    });

    it('the database refuses an invoice paid beyond its amount or a due date before the issue date', async () => {
      const c = await mkCustomer();
      const inv = await invoice(c.id, '100', '2026-11-01', '2026-12-01');
      await expect(
        t.prisma.invoice.update({ where: { id: inv.id }, data: { amountPaid: 100.01 } }),
      ).rejects.toThrow();
      await expect(invoice(c.id, '100', '2026-11-01', '2026-10-01')).rejects.toThrow();
    });

    it('aging puts balances in current, 1–30, 31–60, 61–90 and 90+ buckets', async () => {
      const c = await mkCustomer({ name: 'Aging Customer' });
      const today = new Date();
      const iso = (daysAgo: number) =>
        new Date(today.getTime() - daysAgo * 86_400_000).toISOString().slice(0, 10);
      await invoice(c.id, '100', iso(100), iso(-5)); // not yet due
      await invoice(c.id, '200', iso(100), iso(10)); // 10 days past due
      await invoice(c.id, '400', iso(100), iso(45));
      await invoice(c.id, '800', iso(100), iso(75));
      await invoice(c.id, '1600', iso(200), iso(120));
      const res = await ops.get(`/receivables/aging?customerId=${c.id}`);
      expect(res.status).toBe(200);
      expect(res.body.customers).toHaveLength(1);
      expect(res.body.customers[0]).toMatchObject({
        CURRENT: '100.00',
        D1_30: '200.00',
        D31_60: '400.00',
        D61_90: '800.00',
        D90_PLUS: '1600.00',
        total: '3100.00',
      });
      expect((await att.get('/receivables/aging')).status).toBe(403);
    });

    it('a statement lists invoices and payments with a running balance', async () => {
      const c = await mkCustomer();
      await invoice(c.id, '1000', '2026-11-01', '2026-12-01');
      await admin.post('/customer-payments', {
        customerId: c.id,
        amount: '400',
        method: 'TRANSFER',
      });
      const res = await admin.get(`/customers/${c.id}/statement`);
      expect(res.status).toBe(200);
      expect(
        res.body.lines.map((l: { kind: string; balance: string }) => [l.kind, l.balance]),
      ).toEqual([
        ['INVOICE', '1000.00'],
        ['PAYMENT', '600.00'],
      ]);
      expect(res.body.closingBalance).toBe('600.00');
      expect((await att.get(`/customers/${c.id}/statement`)).status).toBe(403);
    });
  });

  describe('consent, opt-out and merge', () => {
    it('granting consent records who and when; an opt-out is kept separately and consent again clears it', async () => {
      const c = await mkCustomer({ email: 'a@b.co' });
      const granted = await att.post(`/customers/${c.id}/consent`, {
        consentSms: true,
        consentEmail: true,
      });
      expect(granted.body).toMatchObject({ consentSms: true, consentEmail: true });
      const out = await att.post(`/customers/${c.id}/opt-out`, { channel: 'SMS', optedOut: true });
      expect(out.body.optedOutSmsAt).toBeTruthy();
      const again = await att.post(`/customers/${c.id}/consent`, {
        consentSms: true,
        consentEmail: true,
      });
      expect(again.body.optedOutSmsAt).toBeNull();
    });

    it('consent for email needs an email on record', async () => {
      const c = await mkCustomer();
      expect(
        (await att.post(`/customers/${c.id}/consent`, { consentSms: false, consentEmail: true }))
          .status,
      ).toBe(400);
    });

    it('merge is Admin only, moves invoices and payments, keeps consent, frees the phone and retires the duplicate', async () => {
      const keep = await mkCustomer({ name: 'Real Name', phone: '08099990001' });
      const dup = await mkCustomer({
        name: 'Real Name (dup)',
        phone: '08099990002',
        email: 'dup@x.co',
        consentEmail: true,
      });
      const inv = await invoice(dup.id, '500', '2026-11-01', '2026-12-01');
      await admin.post('/customer-payments', {
        customerId: dup.id,
        amount: '100',
        method: 'TRANSFER',
      });

      expect(
        (await ops.post(`/customers/${keep.id}/merge`, { sourceId: dup.id, reason: 'dup' })).status,
      ).toBe(403);
      expect(
        (await admin.post(`/customers/${keep.id}/merge`, { sourceId: keep.id, reason: 'x' }))
          .status,
      ).toBe(400);

      const res = await admin.post(`/customers/${keep.id}/merge`, {
        sourceId: dup.id,
        reason: 'Same person',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({
        email: 'dup@x.co',
        consentEmail: true,
        outstanding: '400.00',
      });
      expect((await t.prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).customerId).toBe(
        keep.id,
      );
      const retired = await t.prisma.customer.findUniqueOrThrow({ where: { id: dup.id } });
      expect(retired).toMatchObject({ isActive: false, mergedIntoId: keep.id, phone: null });
      // the freed number can be used again
      expect(
        (await att.post('/customers', { name: 'New owner', phone: '08099990002' })).status,
      ).toBe(201);
      // and a merged record cannot be merged twice
      expect(
        (await admin.post(`/customers/${keep.id}/merge`, { sourceId: dup.id, reason: 'again' }))
          .status,
      ).toBe(409);
    });

    it('a customer who still owes money cannot be deactivated', async () => {
      const c = await mkCustomer();
      await invoice(c.id, '100', '2026-11-01', '2026-12-01');
      expect((await ops.patch(`/customers/${c.id}`, { isActive: false })).status).toBe(409);
    });
  });
});
