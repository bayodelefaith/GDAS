import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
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
const absent = (o: object, keys: string[], where: string) => {
  for (const k of keys) expect(o, `${where} must not carry ${k}`).not.toHaveProperty(k);
};

/**
 * The Phase 3 screens read these fields. The component tests fake the API, so they cannot notice if the real API names a
 * field differently, or sends a price to someone who must not have it. This replays the purchasing sequence against the
 * real API as the people who do it, and checks every field the screens depend on.
 */
describe('purchasing screens ↔ API contract', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let att: Client;
  let cat: string;
  let adminId: string;
  let vendorId: string;
  let productId: string;
  let packId: string;
  let poId: string;
  let grnId: string;
  let invoiceId: string;
  let paymentId: string;
  const tag = randomBytes(3).toString('hex');

  beforeAll(async () => {
    t = await startTestApp();
    cat = await locationId(t, 'LOC-CAT');
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    const p = await mkProduct(t, { name: `Contract drench ${tag}` });
    productId = p.id;
    packId = (
      await t.prisma.productPack.create({
        data: { productId, name: 'carton', uom: 'EACH', unitsPerPack: '12', isPurchasable: true },
      })
    ).id;
    await t.prisma.reorderSetting.create({ data: { productId, locationId: cat, minLevel: '10' } });
  });
  afterAll(async () => {
    await t?.close();
  });

  it('vendors and what they sell', async () => {
    const v = await admin.post('/vendors', {
      name: `Contract Vendor ${tag}`,
      phones: ['08031234567'],
      emails: ['orders@contract.example'],
      paymentTermsDays: 14,
      bankName: 'GTBank',
      bankAccountNo: '0123456789',
    });
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    vendorId = v.body.id;
    const vp = await admin.post(`/vendors/${vendorId}/products`, {
      productId,
      packId,
      price: '5000',
      leadTimeDays: 5,
      isPreferred: true,
    });
    expect(vp.status, JSON.stringify(vp.body)).toBe(201);

    const list = await ops.get('/vendors').query({ q: tag });
    shape(
      list.body,
      { items: 'array', page: 'number', pageSize: 'number', total: 'number' },
      'vendors',
    );
    shape(
      list.body.items[0],
      {
        id: 'string',
        name: 'string',
        isActive: 'boolean',
        phones: 'array',
        emails: 'array',
        paymentTermsDays: 'number',
        productCount: 'number',
        contactPerson: 'string?',
      },
      'vendors.items[0]',
    );
    const one = await ops.get(`/vendors/${vendorId}`);
    shape(
      one.body,
      {
        id: 'string',
        name: 'string',
        accountNumber: 'string?',
        bankName: 'string?',
        bankAccountName: 'string?',
        categoryKinds: 'array',
        version: 'number',
        isActive: 'boolean',
        paymentTermsText: 'string?',
        taxId: 'string?',
        notes: 'string?',
        address: 'string?',
      },
      'vendor',
    );
    expect(one.body.accountNumber).toBe('0123456789');
    expect(one.body.phones).toEqual(['+2348031234567']); // the server normalises what the form sends as typed

    const products = await ops.get(`/vendors/${vendorId}/products`);
    const l = products.body.items[0];
    shape(
      l,
      {
        id: 'string',
        isPreferred: 'boolean',
        isActive: 'boolean',
        price: 'string',
        priceEffectiveFrom: 'string?',
        upcomingPrice: 'object?',
        history: 'array',
        leadTimeDays: 'number',
        minOrderQty: 'string?',
        product: 'object',
        pack: 'object',
      },
      'listing',
    );
    shape(
      l.product,
      { id: 'string', name: 'string', sku: 'string', baseUom: 'string' },
      'listing.product',
    );
    shape(l.pack, { id: 'string', name: 'string', unitsPerPack: 'string' }, 'listing.pack');
    // Store staff cannot see vendors at all.
    expect((await att.get('/vendors')).status).toBe(403);
  });

  it('the product search the item picker uses carries packs with the flags it filters on', async () => {
    const r = await ops.get('/products').query({ q: `Contract drench ${tag}`, pageSize: 8 });
    const p = r.body.items[0];
    shape(
      p,
      {
        id: 'string',
        sku: 'string',
        name: 'string',
        baseUom: 'string',
        tracksBatch: 'boolean',
        packs: 'array',
      },
      'products.items[0]',
    );
    shape(
      p.packs[0],
      { id: 'string', name: 'string', isPurchasable: 'boolean', isActive: 'boolean' },
      'products.items[0].packs[0]',
    );
    const store = await att.get('/products').query({ q: `Contract drench ${tag}`, pageSize: 8 });
    expect(store.body.items[0].packs.some((k: { isPurchasable: boolean }) => k.isPurchasable)).toBe(
      true,
    );
  });

  it('the reorder list: managers see vendor and price, store staff only whether a vendor exists', async () => {
    const item = (r: { body: { items: { productId: string }[] } }) =>
      r.body.items.find((i) => i.productId === productId)!;
    const spec = {
      productId: 'string',
      sku: 'string',
      name: 'string',
      baseUom: 'string',
      locationId: 'string',
      locationName: 'string',
      qtyOnHand: 'string',
      minLevel: 'string',
      qtyOnOpenPos: 'string',
      pack: 'object?',
      suggestion: 'object?',
    } as const;
    const m = item(await ops.get('/inventory/reorder-list'));
    shape(m, { ...spec, vendor: 'object?', price: 'string?' }, 'reorder (manager)');
    expect(m).not.toHaveProperty('hasVendor');
    expect((m as unknown as { vendor: { name: string } }).vendor.name).toBe(
      `Contract Vendor ${tag}`,
    );
    shape(
      (m as unknown as { pack: object }).pack,
      { id: 'string', name: 'string', unitsPerPack: 'string' },
      'reorder.pack',
    );
    const s = item(await att.get('/inventory/reorder-list'));
    shape(s, { ...spec, hasVendor: 'boolean' }, 'reorder (attendant)');
    absent(s, ['vendor', 'price'], 'reorder (attendant)');
  });

  it('an attendant makes a draft from the reorder list; the manager sees it with prices, the attendant without', async () => {
    const r = await att.post('/inventory/reorder-list/draft-pos', {
      items: [{ productId, locationId: cat, qtyPacks: '3' }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    shape(r.body, { orders: 'array', skipped: 'array' }, 'draft-pos');
    shape(
      r.body.orders[0],
      {
        id: 'string',
        number: 'string',
        vendorId: 'string',
        locationId: 'string',
        lineCount: 'number',
      },
      'draft-pos.orders[0]',
    );
    poId = r.body.orders[0].id;

    const mine = await att.get('/purchase-orders');
    const row = mine.body.items.find((o: { id: string }) => o.id === poId);
    shape(
      row,
      {
        id: 'string',
        number: 'string',
        displayNumber: 'string',
        status: 'string',
        vendor: 'object',
        deliveryLocation: 'object?',
        deliverToPiggery: 'boolean',
        expectedDate: 'string?',
        lineCount: 'number',
        splitFlagged: 'boolean',
        createdById: 'string',
      },
      'po list row',
    );
    absent(row, ['total'], 'po list row (attendant)');
    // The list's own count must survive the money filter, or the screen cannot page or count.
    shape(
      mine.body,
      { items: 'array', page: 'number', pageSize: 'number', total: 'number' },
      'po list (attendant)',
    );
    const att1 = await att.get(`/purchase-orders/${poId}`);
    shape(
      att1.body,
      {
        version: 'number',
        unpricedLines: 'number',
        status: 'string',
        lines: 'array',
        displayNumber: 'string',
        createdById: 'string',
        orderDate: 'string',
      },
      'po (attendant)',
    );
    absent(att1.body, ['total', 'subtotal', 'needsAdmin', 'openApprovalId'], 'po (attendant)');
    absent(att1.body.lines[0], ['unitPrice', 'lineTotal'], 'po line (attendant)');
    shape(
      att1.body.lines[0],
      {
        id: 'string',
        lineNo: 'number',
        qtyPacks: 'string',
        qtyReceivedPacks: 'string',
        product: 'object',
        pack: 'object',
      },
      'po line',
    );
    shape(
      att1.body.lines[0].product,
      { id: 'string', name: 'string', sku: 'string', baseUom: 'string' },
      'po line product',
    );
    shape(
      att1.body.lines[0].pack,
      { id: 'string', name: 'string', unitsPerPack: 'string' },
      'po line pack',
    );

    const mgr = await ops.get(`/purchase-orders/${poId}`);
    shape(
      mgr.body,
      {
        total: 'string',
        subtotal: 'string',
        needsAdmin: 'boolean',
        splitFlagged: 'boolean',
        promisedDate: 'string?',
        notes: 'string?',
        cancelReason: 'string?',
      },
      'po (manager)',
    );
    shape(mgr.body.lines[0], { unitPrice: 'string?', lineTotal: 'string?' }, 'po line (manager)');
    const list = await ops.get('/purchase-orders');
    shape(
      list.body.items.find((o: { id: string }) => o.id === poId),
      { total: 'string' },
      'po list row (manager)',
    );
    // The attendant's own order only: another attendant, and the manager-only extras, stay out of reach.
    expect((await att.get(`/purchase-orders/${poId}/messages`)).status).toBe(403);
  });

  it('approve, then the Send screen preview, send; messages for the order', async () => {
    expect((await ops.post(`/purchase-orders/${poId}/approve`)).status).toBe(201);
    const pre = await ops.get(`/purchase-orders/${poId}/send-preview`);
    expect(pre.status, JSON.stringify(pre.body)).toBe(200);
    shape(
      pre.body,
      {
        poNumber: 'string',
        status: 'string',
        mode: 'string',
        vendor: 'object',
        email: 'object?',
        sms: 'object?',
      },
      'send-preview',
    );
    shape(
      pre.body.vendor,
      { id: 'string', name: 'string', emails: 'array', phones: 'array' },
      'send-preview.vendor',
    );
    shape(
      pre.body.email,
      { to: 'array', cc: 'array', subject: 'string', body: 'string' },
      'send-preview.email',
    );
    shape(pre.body.sms, { to: 'array', body: 'string' }, 'send-preview.sms');

    const sent = await ops
      .post(`/purchase-orders/${poId}/send`, { emailTo: pre.body.email.to, smsTo: pre.body.sms.to })
      .set('Idempotency-Key', key());
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    shape(sent.body, { messageIds: 'array' }, 'send result');
    const msgs = await ops.get(`/purchase-orders/${poId}/messages`);
    shape(
      msgs.body.items[0],
      {
        id: 'string',
        channel: 'string',
        toAddress: 'string',
        subject: 'string?',
        status: 'string',
        lastError: 'string?',
        createdAt: 'string',
      },
      'po message',
    );
    const revs = await ops.get(`/purchase-orders/${poId}/revisions`);
    shape(revs.body, { items: 'array' }, 'revisions');
  });

  it('receiving: the open orders, then a receipt that the storekeeper posts', async () => {
    const open = await att.get('/goods-receipts/open-orders');
    const o = open.body.items.find((x: { id: string }) => x.id === poId);
    shape(
      o,
      {
        id: 'string',
        number: 'string',
        revision: 'number',
        status: 'string',
        vendor: 'object',
        deliveryLocation: 'object?',
        deliverToPiggery: 'boolean',
        expectedDate: 'string?',
        promisedDate: 'string?',
        lines: 'array',
      },
      'open order',
    );
    shape(
      o.lines[0],
      {
        id: 'string',
        lineNo: 'number',
        qtyPacks: 'string',
        remainingPacks: 'string',
        product: 'object',
        pack: 'object',
      },
      'open order line',
    );
    shape(
      o.lines[0].product,
      { id: 'string', name: 'string', tracksBatch: 'boolean', tracksExpiry: 'boolean' },
      'open order line product',
    );
    shape(
      o.lines[0].pack,
      { id: 'string', name: 'string', unitsPerPack: 'string' },
      'open order line pack',
    );
    absent(
      JSON.stringify(o).includes('unitPrice') ? { unitPrice: 1 } : {},
      ['unitPrice'],
      'open order',
    );

    const g = await att.post('/goods-receipts', {
      poId,
      lines: [
        {
          poLineId: o.lines[0].id,
          qtyPacks: o.lines[0].remainingPacks,
          condition: 'OK',
          photoFileIds: [],
        },
      ],
    });
    expect(g.status, JSON.stringify(g.body)).toBe(201);
    grnId = g.body.id;
    expect(
      (await att.post(`/goods-receipts/${grnId}/post`).set('Idempotency-Key', key())).status,
    ).toBe(201);

    const list = await att.get('/goods-receipts');
    shape(
      list.body.items.find((x: { id: string }) => x.id === grnId),
      {
        id: 'string',
        number: 'string',
        status: 'string',
        vendor: 'object?',
        location: 'object?',
        toPiggery: 'boolean',
        po: 'object?',
        receivedAt: 'string?',
        lineCount: 'number',
        costConfirmed: 'boolean',
      },
      'grn list row',
    );

    const staff = await att.get(`/goods-receipts/${grnId}`);
    shape(
      staff.body,
      {
        number: 'string',
        status: 'string',
        vendor: 'object?',
        location: 'object?',
        toPiggery: 'boolean',
        po: 'object?',
        businessDate: 'string?',
        vendorInvoiceNo: 'string?',
        deliveryNoteNo: 'string?',
        notes: 'string?',
        overReceiptReason: 'string?',
        costConfirmed: 'boolean',
        version: 'number',
        lines: 'array',
      },
      'grn',
    );
    shape(
      staff.body.lines[0],
      {
        id: 'string',
        lineNo: 'number',
        qtyPacks: 'string',
        batchNo: 'string?',
        expiryDate: 'string?',
        condition: 'string',
        note: 'string?',
        product: 'object',
        pack: 'object',
      },
      'grn line',
    );
    absent(staff.body.lines[0], ['unitCostPerBase'], 'grn line (storekeeper)');

    const mgr = await ops.get(`/goods-receipts/${grnId}`);
    shape(mgr.body.lines[0], { unitCostPerBase: 'string?' }, 'grn line (manager)');
    shape(
      mgr.body.lines[0].pack,
      { id: 'string', name: 'string', unitsPerPack: 'string' },
      'grn line pack (manager)',
    );
    expect(Number(mgr.body.lines[0].unitCostPerBase) * 12).toBeCloseTo(5000, 2); // the screen turns it back into a price per pack
  });

  it('vendor invoices, matching, payments, credit, aging and the statement', async () => {
    const inv = await ops.post('/vendor-invoices', {
      vendorId,
      invoiceNo: `INV-${tag}`,
      invoiceDate: '2026-11-01',
      amount: '16500',
      grnIds: [grnId],
      poIds: [poId],
      lines: [{ productId, packId, qtyPacks: '3', unitPrice: '5500' }],
    });
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    invoiceId = inv.body.id;
    shape(
      inv.body,
      {
        id: 'string',
        vendor: 'object',
        invoiceNo: 'string',
        invoiceDate: 'string',
        dueDate: 'string',
        amount: 'string',
        amountPaid: 'string',
        balance: 'string',
        writtenOffAmount: 'string',
        status: 'string',
        daysPastDue: 'number',
        matchStatus: 'string',
        matchDetail: 'object?',
        varianceAcknowledgedAt: 'string?',
        vatAmount: 'string?',
        whtAmount: 'string?',
        fileId: 'string?',
        notes: 'string?',
        cancelReason: 'string?',
        writeOffReason: 'string?',
        version: 'number',
        lines: 'array',
        orders: 'array',
        receipts: 'array',
      },
      'invoice',
    );
    expect(inv.body.matchStatus).toBe('PRICE_VARIANCE'); // ₦5,500 billed against ₦5,000 agreed
    shape(
      inv.body.matchDetail,
      { expected: 'string?', differencePct: 'string?', issues: 'array' },
      'invoice.matchDetail',
    );
    const issue = inv.body.matchDetail.issues[0];
    shape(
      issue,
      {
        productId: 'string',
        packId: 'string',
        kind: 'string',
        invoicedPrice: 'string',
        agreedPrice: 'string',
        pct: 'string',
      },
      'match issue',
    );
    shape(
      inv.body.lines[0],
      {
        lineNo: 'number',
        qtyPacks: 'string',
        unitPrice: 'string',
        product: 'object',
        pack: 'object',
      },
      'invoice line',
    );
    shape(inv.body.orders[0], { id: 'string', number: 'string' }, 'invoice order');
    shape(inv.body.receipts[0], { id: 'string', number: 'string' }, 'invoice receipt');

    const list = await ops
      .get('/vendor-invoices')
      .query({ vendorId, openOnly: 'true', pageSize: 100 });
    shape(
      list.body.items[0],
      {
        id: 'string',
        vendor: 'object',
        invoiceNo: 'string',
        dueDate: 'string',
        amount: 'string',
        amountPaid: 'string',
        balance: 'string',
        status: 'string',
        daysPastDue: 'number',
        matchStatus: 'string',
      },
      'invoice list row',
    );

    // Paying a mismatched invoice asks for confirmation, in the shape the screen reads.
    const refused = await ops
      .post('/vendor-payments', {
        vendorId,
        amount: '16500',
        method: 'CASH',
        acknowledgeVariance: false,
      })
      .set('Idempotency-Key', key());
    expect(refused.status).toBe(409);
    expect(refused.body.error.details.needsAcknowledgement).toBe(true);
    shape(
      refused.body.error.details.invoices[0],
      { id: 'string', invoiceNo: 'string', matchStatus: 'string' },
      'needsAcknowledgement.invoices[0]',
    );

    const pay = await ops
      .post('/vendor-payments', {
        vendorId,
        amount: '20000',
        method: 'TRANSFER',
        reference: 'TRF-1',
        acknowledgeVariance: true,
      })
      .set('Idempotency-Key', key());
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    paymentId = pay.body.id;
    shape(
      pay.body,
      {
        id: 'string',
        number: 'string',
        vendor: 'object',
        paidAt: 'string',
        amount: 'string',
        method: 'string',
        reference: 'string?',
        notes: 'string?',
        unallocated: 'string',
        allocations: 'array',
      },
      'payment',
    );
    shape(
      pay.body.allocations[0],
      { id: 'string', amount: 'string', invoice: 'object' },
      'payment.allocations[0]',
    );
    shape(
      pay.body.allocations[0].invoice,
      { id: 'string', invoiceNo: 'string' },
      'payment.allocations[0].invoice',
    );
    expect(pay.body.unallocated).toBe('3500.00');
    const plist = await ops.get('/vendor-payments').query({ vendorId });
    shape(
      plist.body.items[0],
      {
        id: 'string',
        number: 'string',
        vendor: 'object',
        paidAt: 'string',
        amount: 'string',
        method: 'string',
        unallocated: 'string',
      },
      'payment list row',
    );

    // Credit from a return is used through the same shape.
    const note = await t.prisma.vendorCreditNote.create({
      data: { vendorId, amount: '1000', createdById: adminId, note: 'Returned goods' },
    });
    const credits = await ops.get(`/vendors/${vendorId}/credit-notes`);
    shape(
      credits.body.items[0],
      {
        id: 'string',
        amount: 'string',
        appliedAmount: 'string',
        remaining: 'string',
        vendorReturn: 'object?',
        note: 'string?',
        createdAt: 'string',
      },
      'credit note',
    );
    expect(credits.body.items[0].id).toBe(note.id);

    const aging = await ops.get('/payables/aging');
    shape(aging.body, { asOf: 'string', totals: 'object', vendors: 'array' }, 'aging');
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

    const st = await ops.get(`/vendors/${vendorId}/statement`);
    shape(
      st.body,
      {
        vendor: 'object',
        openingBalance: 'string',
        closingBalance: 'string',
        openInvoices: 'number',
        overdue: 'string',
        lines: 'array',
        orders: 'array',
        receipts: 'array',
      },
      'statement',
    );
    shape(
      st.body.lines[0],
      {
        date: 'string',
        kind: 'string',
        reference: 'string',
        owed: 'string',
        paid: 'string',
        balance: 'string',
      },
      'statement line',
    );
    shape(
      st.body.orders[0],
      { id: 'string', number: 'string', status: 'string', orderDate: 'string', total: 'string' },
      'statement order',
    );
    shape(
      st.body.receipts[0],
      { id: 'string', number: 'string', receivedOn: 'string?', order: 'string?' },
      'statement receipt',
    );
    expect(st.body.vendor).toMatchObject({ id: vendorId });

    // Store staff cannot see any of it.
    for (const path of [
      '/vendor-invoices',
      '/vendor-payments',
      '/payables/aging',
      `/vendors/${vendorId}/statement`,
    ])
      expect((await att.get(path)).status, path).toBe(403);
    expect((await att.get(`/vendor-invoices/${invoiceId}`)).status).toBe(403);
    expect(paymentId).toBeTruthy();
  });

  it('vendor returns', async () => {
    const r = await ops.post('/vendor-returns', {
      vendorId,
      grnId,
      locationId: cat,
      reason: 'Two cartons damaged',
      lines: [{ productId, qtyBase: '24' }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    // A draft has no number until it is sent for approval; the screen calls it "Draft return".
    expect(r.body.number).toBeNull();
    shape(
      r.body,
      {
        id: 'string',
        number: 'string?',
        status: 'string',
        vendor: 'object',
        location: 'object',
        grnId: 'string?',
        reason: 'string',
        creditAmount: 'string?',
        createdById: 'string',
        createdAt: 'string',
        lines: 'array',
        creditNotes: 'array',
      },
      'return',
    );
    shape(
      r.body.lines[0],
      { id: 'string', product: 'object', batch: 'object?', qtyBase: 'string', unitCost: 'string?' },
      'return line',
    );
    const list = await ops.get('/vendor-returns');
    expect(list.body.items.some((x: { id: string }) => x.id === r.body.id)).toBe(true);
  });

  it('the message log and the Jobs screen', async () => {
    const list = await admin
      .get('/messages')
      .query({ entityType: 'PurchaseOrder', entityId: poId });
    shape(
      list.body,
      { items: 'array', page: 'number', pageSize: 'number', total: 'number' },
      'messages',
    );
    shape(
      list.body.items[0],
      {
        id: 'string',
        channel: 'string',
        templateKey: 'string',
        to: 'array',
        cc: 'array',
        toName: 'string?',
        subject: 'string?',
        status: 'string',
        attempts: 'number',
        lastError: 'string?',
        sentAt: 'string?',
        deliveredAt: 'string?',
        createdAt: 'string',
        customer: 'object?',
        vendor: 'object?',
      },
      'message row',
    );
    const one = await admin.get(`/messages/${list.body.items[0].id}`);
    shape(
      one.body,
      {
        body: 'string',
        templateVersion: 'number',
        providerMessageId: 'string?',
        attachments: 'array',
        resends: 'array',
      },
      'message',
    );
    const bal = await admin.get('/messages/sms-balance');
    shape(
      bal.body,
      {
        balance: 'number',
        currency: 'string',
        threshold: 'number',
        low: 'boolean',
        error: 'string?',
      },
      'sms balance',
    );

    const jobs = await admin.get('/jobs');
    expect(jobs.body.items.length).toBeGreaterThan(5);
    shape(
      jobs.body.items[0],
      {
        name: 'string',
        label: 'string',
        description: 'string',
        when: 'string',
        pattern: 'string',
        canRunNow: 'boolean',
        nextRunAt: 'string?',
        failuresLast7Days: 'number',
        lastRun: 'object?',
      },
      'job',
    );
    const runs = await admin.get('/jobs/alerts-expiry-scan/runs');
    shape(runs.body, { items: 'array', total: 'number' }, 'job runs');
    const status = await admin.get('/jobs/status');
    shape(status.body, { queues: 'array' }, 'queues');
  });
});
