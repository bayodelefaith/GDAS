import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const officer = { 'GET /auth/me': meOf('SUPPLY_OFFICER', { locationIds: ['loc-sup'] }) };
const ops = { 'GET /auth/me': meOf('OPS_MANAGER'), 'GET /approvals/pending-count': { count: 0 } };
const page = (items: object[]) => ({ items, page: 1, pageSize: 25, total: items.length });

const order = (over: object = {}) => ({
  id: 'o1',
  number: 'SUP-2026-000001',
  status: 'DELIVERED',
  version: 6,
  destinationType: 'EXTERNAL_BUYER',
  customerId: 'b1',
  customerName: 'Big hotel',
  destinationLocationId: null,
  orderDate: '2026-11-20',
  requiredDate: '2026-11-22',
  deliveryAddress: null,
  instructions: null,
  cancelledReason: null,
  invoiceId: null,
  transferId: null,
  lines: [
    {
      id: 'l1',
      productId: 'p1',
      productName: 'Tomatoes',
      qtyRequestedKg: '100',
      qtySourcedKg: '100',
      qtyDispatchedKg: '100',
      qtyDeliveredKg: '98',
      qtyAcceptedKg: '95',
      qtyRejectedKg: '3',
      sourcings: [
        {
          id: 's1',
          sourceId: 'x1',
          sourceName: 'Mile 12',
          sourceType: 'EXTERNAL',
          collectedAt: '2026-11-20',
          qtyCollectedKg: '105',
          qtyWeighedKg: '105',
          wasteAtPickupKg: '5',
          goodKg: '100.000',
          grade: null,
          harvestId: null,
        },
      ],
    },
  ],
  trips: [],
  waste: [],
  acceptance: {
    receivedByName: 'Chef Bola',
    receivedByPhone: null,
    deliveredAt: '2026-11-22T09:00:00Z',
    notes: null,
  },
  ...over,
});
const withMoney = () =>
  order({
    lines: order().lines.map((l) => ({
      ...l,
      pricePerKg: '600',
      lineTotal: '57000',
      sourcings: l.sourcings.map((s) => ({
        ...s,
        purchasePricePerKg: '400',
        totalPurchaseCost: '42000',
      })),
    })),
    result: {
      collectedKg: '105.000',
      purchaseCost: '35250.00',
      deliveryCost: '4000.00',
      totalCost: '39250.00',
      acceptedKg: '95.000',
      costPerKgAccepted: '413.16',
      wasteKg: '10.000',
      wastePct: '9.52',
      revenue: '57000.00',
      profit: '17750.00',
    },
  });

describe('supply board (templates/supply.html)', () => {
  it('shows the week in kilograms and the picked order with its lines, sourcing and next step', async () => {
    const asked = order({
      id: 'o2',
      number: 'SUP-2026-000002',
      status: 'ORDERED',
      acceptance: null,
      lines: order().lines.map((l) => ({
        ...l,
        qtyRequestedKg: '450',
        qtySourcedKg: '320',
        qtyDispatchedKg: '0',
        qtyDeliveredKg: null,
        qtyAcceptedKg: null,
        qtyRejectedKg: null,
      })),
    });
    mockApi({
      ...officer,
      'GET /supply-orders': ({ url }: { url: URL }) =>
        page(url.searchParams.get('status') === 'ORDERED' ? [asked] : []),
      'GET /supply-orders/summary': {
        dueSoon: { count: 5, toOwnStores: 2, toBuyers: 3 },
        deliveredThisWeek: { kg: '3412.000', orders: 14 },
        sourcingGap: {
          kg: '180.000',
          first: { product: 'Tatashe pepper', kg: '180.000', requiredDate: '2026-12-01' },
        },
        waste: { pct: '4.1', lastWeekPct: '5.4' },
      },
    });
    const user = userEvent.setup();
    renderAt('/supply');
    expect(await screen.findByText('2 to own stores · 3 to buyers')).toBeInTheDocument();
    expect(screen.getByText('14 orders')).toBeInTheDocument();
    expect(screen.getByText('Tatashe pepper, for 1 Dec 2026')).toBeInTheDocument();
    expect(screen.getByText('▼ 1.3 pts vs last week')).toBeInTheDocument();
    const pane = within(
      await screen.findByRole('complementary', { name: 'Selected supply order' }),
    );
    expect(pane.getByText('320 / 450 kg')).toBeInTheDocument();
    expect(pane.getByRole('link', { name: /Record collection/ })).toHaveAttribute(
      'href',
      '/supply/orders/o2',
    );
    await user.click(pane.getByRole('button', { name: 'Sourcing' }));
    expect(pane.getByText('Mile 12')).toBeInTheDocument();
    expect(screen.getByText('320 of 450 kg sourced')).toBeInTheDocument();
  });
});

describe('supply order page', () => {
  it('the supply officer sees kilograms and no money panel', async () => {
    mockApi({ ...officer, 'GET /supply-orders/o1': order(), 'GET /supply-sources': page([]) });
    renderAt('/supply/orders/o1');
    expect(await screen.findByRole('heading', { name: /SUP-2026-000001/ })).toBeInTheDocument();
    expect(screen.getByText(/100 kg asked for/)).toBeInTheDocument();
    expect(screen.queryByText('Money')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Invoice the buyer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Price per kg' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delivery note' })).toBeInTheDocument();
  });

  it('the Operations Manager sees cost, revenue and profit and can invoice a delivered order', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...ops,
      'GET /supply-orders/o1': withMoney(),
      'GET /supply-sources': page([]),
      'POST /supply-orders/o1/invoice': order({ status: 'INVOICED' }),
    });
    renderAt('/supply/orders/o1');
    expect(await screen.findByText('Money')).toBeInTheDocument();
    expect(screen.getByText('₦39,250.00')).toBeInTheDocument();
    expect(screen.getByText('₦17,750.00')).toBeInTheDocument();
    expect(screen.getByText('₦413.16')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Invoice the buyer' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/supply-orders/o1/invoice')).toBe(
        true,
      ),
    );
  });

  it('an invoiced order can be sent, and nothing is sent until the button is pressed', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...ops,
      'GET /supply-orders/o1': { ...withMoney(), status: 'INVOICED', invoiceId: 'inv1' },
      'GET /supply-sources': page([]),
      'POST /supply-orders/o1/send-invoice': { messageId: 'm1', to: 'b@example.com' },
    });
    renderAt('/supply/orders/o1');
    await screen.findByText('Money');
    expect(calls.some((c) => c.path.endsWith('/send-invoice'))).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Send the invoice' }));
    expect(calls.some((c) => c.path.endsWith('/send-invoice'))).toBe(false); // asks first
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send the invoice' }),
    );
    expect(await screen.findByText('The invoice has been queued to send.')).toBeInTheDocument();
  });
});

describe('new supply order', () => {
  it('a credit hold tells the officer to ask the Admin, with no figures', async () => {
    const user = userEvent.setup();
    mockApi({
      ...officer,
      'GET /customers': page([{ id: 'b1', name: 'Small shop' }]),
      'GET /products': page([
        {
          id: 'p1',
          sku: 'T-1',
          name: 'Tomatoes',
          baseUom: 'KG',
          tracksBatch: false,
          allowDecimalQty: true,
          isActive: true,
          type: 'PRODUCE',
          category: { id: 'c', name: 'Produce', kind: 'PRODUCE' },
        },
      ]),
      'POST /supply-orders': apiError(
        409,
        'INVALID_STATE',
        'Credit hold. Ask the Admin before taking this order.',
        { creditHold: true },
      ),
    });
    renderAt('/supply/orders/new');
    await screen.findByRole('option', { name: 'Small shop' });
    await user.selectOptions(screen.getByLabelText('Buyer'), 'b1');
    await user.type(screen.getByLabelText('Find a product'), 'Tom');
    await user.click(await screen.findByRole('button', { name: /Tomatoes/ }));
    await user.type(screen.getByLabelText('Kilograms of Tomatoes'), '100');
    await user.click(screen.getByRole('button', { name: 'Create order' }));
    expect(
      await screen.findByText('Credit hold. Ask the Admin before taking this order.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/Take the order although/)).not.toBeInTheDocument();
  });
});

describe('trips and paying sources', () => {
  it('the officer sees trips without a cost column; the manager sees the cost', async () => {
    const trip = {
      id: 't1',
      number: 'TRP-2026-000001',
      tripDate: '2026-11-22',
      vehicle: 'Bus 1',
      driverName: 'Sade',
      routeNote: null,
      departedAt: null,
      arrivedAt: null,
      allocationBasis: 'WEIGHT',
      orders: [{ supplyOrderId: 'o1', orderNumber: 'SUP-2026-000001', dispatchedKg: '100' }],
    };
    mockApi({ ...officer, 'GET /delivery-trips': page([trip]) });
    const { unmount } = renderAt('/supply/trips');
    expect(await screen.findByText('TRP-2026-000001')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Cost' })).not.toBeInTheDocument();
    unmount();
    mockApi({ ...ops, 'GET /delivery-trips': page([{ ...trip, cost: '6000.00' }]) });
    renderAt('/supply/trips');
    expect(await screen.findByText('₦6,000.00')).toBeInTheDocument();
  });

  it('what is owed to a source is shown oldest first, and a payment is sent', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...ops,
      'GET /supply-sources': page([
        {
          id: 'x1',
          name: 'Mile 12',
          type: 'EXTERNAL',
          phone: null,
          location: null,
          produceSupplied: null,
          isActive: true,
        },
      ]),
      'GET /supply-sources/x1/payables': {
        sourceName: 'Mile 12',
        owed: '7000.00',
        items: [
          {
            sourcingId: 's1',
            orderNumber: 'SUP-1',
            collectedAt: '2026-11-19',
            qtyCollectedKg: '30',
            balance: '3000.00',
          },
          {
            sourcingId: 's2',
            orderNumber: 'SUP-2',
            collectedAt: '2026-11-21',
            qtyCollectedKg: '20',
            balance: '4000.00',
          },
        ],
      },
      'GET /source-payments': page([]),
      'POST /source-payments': { id: 'p1' },
    });
    renderAt('/supply/payments');
    await screen.findByRole('option', { name: 'Mile 12' });
    await user.selectOptions(screen.getByLabelText('Source'), 'x1');
    expect(await screen.findByText(/Owed to Mile 12: ₦7,000.00/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Amount paid (₦)'), '4000');
    await user.click(screen.getByRole('button', { name: 'Record payment' }));
    await waitFor(() => {
      const post = calls.find((c) => c.method === 'POST' && c.path === '/source-payments');
      expect(post?.body).toMatchObject({ sourceId: 'x1', amount: '4000', method: 'TRANSFER' });
    });
  });
});
