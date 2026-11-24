import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
const key = () => `idem-${randomBytes(8).toString('hex')}`;

/** `'string?'` means string or null. */
type Kind = 'string' | 'string?' | 'number' | 'boolean' | 'array' | 'object' | 'object?';
function shape(value: unknown, spec: Record<string, Kind>, where: string) {
  expect(value, `${where} is an object`).toBeTypeOf('object');
  const o = value as Record<string, unknown>;
  for (const [k, kind] of Object.entries(spec)) {
    const v = o[k];
    const at = `${where}.${k}`;
    switch (kind) {
      case 'string?':
        expect(
          v === null || typeof v === 'string',
          `${at} is a string or null (got ${typeof v})`,
        ).toBe(true);
        break;
      case 'object?':
        expect(
          v === null || (typeof v === 'object' && !Array.isArray(v)),
          `${at} is an object or null`,
        ).toBe(true);
        break;
      case 'array':
        expect(Array.isArray(v), `${at} is an array`).toBe(true);
        break;
      default:
        expect(typeof v, `${at} is a ${kind}`).toBe(kind);
    }
  }
}

/**
 * The web screens (Phase 2, slice 6) read these fields. The component tests fake the API, so they cannot notice if the
 * real API names a field differently. This replays the till's own sequence against the real API and checks every field
 * the screens depend on, so a rename on either side fails here.
 */
describe('web screens ↔ API contract', () => {
  let t: TestApp;
  let inv: InventoryService;
  let admin: Client;
  let att: Client;
  let cat: string;
  let adminId: string;
  let productId: string;
  let saleId: string;
  let customerId: string;

  beforeAll(async () => {
    t = await startTestApp();
    inv = t.app.get(InventoryService);
    cat = await locationId(t, 'LOC-CAT');
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    const p = await mkProduct(t, { name: 'Contract maize', baseUom: 'KG' });
    productId = p.id;
    await t.prisma.productPrice.create({
      data: {
        productId,
        packId: null,
        sellingPrice: '500',
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        setById: adminId,
      },
    });
    await t.prisma.$transaction((tx) =>
      inv.post(tx, {
        type: 'OPENING',
        productId,
        locationId: cat,
        qty: '100',
        unitCost: '100',
        refType: 'T',
        refId: 'seed',
        createdById: adminId,
      }),
    );
  });
  afterAll(async () => {
    await t?.close();
  });

  const SALE: Record<string, Kind> = {
    id: 'string',
    number: 'string?',
    status: 'string',
    locationId: 'string',
    subtotal: 'string',
    discountTotal: 'string',
    total: 'string',
    paidNow: 'string',
    creditAmount: 'string',
    changeGiven: 'string',
    heldLabel: 'string?',
    customer: 'object?',
    lines: 'array',
    requirements: 'object',
    approvals: 'array',
    priceChanges: 'array',
  };
  const LINE: Record<string, Kind> = {
    id: 'string',
    lineNo: 'number',
    productId: 'string',
    productName: 'string',
    packId: 'string?',
    packName: 'string?',
    qty: 'string',
    unitPrice: 'string',
    discountKind: 'string?',
    discountValue: 'string?',
    discountAmount: 'string',
    lineTotal: 'string',
    needsManagerApproval: 'boolean',
    returnedQty: 'string',
  };

  it('shift: open, current', async () => {
    const open = await att.post('/shifts/open', { locationId: cat, openingFloat: '5000' });
    expect(open.status).toBe(201);
    const SHIFT: Record<string, Kind> = {
      id: 'string',
      locationId: 'string',
      status: 'string',
      openingFloat: 'string',
      openedAt: 'string',
      expectedCashNow: 'string',
      totals: 'object',
    };
    shape(open.body, SHIFT, 'shift');
    const cur = await att.get(`/shifts/current?locationId=${cat}`);
    expect(cur.status).toBe(200);
    shape(cur.body.items[0], SHIFT, 'shifts/current.items[0]');
    shape(cur.body.items[0].totals, { cashSales: 'string' }, 'shift.totals');
  });

  it('product lookup, cart, held list', async () => {
    const found = await att.get(`/products/lookup?q=Contract&locationId=${cat}`);
    expect(found.status).toBe(200);
    shape(
      found.body.items[0],
      {
        id: 'string',
        sku: 'string',
        name: 'string',
        baseUom: 'string',
        allowDecimalQty: 'boolean',
        sellingPrice: 'string?',
        qtyOnHand: 'string',
        packs: 'array',
      },
      'lookup.items[0]',
    );

    const created = await att.post('/sales', { locationId: cat });
    expect(created.status).toBe(201);
    saleId = created.body.id;
    shape(created.body, SALE, 'sale (new)');

    const put = await att.put(`/sales/${saleId}/lines`, { lines: [{ productId, qty: '2' }] });
    expect(put.status).toBe(200);
    shape(put.body, SALE, 'sale');
    shape(put.body.lines[0], LINE, 'sale.lines[0]');
    shape(
      put.body.requirements,
      {
        needsDiscountApproval: 'boolean',
        needsRestrictedApproval: 'boolean',
        discountApproved: 'boolean',
        restrictedApproved: 'boolean',
      },
      'sale.requirements',
    );
    expect(put.body.billDiscount ?? null).toBeNull();

    const held = await att.get(`/sales/held?locationId=${cat}`);
    expect(held.status).toBe(200);
    shape(
      held.body.items[0],
      { id: 'string', heldLabel: 'string?', total: 'string', customer: 'object?' },
      'held.items[0]',
    );

    const labelled = await att.patch(`/sales/${saleId}`, { heldLabel: 'Mr Contract' });
    expect(labelled.status).toBe(200);
    const again = await att.get(`/sales/${saleId}`);
    shape(again.body, SALE, 'sale (resumed)');
  });

  it('customer: create, lookup, set on the sale, list, get', async () => {
    const made = await att.post('/customers', {
      name: 'Contract Customer',
      phone: '08051234567',
      consentSms: true,
    });
    expect(made.status).toBe(201);
    customerId = made.body.id;
    const CUSTOMER: Record<string, Kind> = {
      id: 'string',
      name: 'string',
      phone: 'string?',
      creditStatus: 'string',
      type: 'string',
      outstanding: 'string',
      consentSms: 'boolean',
      consentEmail: 'boolean',
    };
    shape(made.body, CUSTOMER, 'customer (new)');
    const look = await att.get('/customers/lookup?q=Contract');
    shape(
      look.body.items[0],
      { id: 'string', name: 'string', phone: 'string?', creditStatus: 'string' },
      'lookup',
    );
    const withCust = await att.post(`/sales/${saleId}/customer`, { customerId });
    expect(withCust.status).toBe(201);
    shape(
      withCust.body.customer,
      { id: 'string', name: 'string', phone: 'string?', creditStatus: 'string' },
      'sale.customer',
    );
    const list = await att.get('/customers?q=Contract');
    shape(list.body.items[0], { ...CUSTOMER, availableCredit: 'string?' }, 'customers.items[0]');
    const one = await admin.get(`/customers/${customerId}`);
    shape(one.body, CUSTOMER, 'customer');
    const credit = await admin.post(`/customers/${customerId}/credit/approve`, {
      creditLimit: '100000',
    });
    expect(credit.status).toBe(201);
    const approved = await admin.get(`/customers/${customerId}`);
    shape(
      approved.body,
      { creditLimit: 'string', availableCredit: 'string?' },
      'customer (approved, admin)',
    );
    const asAtt = await att.get(`/customers/${customerId}`);
    expect(asAtt.body.creditLimit, 'the attendant must not see the limit').toBeUndefined();
  });

  it('complete (part on credit), receipt, sales list and detail', async () => {
    const done = await att
      .post(`/sales/${saleId}/complete`, {
        payments: [
          { method: 'CASH', amount: '400' },
          { method: 'CREDIT', amount: '600' },
        ],
      })
      .set('Idempotency-Key', key());
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    shape(done.body, SALE, 'completed sale');
    expect(done.body.number).toMatch(/\S/);

    const print = await att.get(`/sales/${saleId}/receipt-print?width=80`);
    expect(print.status).toBe(200);
    expect(print.headers['content-type']).toMatch(/html/);

    const list = await att.get(`/sales?status=COMPLETED&locationId=${cat}`);
    shape(
      list.body,
      { items: 'array', page: 'number', pageSize: 'number', total: 'number' },
      'sales list',
    );
    shape(
      list.body.items[0],
      {
        id: 'string',
        number: 'string?',
        status: 'string',
        total: 'string',
        completedAt: 'string?',
        customer: 'object?',
        locationId: 'string',
      },
      'sales.items[0]',
    );
    const detail = await att.get(`/sales/${saleId}`);
    shape(
      detail.body,
      { ...SALE, payments: 'array', returns: 'array', completedAt: 'string' },
      'sale detail',
    );
    shape(
      detail.body.payments[0],
      { id: 'string', method: 'string', amount: 'string', reference: 'string?' },
      'payments[0]',
    );
  });

  it('returns: create then submit', async () => {
    const detail = await att.get(`/sales/${saleId}`);
    const r = await att.post('/sale-returns', {
      saleId,
      reason: 'Contract test',
      refundMethod: 'CASH',
      lines: [{ saleLineId: detail.body.lines[0].id, qty: '1', restock: true }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    shape(r.body, { id: 'string', status: 'string' }, 'return (new)');
    const sub = await att.post(`/sale-returns/${r.body.id}/submit`);
    expect(sub.status, JSON.stringify(sub.body)).toBe(201);
    shape(sub.body, { status: 'string', number: 'string?' }, 'return (submitted)');
    const after = await att.get(`/sales/${saleId}`);
    shape(
      after.body.returns[0],
      {
        id: 'string',
        number: 'string?',
        status: 'string',
        refundAmount: 'string',
        refundMethod: 'string',
      },
      'sale.returns[0]',
    );
  });

  it('receivables: payment, invoices, aging, statement', async () => {
    const inv1 = await admin.get(`/invoices?customerId=${customerId}&openOnly=true`);
    expect(inv1.status).toBe(200);
    const INVOICE: Record<string, Kind> = {
      id: 'string',
      number: 'string',
      status: 'string',
      amount: 'string',
      amountPaid: 'string',
      balance: 'string',
      issueDate: 'string',
      dueDate: 'string',
      daysPastDue: 'number',
      customer: 'object',
    };
    shape(inv1.body.items[0], INVOICE, 'invoices.items[0]');
    shape(inv1.body.items[0].customer, { id: 'string', name: 'string' }, 'invoice.customer');

    const pay = await admin
      .post('/customer-payments', {
        customerId,
        amount: '100',
        method: 'CASH',
        locationId: cat,
        allocations: [{ invoiceId: inv1.body.items[0].id, amount: '100' }],
      })
      .set('Idempotency-Key', key());
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    shape(pay.body, { id: 'string', number: 'string' }, 'customer payment');
    const pays = await admin.get(`/customers/${customerId}/payments`);
    expect(Array.isArray(pays.body), 'the payments list is a bare array').toBe(true);
    shape(
      pays.body[0],
      { id: 'string', number: 'string', amount: 'string', method: 'string', receivedAt: 'string' },
      'payments.items[0]',
    );

    const aging = await admin.get('/receivables/aging');
    shape(aging.body, { asOf: 'string', totals: 'object', customers: 'array' }, 'aging');
    shape(
      aging.body.totals,
      {
        CURRENT: 'string',
        D1_30: 'string',
        D31_60: 'string',
        D61_90: 'string',
        D90_PLUS: 'string',
        total: 'string',
      },
      'aging.totals',
    );
    shape(
      aging.body.customers[0],
      {
        customer: 'object',
        CURRENT: 'string',
        D1_30: 'string',
        D31_60: 'string',
        D61_90: 'string',
        D90_PLUS: 'string',
        total: 'string',
      },
      'aging.customers[0]',
    );

    const st = await admin.get(`/customers/${customerId}/statement`);
    shape(
      st.body,
      { customer: 'object', openingBalance: 'string', lines: 'array', closingBalance: 'string' },
      'statement',
    );
    shape(
      st.body.lines[0],
      {
        date: 'string',
        kind: 'string',
        reference: 'string',
        debit: 'string',
        credit: 'string',
        balance: 'string',
      },
      'statement.lines[0]',
    );
  });

  it('reminders, reports, export', async () => {
    await admin.post('/reminders/drafts/generate');
    const drafts = await admin.get('/reminders/drafts');
    shape(drafts.body, { items: 'array' }, 'drafts');
    for (const b of drafts.body.items) {
      shape(
        b,
        { id: 'string', status: 'string', createdAt: 'string', counts: 'object', items: 'array' },
        'batch',
      );
      shape(
        b.counts,
        { invoices: 'number', email: 'number', sms: 'number', unreachable: 'number' },
        'batch.counts',
      );
      for (const i of b.items)
        shape(
          i,
          {
            invoiceId: 'string',
            invoiceNumber: 'string',
            customerName: 'string',
            kind: 'string',
            balance: 'string',
            dueDate: 'string',
            channels: 'array',
          },
          'batch.items[]',
        );
    }

    const defs = await att.get('/reports');
    shape(
      defs.body.items[0],
      {
        key: 'string',
        title: 'string',
        module: 'string',
        filters: 'array',
        groups: 'array',
        defaultGroup: 'string',
      },
      'reports[0]',
    );
    const run = await att.get('/reports/sales.daily');
    shape(run.body, { title: 'string', columns: 'array', rows: 'array' }, 'report');
    shape(
      run.body.columns[0],
      { key: 'string', label: 'string', type: 'string' },
      'report.columns[0]',
    );
    const xlsx = await att.get('/reports/sales.daily/export.xlsx');
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);
  });

  it('settings screens: user editor, sign-in history, categories, templates, quick picks, documents', async () => {
    const list = await admin.get('/users');
    expect(list.status).toBe(200);
    const me = list.body.items[0];
    const one = await admin.get(`/users/${me.id}`);
    shape(
      one.body,
      {
        id: 'string',
        name: 'string',
        email: 'string?',
        phone: 'string?',
        role: 'string',
        isAdvisor: 'boolean',
        locationIds: 'array',
        version: 'number',
      },
      'user',
    );
    expect('discountLimitPct' in one.body, 'user.discountLimitPct is sent (null when unset)').toBe(
      true,
    );

    const hist = await admin.get('/auth/login-history');
    shape(hist.body, { items: 'array' }, 'login history');
    for (const e of hist.body.items.slice(0, 2))
      shape(
        e,
        {
          id: 'string',
          at: 'string',
          success: 'boolean',
          ip: 'string?',
          userAgent: 'string?',
          reason: 'string?',
        },
        'login event',
      );

    const cats = await admin.get('/categories?includeInactive=true');
    shape(
      cats.body.items[0] ?? { id: '', name: '', kind: '', isActive: true },
      { id: 'string', name: 'string', kind: 'string', isActive: 'boolean' },
      'category',
    );

    const tpls = await admin.get('/notification-templates');
    shape(
      tpls.body.items[0],
      {
        key: 'string',
        channel: 'string',
        subject: 'string?',
        body: 'string',
        version: 'number',
        versions: 'number',
        updatedAt: 'string',
      },
      'template',
    );

    const fav = await att.get(`/pos/favourites?locationId=${cat}`);
    shape(fav.body, { items: 'array' }, 'favourites');

    const doc = await admin.post('/documents', { kind: 'RECEIPT', entityId: saleId });
    expect(doc.status, JSON.stringify(doc.body)).toBe(201);
    shape(
      doc.body,
      { id: 'string', status: 'string', url: 'string?', error: 'string?' },
      'document',
    );
  });

  it('dashboards and notifications', async () => {
    const DASH: Record<string, Kind> = {
      role: 'string',
      title: 'string',
      placeholder: 'boolean',
      tiles: 'array',
      attention: 'array',
      sections: 'object',
    };
    const mine = await att.get('/dashboards/me?period=week');
    shape(mine.body, DASH, 'attendant dashboard');
    shape(
      mine.body.sections.sales,
      {
        sales: 'number',
        revenue: 'string',
        discounts: 'string',
        returns: 'string',
        netRevenue: 'string',
        byMethod: 'object',
        previousNetRevenue: 'string',
      },
      'sections.sales',
    );
    expect(mine.body.sections.sales.grossProfit, 'attendants never get profit').toBeUndefined();
    expect(mine.body.sections.heldCarts).toBeTypeOf('number');
    const mgr = await admin.get('/dashboards/me');
    shape(mgr.body, DASH, 'admin dashboard');
    expect(mgr.body.sections.sales.grossProfit).toBeTypeOf('string');
    shape(
      mgr.body.sections.receivables,
      {
        total: 'string',
        notYetDue: 'string',
        overdue: 'string',
        overdueCustomers: 'number',
        pausedCustomers: 'number',
        nearLimit: 'array',
      },
      'sections.receivables',
    );
    shape(
      mgr.body.sections.shifts,
      { open: 'number', waitingForApproval: 'number' },
      'sections.shifts',
    );
    expect(mgr.body.range).toMatchObject({ from: expect.any(String), to: expect.any(String) });

    const count = await att.get('/notifications/unread-count');
    shape(count.body, { unread: 'number' }, 'unread-count');
    const list = await att.get('/notifications');
    shape(
      list.body,
      { items: 'array', unread: 'number', total: 'number', page: 'number', pageSize: 'number' },
      'notifications',
    );
    const prefs = await att.get('/notifications/preferences');
    shape(
      prefs.body.items[0],
      {
        type: 'string',
        label: 'string',
        channels: 'array',
        email: 'boolean',
        inApp: 'boolean',
        digest: 'boolean',
        mandatory: 'boolean',
      },
      'preferences[0]',
    );
  });
});
