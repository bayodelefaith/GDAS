import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const locations = {
  'GET /locations': {
    items: [
      { id: 'loc-cat', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' },
      { id: 'loc-oda', code: 'LOC-ODA', name: 'Oda store', type: 'STORE' },
    ],
  },
};
const ops = {
  'GET /auth/me': meOf('OPS_MANAGER'),
  'GET /approvals/pending-count': { count: 0 },
  ...locations,
};
const attendant = { 'GET /auth/me': meOf('STORE_ATTENDANT'), ...locations };
const farm = { 'GET /auth/me': meOf('FARM_MANAGER', { locationIds: ['loc-akr'] }), ...locations };

const openOrder = (over: object = {}) => ({
  id: 'po1',
  number: 'PO-2026-000001',
  revision: 0,
  status: 'SENT',
  vendor: { id: 'v1', name: 'Agro Supplies Ltd' },
  deliveryLocation: { id: 'loc-cat', name: 'Cathedral store' },
  deliverToPiggery: false,
  expectedDate: '2026-11-27',
  promisedDate: null,
  lines: [
    {
      id: 'l1',
      lineNo: 1,
      product: { id: 'p1', name: 'Cattle drench', tracksBatch: false, tracksExpiry: false },
      pack: { id: 'k1', name: 'Carton of 12', unitsPerPack: '12' },
      qtyPacks: '10',
      remainingPacks: '10',
    },
    {
      id: 'l2',
      lineNo: 2,
      product: { id: 'p2', name: 'Newcastle vaccine', tracksBatch: true, tracksExpiry: true },
      pack: { id: 'k2', name: 'Vial of 100', unitsPerPack: '100' },
      qtyPacks: '5',
      remainingPacks: '5',
    },
  ],
  ...over,
});
const grnPage = (items: object[]) => ({ items, page: 1, pageSize: 15, total: items.length });

describe('receiving overview', () => {
  it('lists deliveries on their way with what is still to come, and recent receipts', async () => {
    mockApi({
      ...attendant,
      'GET /goods-receipts/open-orders': { items: [openOrder()] },
      'GET /goods-receipts': grnPage([
        {
          id: 'g1',
          number: 'GRN-2026-000001',
          status: 'POSTED',
          vendor: { id: 'v1', name: 'Agro Supplies Ltd' },
          location: { id: 'loc-cat', name: 'Cathedral store' },
          toPiggery: false,
          po: { id: 'po1', number: 'PO-2026-000001' },
          receivedAt: '2026-11-20T10:00:00Z',
          lineCount: 2,
          costConfirmed: false,
        },
      ]),
    });
    renderAt('/purchasing/receiving');
    expect(await screen.findByText(/PO-2026-000001 · Agro Supplies Ltd/)).toBeInTheDocument();
    expect(
      screen.getByText('Cattle drench: 10 of 10 Carton of 12 still to come'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Receive' })).toHaveAttribute(
      'href',
      '/purchasing/receiving/new?poId=po1',
    );
    expect(screen.getByRole('link', { name: 'GRN-2026-000001' })).toBeInTheDocument();
    // Attendants cannot receive without an order, and never see the cost-confirmation flag.
    expect(
      screen.queryByRole('link', { name: 'Receive without an order' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Cost not confirmed')).not.toBeInTheDocument();
  });

  it('a manager can receive without an order and sees which receipts still need their cost confirmed', async () => {
    mockApi({
      ...ops,
      'GET /goods-receipts/open-orders': { items: [] },
      'GET /goods-receipts': grnPage([
        {
          id: 'g1',
          number: 'GRN-2026-000001',
          status: 'POSTED',
          vendor: { id: 'v1', name: 'Agro Supplies Ltd' },
          location: { id: 'loc-cat', name: 'Cathedral store' },
          toPiggery: false,
          po: null,
          receivedAt: '2026-11-20T10:00:00Z',
          lineCount: 2,
          costConfirmed: false,
        },
      ]),
    });
    renderAt('/purchasing/receiving');
    expect(await screen.findByText('Nothing is on its way')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Receive without an order' })).toBeInTheDocument();
    expect(screen.getByText('Cost not confirmed')).toBeInTheDocument();
    expect(screen.getByText('No order')).toBeInTheDocument();
  });
});

describe('receiving against an order', () => {
  const routes = (extra: Record<string, unknown> = {}) => ({
    ...attendant,
    'GET /goods-receipts/open-orders': { items: [openOrder()] },
    'POST /goods-receipts': { id: 'g1' },
    'POST /goods-receipts/g1/post': { id: 'g1' },
    'GET /goods-receipts/g1': {
      id: 'g1',
      number: 'GRN-2026-000001',
      status: 'POSTED',
      vendor: { id: 'v1', name: 'Agro Supplies Ltd' },
      location: { id: 'loc-cat', name: 'Cathedral store' },
      toPiggery: false,
      po: { id: 'po1', number: 'PO-2026-000001', revision: 0, status: 'PARTIALLY_RECEIVED' },
      receivedAt: '2026-11-23T10:00:00Z',
      businessDate: '2026-11-23',
      vendorInvoiceNo: null,
      deliveryNoteNo: null,
      notes: null,
      overReceiptReason: null,
      costConfirmed: false,
      version: 2,
      lines: [],
    },
    ...extra,
  });

  it('starts from what is still to come, asks for no price, and needs batch and expiry for tracked items', async () => {
    const calls = mockApi(routes());
    renderAt('/purchasing/receiving/new?poId=po1');
    expect(
      await screen.findByRole('heading', { name: 'Receive PO-2026-000001' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Packs of Cattle drench received')).toHaveValue('10');
    expect(screen.queryByLabelText(/Price of/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Batch of Cattle drench')).not.toBeInTheDocument(); // not a tracked item
    expect(screen.getByLabelText('Batch of Newcastle vaccine')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Receive and add to stock' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Newcastle vaccine needs an expiry date.',
    );
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await userEvent.type(screen.getByLabelText('Expiry of Newcastle vaccine'), '2027-06-30');
    await userEvent.click(screen.getByRole('button', { name: 'Receive and add to stock' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Newcastle vaccine needs a batch number.',
    );
    await userEvent.type(screen.getByLabelText('Batch of Newcastle vaccine'), 'NV-221');
    await userEvent.clear(screen.getByLabelText('Packs of Cattle drench received'));
    await userEvent.type(screen.getByLabelText('Packs of Cattle drench received'), '8');
    await userEvent.type(
      screen.getByLabelText('Note on Cattle drench'),
      'Two cartons were not on the lorry',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Receive and add to stock' }));

    await waitFor(() => expect(calls.some((c) => c.path === '/goods-receipts/g1/post')).toBe(true));
    const create = calls.find((c) => c.method === 'POST' && c.path === '/goods-receipts')!;
    expect(create.body).toMatchObject({
      poId: 'po1',
      lines: [
        {
          poLineId: 'l1',
          qtyPacks: '8',
          condition: 'OK',
          note: 'Two cartons were not on the lorry',
          photoFileIds: [],
        },
        {
          poLineId: 'l2',
          qtyPacks: '5',
          batchNo: 'NV-221',
          expiryDate: '2027-06-30',
          condition: 'OK',
        },
      ],
    });
    // The server takes prices from the order: a storekeeper never sends one.
    expect(JSON.stringify(create.body)).not.toMatch(/pricePerPack|unitPrice/);
    expect(
      calls.find((c) => c.path === '/goods-receipts/g1/post')!.headers['Idempotency-Key'],
    ).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'GRN-2026-000001' })).toBeInTheDocument();
  });

  it('"nothing arrived" needs a condition and a note', async () => {
    mockApi(
      routes({
        'GET /goods-receipts/open-orders': {
          items: [openOrder({ lines: [openOrder().lines[0]] })],
        },
      }),
    );
    renderAt('/purchasing/receiving/new?poId=po1');
    const q = await screen.findByLabelText('Packs of Cattle drench received');
    await userEvent.clear(q);
    await userEvent.type(q, '0');
    await userEvent.click(screen.getByRole('button', { name: 'Receive and add to stock' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'for nothing arrived, choose a condition and say what happened',
    );
    await userEvent.selectOptions(screen.getByLabelText('Condition of Cattle drench'), 'SHORT');
    await userEvent.type(screen.getByLabelText('Note on Cattle drench'), 'Lorry did not come');
    await userEvent.click(screen.getByRole('button', { name: 'Receive and add to stock' }));
    await waitFor(() => expect(screen.queryByText(/for nothing arrived/)).not.toBeInTheDocument());
  });

  it('an attendant cannot receive more than was ordered; a manager can, with a reason', async () => {
    const calls = mockApi(
      routes({
        'GET /goods-receipts/open-orders': {
          items: [openOrder({ lines: [openOrder().lines[0]] })],
        },
      }),
    );
    const { unmount } = renderAt('/purchasing/receiving/new?poId=po1');
    const q = await screen.findByLabelText('Packs of Cattle drench received');
    await userEvent.clear(q);
    await userEvent.type(q, '12');
    expect(
      screen.getByText(/An Admin or Operations Manager has to receive this\./),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/Why are you receiving more/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Receive and add to stock' }));
    expect(await screen.findAllByText(/More arrived than was ordered/)).not.toHaveLength(0);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    unmount();
    vi.unstubAllGlobals();

    const mcalls = mockApi({
      ...routes({
        'GET /goods-receipts/open-orders': {
          items: [openOrder({ lines: [openOrder().lines[0]] })],
        },
      }),
      ...ops,
    });
    renderAt('/purchasing/receiving/new?poId=po1');
    const mq = await screen.findByLabelText('Packs of Cattle drench received');
    await userEvent.clear(mq);
    await userEvent.type(mq, '12');
    await userEvent.click(screen.getByRole('button', { name: 'Receive and add to stock' }));
    expect(
      await screen.findByText('You are receiving more than was ordered. Say why.'),
    ).toBeInTheDocument();
    await userEvent.type(
      screen.getByLabelText(/Why are you receiving more/),
      'Vendor added free cartons',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Receive and add to stock' }));
    await waitFor(() =>
      expect(mcalls.some((c) => c.path === '/goods-receipts/g1/post')).toBe(true),
    );
    expect(
      mcalls.find((c) => c.method === 'POST' && c.path === '/goods-receipts')!.body,
    ).toMatchObject({
      overReceiptReason: 'Vendor added free cartons',
    });
  });

  it('save as draft creates the note without adding to stock', async () => {
    const calls = mockApi(
      routes({
        'GET /goods-receipts/open-orders': {
          items: [openOrder({ lines: [openOrder().lines[0]] })],
        },
      }),
    );
    renderAt('/purchasing/receiving/new?poId=po1');
    await screen.findByLabelText('Packs of Cattle drench received');
    await userEvent.click(screen.getByRole('button', { name: 'Save as draft' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/goods-receipts')).toBe(true),
    );
    expect(calls.some((c) => c.path === '/goods-receipts/g1/post')).toBe(false);
  });

  it('an order that is no longer waiting says so', async () => {
    mockApi(routes({ 'GET /goods-receipts/open-orders': { items: [] } }));
    renderAt('/purchasing/receiving/new?poId=po1');
    expect(await screen.findByText('That order is not waiting for delivery')).toBeInTheDocument();
  });

  it('a farm manager receives at their own farm the same way', async () => {
    mockApi({ ...routes(), ...farm });
    renderAt('/purchasing/receiving/new?poId=po1');
    expect(
      await screen.findByRole('heading', { name: 'Receive PO-2026-000001' }),
    ).toBeInTheDocument();
  });
});

describe('receiving without an order (Admin and Operations Manager)', () => {
  const products = {
    'GET /vendors': {
      items: [{ id: 'v1', name: 'Agro Supplies Ltd', isActive: true }],
      page: 1,
      pageSize: 100,
      total: 1,
    },
    'GET /products': {
      items: [
        {
          id: 'p1',
          sku: 'D1',
          name: 'Cattle drench',
          baseUom: 'ML',
          tracksBatch: false,
          packs: [{ id: 'k1', name: 'Carton of 12', isPurchasable: true, isActive: true }],
        },
      ],
      page: 1,
      pageSize: 8,
      total: 1,
    },
  };
  it('needs the vendor, the place and the price paid per pack', async () => {
    const calls = mockApi({
      ...ops,
      ...products,
      'POST /goods-receipts': { id: 'g2' },
      'POST /goods-receipts/g2/post': { id: 'g2' },
      'GET /goods-receipts/g2': {
        id: 'g2',
        number: 'GRN-2',
        status: 'POSTED',
        vendor: null,
        location: null,
        toPiggery: false,
        po: null,
        receivedAt: null,
        businessDate: null,
        vendorInvoiceNo: null,
        deliveryNoteNo: null,
        notes: null,
        overReceiptReason: null,
        costConfirmed: false,
        version: 1,
        lines: [],
      },
    });
    renderAt('/purchasing/receiving/new');
    expect(
      await screen.findByRole('heading', { name: 'Receive without an order' }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Receive and add to stock' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose the vendor.');

    await screen.findByRole('option', { name: 'Agro Supplies Ltd' });
    await userEvent.selectOptions(screen.getByLabelText('Vendor'), 'v1');
    await userEvent.selectOptions(screen.getByLabelText('Arrived at'), 'loc-cat');
    await userEvent.type(screen.getByLabelText('Find an item to order'), 'dre');
    await userEvent.click(await screen.findByRole('button', { name: /Cattle drench/ }));
    await userEvent.type(screen.getByLabelText('Packs of Cattle drench received'), '4');
    await userEvent.click(screen.getByRole('button', { name: 'Receive and add to stock' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Cattle drench needs the price per pack.',
    );
    await userEvent.type(screen.getByLabelText('Price of Cattle drench'), '5200');
    await userEvent.click(screen.getByRole('button', { name: 'Receive and add to stock' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/goods-receipts/g2/post')).toBe(true));
    expect(
      calls.find((c) => c.method === 'POST' && c.path === '/goods-receipts')!.body,
    ).toMatchObject({
      vendorId: 'v1',
      locationId: 'loc-cat',
      toPiggery: false,
      lines: [{ productId: 'p1', packId: 'k1', qtyPacks: '4', pricePerPack: '5200' }],
    });
  });
});

describe('a goods received note', () => {
  const grn = (over: object = {}) => ({
    id: 'g1',
    number: 'GRN-2026-000001',
    status: 'POSTED',
    vendor: { id: 'v1', name: 'Agro Supplies Ltd' },
    location: { id: 'loc-cat', name: 'Cathedral store' },
    toPiggery: false,
    po: { id: 'po1', number: 'PO-2026-000001', revision: 0, status: 'PARTIALLY_RECEIVED' },
    receivedAt: '2026-11-23T10:00:00Z',
    businessDate: '2026-11-23',
    vendorInvoiceNo: 'INV-77',
    deliveryNoteNo: null,
    notes: null,
    overReceiptReason: null,
    costConfirmed: false,
    version: 2,
    lines: [
      {
        id: 'gl1',
        lineNo: 1,
        product: { id: 'p1', name: 'Cattle drench' },
        pack: { id: 'k1', name: 'Carton of 12', unitsPerPack: '12' },
        qtyPacks: '8',
        batchNo: null,
        expiryDate: null,
        condition: 'OK',
        note: null,
        unitCostPerBase: '416.6667',
      },
    ],
    ...over,
  });

  it('a manager sees the cost, can confirm it from the vendor’s invoice (a reason is needed), and can return goods', async () => {
    const calls = mockApi({
      ...ops,
      'GET /goods-receipts/g1': grn(),
      'POST /goods-receipts/g1/confirm-cost': grn({ costConfirmed: true }),
    });
    renderAt('/purchasing/receiving/g1');
    expect(await screen.findByRole('heading', { name: 'GRN-2026-000001' })).toBeInTheDocument();
    expect(screen.getByText('₦5,000.00')).toBeInTheDocument(); // 416.6667 a ml × 12
    expect(screen.getByRole('link', { name: 'Return goods to the vendor' })).toHaveAttribute(
      'href',
      '/purchasing/returns/new?grnId=g1',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Confirm the cost' }));
    const dialog = within(await screen.findByRole('dialog'));
    const price = dialog.getByLabelText(/Cattle drench: price per Carton of 12/);
    expect(price).toHaveValue('5000.00');
    await userEvent.clear(price);
    await userEvent.type(price, '5200');
    await userEvent.click(dialog.getByRole('button', { name: 'Confirm cost' }));
    expect(calls.some((c) => c.path === '/goods-receipts/g1/confirm-cost')).toBe(false); // no reason yet
    await userEvent.type(dialog.getByLabelText('Reason (required)'), 'Vendor invoice INV-77');
    await userEvent.click(dialog.getByRole('button', { name: 'Confirm cost' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/goods-receipts/g1/confirm-cost')?.body).toEqual({
        reason: 'Vendor invoice INV-77',
        lines: [{ lineId: 'gl1', pricePerPack: '5200' }],
      }),
    );
  });

  it('a storekeeper sees quantities only: no cost, no cost task, no return button', async () => {
    mockApi({
      ...attendant,
      'GET /goods-receipts/g1': grn({ lines: [{ ...grn().lines[0], unitCostPerBase: undefined }] }),
    });
    renderAt('/purchasing/receiving/g1');
    await screen.findByRole('heading', { name: 'GRN-2026-000001' });
    expect(screen.queryByRole('columnheader', { name: 'Cost per pack' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm the cost' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Return goods to the vendor' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('8 Carton of 12')).toBeInTheDocument();
  });

  it('a draft has no number yet, so it is called a draft; it can be added to stock or cancelled', async () => {
    const calls = mockApi({
      ...attendant,
      'GET /goods-receipts/g1': grn({ status: 'DRAFT', number: null }),
      'POST /goods-receipts/g1/post': grn(),
      'POST /goods-receipts/g1/cancel': grn({ status: 'CANCELLED' }),
    });
    renderAt('/purchasing/receiving/g1');
    expect(await screen.findByRole('heading', { name: 'Draft receipt' })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Add to stock' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.path === '/goods-receipts/g1/post')?.headers['Idempotency-Key'],
      ).toBeTruthy(),
    );
  });
});

describe('vendors', () => {
  const vendor = {
    id: 'v1',
    name: 'Agro Supplies Ltd',
    contactPerson: 'Mr Bello',
    phones: ['+2348031234567'],
    emails: ['orders@agro.example'],
    address: 'Ibadan',
    categoryKinds: ['AGRO_CHEMICAL'],
    paymentTermsDays: 14,
    paymentTermsText: null,
    bankName: 'GTBank',
    accountNumber: '0123456789',
    bankAccountName: 'Agro Supplies',
    taxId: null,
    notes: null,
    isActive: true,
    version: 3,
    productCount: 2,
  };
  const listing = {
    id: 'vp1',
    product: { id: 'p1', name: 'Cattle drench', sku: 'D1', baseUom: 'ML' },
    pack: { id: 'k1', name: 'Carton of 12', unitsPerPack: '12' },
    leadTimeDays: 5,
    minOrderQty: '2',
    isPreferred: true,
    isActive: true,
    price: '5000.00',
    priceEffectiveFrom: '2026-10-01',
    upcomingPrice: { price: '5400.00', effectiveFrom: '2026-12-01' },
    history: [],
  };

  it('lists vendors with their terms; deactivated ones are marked', async () => {
    mockApi({
      ...ops,
      'GET /vendors': {
        items: [
          vendor,
          { ...vendor, id: 'v2', name: 'Old Vendor', isActive: false, paymentTermsDays: 0 },
        ],
        page: 1,
        pageSize: 25,
        total: 2,
      },
    });
    renderAt('/purchasing/vendors');
    expect(await screen.findByRole('link', { name: 'Agro Supplies Ltd' })).toHaveAttribute(
      'href',
      '/purchasing/vendors/v1',
    );
    expect(screen.getByText('14 days')).toBeInTheDocument();
    expect(screen.getByText('On delivery')).toBeInTheDocument();
    expect(screen.getByText('Deactivated')).toBeInTheDocument();
  });

  it('a new vendor is checked with the shared rules before it is sent: a bad phone number or account number is explained', async () => {
    const calls = mockApi({
      ...ops,
      'POST /vendors': { id: 'v9' },
      'GET /vendors/v9': vendor,
      'GET /vendors/v9/products': { items: [] },
    });
    renderAt('/purchasing/vendors/new');
    await userEvent.type(await screen.findByLabelText('Name'), 'Green Seeds Ltd');
    await userEvent.type(screen.getByLabelText('Phone numbers'), '12345');
    await userEvent.type(screen.getByLabelText('Account number'), '12');
    await userEvent.click(screen.getByRole('button', { name: 'Save vendor' }));
    const problems = await screen.findByRole('alert');
    expect(problems).toHaveTextContent('is not a valid phone number');
    expect(problems).toHaveTextContent('An account number is digits only');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await userEvent.clear(screen.getByLabelText('Phone numbers'));
    await userEvent.type(screen.getByLabelText('Phone numbers'), '0803 123 4567');
    await userEvent.clear(screen.getByLabelText('Account number'));
    await userEvent.type(screen.getByLabelText('Account number'), '0123456789');
    await userEvent.type(screen.getByLabelText('Pay within (days)'), '14');
    await userEvent.click(screen.getByRole('button', { name: 'Save vendor' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/vendors')).toBe(true),
    );
    expect(calls.find((c) => c.method === 'POST' && c.path === '/vendors')!.body).toMatchObject({
      name: 'Green Seeds Ltd',
      // Sent as typed: the server turns it into +2348031234567.
      phones: ['0803 123 4567'],
      bankAccountNo: '0123456789',
      paymentTermsDays: 14,
    });
  });

  it('shows the vendor, what they sell at what price (with the upcoming one), and can change a price', async () => {
    const calls = mockApi({
      ...ops,
      'GET /vendors/v1': vendor,
      'GET /vendors/v1/products': { items: [listing] },
      'POST /vendors/v1/products/vp1/prices': listing,
    });
    renderAt('/purchasing/vendors/v1');
    expect(await screen.findByRole('heading', { name: 'Agro Supplies Ltd' })).toBeInTheDocument();
    expect(screen.getByText(/GTBank · 0123456789 · Agro Supplies/)).toBeInTheDocument();
    expect(await screen.findByText('₦5,000.00')).toBeInTheDocument();
    expect(screen.getByText('₦5,400.00 from 1 Dec 2026')).toBeInTheDocument();
    expect(screen.getByText('Preferred')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New price' }));
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.type(dialog.getByLabelText('New price per pack (₦)'), '5600');
    await userEvent.click(dialog.getByRole('button', { name: 'Save price' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/vendors/v1/products/vp1/prices')?.body).toEqual({
        price: '5600',
      }),
    );
  });

  it('editing sends the version the editor started from; deactivating needs a reason', async () => {
    const calls = mockApi({
      ...ops,
      'GET /vendors/v1': vendor,
      'GET /vendors/v1/products': { items: [] },
      'PATCH /vendors/v1': vendor,
      'POST /vendors/v1/deactivate': { ...vendor, isActive: false },
    });
    renderAt('/purchasing/vendors/v1');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const contact = await screen.findByLabelText('Contact person');
    await userEvent.clear(contact);
    await userEvent.type(contact, 'Mrs Bello');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')!.body).toMatchObject({
      version: 3,
      contactPerson: 'Mrs Bello',
      phones: ['+2348031234567'],
    });

    await userEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.type(dialog.getByLabelText('Reason (required)'), 'Stopped trading');
    await userEvent.click(dialog.getByRole('button', { name: 'Deactivate' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/vendors/v1/deactivate')?.body).toEqual({
        reason: 'Stopped trading',
      }),
    );
  });
});

describe('returns to vendors', () => {
  const ret = (over: object = {}) => ({
    id: 'r1',
    number: 'VRT-2026-000001',
    status: 'PENDING_APPROVAL',
    vendor: { id: 'v1', name: 'Agro Supplies Ltd' },
    location: { id: 'loc-cat', name: 'Cathedral store' },
    grnId: 'g1',
    reason: 'Two cartons damaged',
    creditAmount: null,
    createdById: 'u9',
    createdAt: '2026-11-22T10:00:00Z',
    lines: [
      {
        id: 'rl1',
        product: { id: 'p1', name: 'Cattle drench' },
        batch: null,
        qtyBase: '24',
        unitCost: '416.6667',
      },
    ],
    creditNotes: [],
    ...over,
  });

  it('a draft is sent for approval; a pending one can be approved with a credit amount or rejected with a reason', async () => {
    const calls = mockApi({
      ...ops,
      'GET /vendor-returns/r1': ret(),
      'POST /vendor-returns/r1/approve': ret({ status: 'COMPLETED' }),
      'POST /vendor-returns/r1/reject': ret(),
    });
    renderAt('/purchasing/returns/r1');
    await screen.findByRole('heading', { name: 'VRT-2026-000001' });
    expect(screen.getByText('Two cartons damaged')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    let dialog = within(await screen.findByRole('dialog'));
    await userEvent.type(dialog.getByLabelText('Credit amount (₦)'), '9800');
    await userEvent.click(dialog.getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/vendor-returns/r1/approve')?.body).toEqual({
        creditAmount: '9800',
      }),
    );
    expect(
      calls.find((c) => c.path === '/vendor-returns/r1/approve')!.headers['Idempotency-Key'],
    ).toBeTruthy();

    await userEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    dialog = within(await screen.findByRole('dialog'));
    await userEvent.type(dialog.getByLabelText('Reason (required)'), 'Wrong batch');
    await userEvent.click(dialog.getByRole('button', { name: 'Reject' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/vendor-returns/r1/reject')?.body).toEqual({
        note: 'Wrong batch',
      }),
    );
  });

  it('a draft return has no number yet: it is called a draft, and cancelling names it that way', async () => {
    const calls = mockApi({
      ...ops,
      'GET /vendor-returns/r1': ret({ status: 'DRAFT', number: null }),
      'POST /vendor-returns/r1/cancel': ret({ status: 'CANCELLED' }),
    });
    renderAt('/purchasing/returns/r1');
    expect(await screen.findByRole('heading', { name: 'Draft return' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel the return' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('heading', { name: 'Cancel this draft return?' })).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel the return' }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/vendor-returns/r1/cancel')).toBe(true),
    );
  });

  it('a new return from a receipt is prefilled with the vendor, the place and the items, and needs a quantity and a reason', async () => {
    const calls = mockApi({
      ...ops,
      'GET /goods-receipts/g1': {
        vendor: { id: 'v1', name: 'Agro Supplies Ltd' },
        location: { id: 'loc-cat', name: 'Cathedral store' },
        lines: [{ product: { id: 'p1', name: 'Cattle drench' } }],
      },
      'GET /vendors': {
        items: [{ id: 'v1', name: 'Agro Supplies Ltd', isActive: true }],
        page: 1,
        pageSize: 100,
        total: 1,
      },
      'GET /stock/p1/locations': { locations: [{ locationId: 'loc-cat', batches: [] }] },
      'POST /vendor-returns': { id: 'r1' },
      'GET /vendor-returns/r1': ret({ status: 'DRAFT' }),
    });
    renderAt('/purchasing/returns/new?grnId=g1');
    expect(await screen.findByText('Cattle drench')).toBeInTheDocument();
    await screen.findByRole('option', { name: 'Agro Supplies Ltd' });
    expect(screen.getByLabelText('Vendor')).toHaveValue('v1');
    await userEvent.click(screen.getByRole('button', { name: 'Save as draft' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Give every item a quantity above zero.',
    );
    await userEvent.type(screen.getByLabelText('Quantity of Cattle drench'), '24');
    await userEvent.type(screen.getByLabelText(/Why are they going back/), 'Two cartons damaged');
    await userEvent.click(screen.getByRole('button', { name: 'Save as draft' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/vendor-returns')).toBe(true),
    );
    expect(calls.find((c) => c.method === 'POST' && c.path === '/vendor-returns')!.body).toEqual({
      vendorId: 'v1',
      grnId: 'g1',
      locationId: 'loc-cat',
      reason: 'Two cartons damaged',
      lines: [{ productId: 'p1', qtyBase: '24' }],
    });
  });
});
