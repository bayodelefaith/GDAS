import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { DocumentDataService } from '../../src/pdf/document-data.service';
import { renderTemplate } from '../../src/pdf/render';
import { startTestApp, type TestApp } from '../helpers/harness';
import { mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
type Body = Record<string, unknown>;
const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

interface Order {
  id: string;
  version: number;
  status: string;
  invoiceId: string | null;
  lines: { id: string; qtyAcceptedKg: string | null }[];
}
interface Sourced {
  lines: { sourcings: { id: string }[] }[];
}

/** Phase 5, slice 5c: invoicing a delivered supply order, its payment, and paying the outside sources. Made-up content. */
describe('supply invoices and paying sources', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let officer: Client;
  let attendant: Client;
  const tag = randomBytes(2).toString('hex');
  const today = businessDate();
  let tomatoes: { id: string };
  let buyer: string;
  let cathedral: string;
  let supplyUnit: string;

  const id = (r: { body: unknown }) => (r.body as { id: string }).id;
  const body = (r: { body: unknown }) => r.body as Order;
  const get = async (orderId: string) => body(await ops.get(`/supply-orders/${orderId}`));
  const newOrder = async (kg: string, over: Body = {}) => {
    const r = await officer.post('/supply-orders', {
      destinationType: 'EXTERNAL_BUYER',
      customerId: buyer,
      lines: [{ productId: tomatoes.id, qtyRequestedKg: kg }],
      ...over,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return body(r);
  };
  const source = async (name = `Source ${tag} ${randomBytes(2).toString('hex')}`) =>
    id(await officer.post('/supply-sources', { name }));
  /** Collects `kg` from `sourceId` for the order, priced at `price` a kilogram, and returns the collection's id. */
  const collect = async (o: Order, sourceId: string, kg: string, price?: string, date = today) => {
    const r = await officer.post(`/supply-orders/${o.id}/lines/${o.lines[0]!.id}/sourcings`, {
      sourceId,
      collectedAt: date,
      qtyCollectedKg: kg,
      wasteAtPickupKg: '0',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const sid = (r.body as Sourced).lines[0]!.sourcings.slice(-1)[0]!.id;
    if (price)
      expect(
        (await ops.patch(`/supply-sourcings/${sid}/price`, { purchasePricePerKg: price })).status,
      ).toBe(200);
    return sid;
  };
  /** An order sourced, dispatched and delivered, ready to invoice. */
  const delivered = async (kg: string, rejected = '0', over: Body = {}) => {
    let o = await newOrder(kg, over);
    await collect(o, await source(), kg, '100');
    o = await get(o.id);
    const trip = await officer.post('/delivery-trips', {
      tripDate: today,
      vehicle: 'Bus 1',
      orders: [{ supplyOrderId: o.id, lines: [{ lineId: o.lines[0]!.id, kg }] }],
    });
    expect(trip.status, JSON.stringify(trip.body)).toBe(201);
    const d = await officer.post(`/supply-orders/${o.id}/delivery`, {
      receivedByName: 'Chef',
      lines: [{ lineId: o.lines[0]!.id, qtyDeliveredKg: kg, qtyRejectedKg: rejected }],
    });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    return get(o.id);
  };
  const price = (o: Order, p = '600.00') =>
    ops.post(`/supply-orders/${o.id}/prices`, {
      lines: [{ lineId: o.lines[0]!.id, pricePerKg: p }],
    });

  beforeAll(async () => {
    t = await startTestApp();
    admin = await t.as(await t.createUser({ role: Role.ADMIN }));
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    officer = await t.as(
      await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
    );
    attendant = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    tomatoes = await mkProduct(t, {
      name: `Tomatoes ${tag}`,
      type: 'PRODUCE',
      baseUom: 'KG',
      allowDecimalQty: true,
    });
    buyer = (
      await t.prisma.customer.create({
        data: {
          name: `Hotel ${tag}`,
          isSupplyBuyer: true,
          creditStatus: 'APPROVED',
          creditLimit: '100000000',
        } as never,
      })
    ).id;
    cathedral = (await t.prisma.location.findUniqueOrThrow({ where: { code: 'LOC-CAT' } })).id;
    supplyUnit = (await t.prisma.unit.findFirstOrThrow({ where: { type: 'SUPPLY' } })).id;
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('invoicing a delivered order', () => {
    it('needs the supply prices, accepted produce and an Admin or Operations Manager; then it is an invoice of the supply unit', async () => {
      const o = await delivered('50', '2'); // 48 kg accepted
      expect((await officer.post(`/supply-orders/${o.id}/invoice`)).status).toBe(403);
      expect((await attendant.post(`/supply-orders/${o.id}/invoice`)).status).toBe(403);
      const noPrice = await ops.post(`/supply-orders/${o.id}/invoice`);
      expect(noPrice.status).toBe(400);
      expect(JSON.stringify(noPrice.body)).toMatch(/supply prices/i);
      expect((await price(o)).status).toBe(200);
      const r = await ops.post(`/supply-orders/${o.id}/invoice`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({ status: 'INVOICED' });
      const inv = await t.prisma.invoice.findUniqueOrThrow({ where: { id: body(r).invoiceId! } });
      expect(inv).toMatchObject({
        source: 'SUPPLY',
        customerId: buyer,
        unitId: supplyUnit,
        supplyOrderId: o.id,
        status: 'ISSUED',
      });
      expect(inv.amount.toString()).toBe('28800'); // 48 kg at 600.00
      expect(inv.number).toMatch(/^INV-/);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'SUPPLY_INVOICED', entityId: o.id } }),
      ).toBe(1);
      expect((await ops.post(`/supply-orders/${o.id}/invoice`)).status).toBe(409);
      // the buyer now owes it
      const list = (await ops.get(`/invoices?customerId=${buyer}`)).body as {
        items: { id: string }[];
      };
      expect(list.items.map((i) => i.id)).toContain(inv.id);
    });

    it('is refused for an order not delivered, to our own store, or with everything rejected', async () => {
      const notDelivered = await newOrder('10');
      expect((await ops.post(`/supply-orders/${notDelivered.id}/invoice`)).status).toBe(409);
      const store = await delivered('10', '0', {
        destinationType: 'OWN_STORE',
        customerId: undefined,
        destinationLocationId: cathedral,
      });
      expect((await ops.post(`/supply-orders/${store.id}/invoice`)).status).toBe(409);
      const none = await delivered('10', '10');
      await price(none);
      const r = await ops.post(`/supply-orders/${none.id}/invoice`);
      expect(r.status).toBe(409);
      expect(JSON.stringify(r.body)).toMatch(/accepted nothing/i);
    });

    it('is paid through the buyer’s payments: part paid stays invoiced, paid in full makes the order paid', async () => {
      const o = await delivered('20');
      await price(o, '500.00'); // 10,000.00
      const inv = body(await ops.post(`/supply-orders/${o.id}/invoice`)).invoiceId!;
      const part = await ops.post('/customer-payments', {
        customerId: buyer,
        amount: '4000.00',
        method: 'TRANSFER',
        allocations: [{ invoiceId: inv, amount: '4000.00' }],
      });
      expect(part.status, JSON.stringify(part.body)).toBe(201);
      expect((await get(o.id)).status).toBe('INVOICED');
      expect(
        (
          await ops.post('/customer-payments', {
            customerId: buyer,
            amount: '6000.00',
            method: 'TRANSFER',
            allocations: [{ invoiceId: inv, amount: '6000.00' }],
          })
        ).status,
      ).toBe(201);
      expect((await get(o.id)).status).toBe('PAID');
      expect((await t.prisma.invoice.findUniqueOrThrow({ where: { id: inv } })).status).toBe(
        'PAID',
      );
    });

    it('a cancelled invoice sets the order back to delivered so it can be invoiced again', async () => {
      const o = await delivered('10');
      await price(o, '500.00');
      const first = body(await ops.post(`/supply-orders/${o.id}/invoice`)).invoiceId!;
      expect((await ops.post(`/invoices/${first}/cancel`, { reason: 'Wrong price' })).status).toBe(
        201,
      );
      const back = await get(o.id);
      expect(back).toMatchObject({ status: 'DELIVERED', invoiceId: null });
      await price(back, '550.00');
      const again = await ops.post(`/supply-orders/${o.id}/invoice`);
      expect(again.status, JSON.stringify(again.body)).toBe(200);
      expect(body(again).invoiceId).not.toBe(first);
      const inv = await t.prisma.invoice.findUniqueOrThrow({
        where: { id: body(again).invoiceId! },
      });
      expect(inv.amount.toString()).toBe('5500');
    });
  });

  describe('paying the outside sources', () => {
    let src: string;
    let c1: string;
    let c2: string;
    let unpriced: string;

    beforeAll(async () => {
      src = await source(`Mile 12 ${tag}`);
      const o1 = await newOrder('30');
      c1 = await collect(o1, src, '30', '100.00', addDays(today, -3)); // 3,000.00
      const o2 = await newOrder('20');
      c2 = await collect(o2, src, '20', '200.00', addDays(today, -1)); // 4,000.00
      unpriced = await collect(await newOrder('5'), src, '5'); // no price yet
    });

    it('shows what is owed, oldest first, to the Admin and Operations Manager only; an unpriced collection is not yet owed', async () => {
      const r = await ops.get(`/supply-sources/${src}/payables`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const p = r.body as { owed: string; items: { sourcingId: string; balance: string }[] };
      expect(p.owed).toBe('7000.00');
      expect(p.items.map((i) => i.sourcingId)).toEqual([c1, c2]);
      expect(p.items.map((i) => i.sourcingId)).not.toContain(unpriced);
      for (const who of [officer, attendant])
        expect((await who.get(`/supply-sources/${src}/payables`)).status).toBe(403);
    });

    it('a payment pays the oldest first unless the collections are named, and is refused when it does not fit', async () => {
      const pay = (b: Body, who: Client = ops) =>
        who.post('/source-payments', {
          sourceId: src,
          paidAt: today,
          method: 'TRANSFER',
          reference: 'TRF-1',
          ...b,
        });
      expect((await pay({ amount: '100.00' }, officer)).status).toBe(403);
      expect((await pay({ amount: '7000.01' })).status).toBe(400); // more than is owed
      expect((await pay({ amount: '100.00', paidAt: addDays(today, 1) })).status).toBe(400);
      expect((await pay({ amount: '0' })).status).toBe(400);
      expect(
        (await pay({ amount: '100.00', allocations: [{ sourcingId: c1, amount: '50.00' }] }))
          .status,
      ).toBe(400); // does not add up
      expect(
        (await pay({ amount: '100.00', allocations: [{ sourcingId: unpriced, amount: '100.00' }] }))
          .status,
      ).toBe(400);
      expect(
        (await pay({ amount: '3500.00', allocations: [{ sourcingId: c1, amount: '3500.00' }] }))
          .status,
      ).toBe(400); // more than c1
      const farm = await t.prisma.supplySource.findFirstOrThrow({ where: { type: 'OWN_FARM' } });
      expect((await pay({ sourceId: farm.id, amount: '10.00' })).status).toBe(409);

      const first = await pay({ amount: '4000.00' });
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      expect((first.body as { number: string }).number).toMatch(
        new RegExp(`^SPY-${today.slice(0, 4)}-\\d{6}$`),
      );
      const alloc = (first.body as { allocations: { sourcingId: string; amount: string }[] })
        .allocations;
      expect(alloc.find((a) => a.sourcingId === c1)!.amount).toBe('3000');
      expect(alloc.find((a) => a.sourcingId === c2)!.amount).toBe('1000');
      const status = async (sid: string) =>
        (await t.prisma.supplySourcing.findUniqueOrThrow({ where: { id: sid } })).paymentStatus;
      expect(await status(c1)).toBe('PAID');
      expect(await status(c2)).toBe('PART_PAID');
      expect(
        ((await ops.get(`/supply-sources/${src}/payables`)).body as { owed: string }).owed,
      ).toBe('3000.00');

      const second = await pay({
        amount: '3000.00',
        allocations: [{ sourcingId: c2, amount: '3000.00' }],
      });
      expect(second.status, JSON.stringify(second.body)).toBe(201);
      expect(await status(c2)).toBe('PAID');
      expect(
        ((await ops.get(`/supply-sources/${src}/payables`)).body as { owed: string }).owed,
      ).toBe('0.00');
      expect((await pay({ amount: '1.00' })).status).toBe(400); // nothing owed now
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'SOURCE_PAYMENT_RECORDED', entityId: id(first) },
        }),
      ).toBe(1);
    });

    it('a collection that has been paid for cannot be repriced or removed; payments are listed for the Admin and Operations Manager', async () => {
      expect(
        (await ops.patch(`/supply-sourcings/${c1}/price`, { purchasePricePerKg: '90' })).status,
      ).toBe(409);
      expect(
        (await officer.post(`/supply-sourcings/${c1}/remove`, { reason: 'Mistake' })).status,
      ).toBe(409);
      const list = await admin.get(`/source-payments?sourceId=${src}`);
      expect(list.status).toBe(200);
      const items = (
        list.body as { items: { amount: string; sourceName: string }[]; total: number }
      ).items;
      expect(items).toHaveLength(2);
      expect(items.map((i) => i.amount).sort()).toEqual(['3000', '4000']);
      expect(items[0]!.sourceName).toBe(`Mile 12 ${tag}`);
      for (const who of [officer, attendant]) {
        expect((await who.get('/source-payments')).status).toBe(403);
        expect((await who.get(`/source-payments/${id({ body: items[0] })}`)).status).toBe(403);
      }
      expect((await t.http().get('/api/v1/source-payments')).status).toBe(401);
    });
  });

  describe('the delivery note and the invoice by email', () => {
    it('the delivery note is for the supply officer and managers, has the kilograms and no price', async () => {
      const o = await delivered('50', '2');
      await price(o, '777.00');
      expect(
        (await officer.post('/documents', { kind: 'DELIVERY_NOTE', entityId: o.id })).status,
      ).toBe(201);
      expect((await ops.post('/documents', { kind: 'DELIVERY_NOTE', entityId: o.id })).status).toBe(
        201,
      );
      expect(
        (await attendant.post('/documents', { kind: 'DELIVERY_NOTE', entityId: o.id })).status,
      ).toBe(403);
      const notDelivered = await newOrder('10');
      expect(
        (await officer.post('/documents', { kind: 'DELIVERY_NOTE', entityId: notDelivered.id }))
          .status,
      ).toBe(404);
      const data = await t.app.get(DocumentDataService).deliveryNote(o.id);
      const html = renderTemplate('DELIVERY_NOTE', data);
      expect(html).toContain('Chef');
      expect(html).toContain('48'); // accepted
      expect(html).toContain('Bus'); // vehicle named on the trip
      expect(JSON.stringify(data)).not.toMatch(/[":]777|₦|price|cost/i);
    });

    it('the supply order PDF: items and kilograms for everyone who may ask, price and amount for the managers only', async () => {
      const o = await delivered('20', '5');
      await price(o, '500.00');
      expect(
        (await officer.post('/documents', { kind: 'SUPPLY_ORDER', entityId: o.id })).status,
      ).toBe(201);
      expect((await ops.post('/documents', { kind: 'SUPPLY_ORDER', entityId: o.id })).status).toBe(
        201,
      );
      expect(
        (await attendant.post('/documents', { kind: 'SUPPLY_ORDER', entityId: o.id })).status,
      ).toBe(403);
      const docs = t.app.get(DocumentDataService);
      const managers = await docs.supplyOrder(o.id, true);
      expect(managers.lines[0]).toMatchObject({ ordered: '20', accepted: '15' });
      expect(managers.lines[0]!.amount).toBe('₦7,500.00'); // 15 kg accepted at 500.00
      expect(managers.total).toBe('₦7,500.00');
      expect(renderTemplate('SUPPLY_ORDER', managers)).toContain('Price per kg');
      const officers = await docs.supplyOrder(o.id, false);
      expect(JSON.stringify(officers.lines)).not.toMatch(/[":]500|₦|perKg|amount/i);
      expect(officers.total).toBeNull();
      expect(officers).not.toHaveProperty('priceHead');
      expect(renderTemplate('SUPPLY_ORDER', officers)).not.toContain('₦');
    });

    it('the invoice PDF lists the accepted kilograms at the price; only the Admin and Operations Manager ask for it', async () => {
      const o = await delivered('20', '5');
      await price(o, '500.00');
      await ops.post(`/supply-orders/${o.id}/invoice`);
      expect((await officer.post(`/supply-orders/${o.id}/invoice-pdf`)).status).toBe(403);
      expect((await ops.post(`/supply-orders/${o.id}/invoice-pdf`)).status).toBe(200);
      const inv = body(await ops.get(`/supply-orders/${o.id}`)).invoiceId!;
      const data = await t.app.get(DocumentDataService).invoice(inv);
      expect(data.lines).toHaveLength(1);
      expect(data.lines[0]).toMatchObject({ qtyText: '15 kg' });
      expect(JSON.stringify(data.lines[0])).toContain('7,500.00'); // 15 kg at 500.00
      const nope = await newOrder('5');
      expect((await ops.post(`/supply-orders/${nope.id}/invoice-pdf`)).status).toBe(409);
    });

    it('is sent to the buyer only when a person presses Send, with the PDF, and that is recorded', async () => {
      const o = await delivered('10');
      await price(o, '400.00');
      expect(
        (await ops.post(`/supply-orders/${o.id}/send-invoice`, { email: 'buyer@example.com' }))
          .status,
      ).toBe(409); // not invoiced yet
      await ops.post(`/supply-orders/${o.id}/invoice`);
      const before = await t.prisma.outboundMessage.count({
        where: { templateKey: 'supply.invoice_send' },
      });
      expect(
        (await officer.post(`/supply-orders/${o.id}/send-invoice`, { email: 'buyer@example.com' }))
          .status,
      ).toBe(403);
      const noEmail = await ops.post(`/supply-orders/${o.id}/send-invoice`, {});
      expect(noEmail.status).toBe(400); // the buyer has no email on file
      expect(
        await t.prisma.outboundMessage.count({ where: { templateKey: 'supply.invoice_send' } }),
      ).toBe(before);
      const ok = await ops.post(`/supply-orders/${o.id}/send-invoice`, {
        email: 'buyer@example.com',
      });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      const msg = await t.prisma.outboundMessage.findFirstOrThrow({
        where: { templateKey: 'supply.invoice_send', toAddress: 'buyer@example.com' },
        orderBy: { createdAt: 'desc' },
      });
      expect(msg.subject).toMatch(/^Invoice INV-/);
      expect(msg.body).toContain('4,000.00');
      expect(msg.attachmentFileIds.length).toBe(1);
      const inv = await t.prisma.invoice.findUniqueOrThrow({
        where: { id: body(await ops.get(`/supply-orders/${o.id}`)).invoiceId! },
      });
      expect(inv.sentAt).not.toBeNull();
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'SUPPLY_INVOICE_SENT', entityId: inv.id },
        }),
      ).toBe(1);
    });
  });
});
