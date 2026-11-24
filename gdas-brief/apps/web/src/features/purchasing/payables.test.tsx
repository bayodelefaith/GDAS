import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const admin = { 'GET /auth/me': meOf('ADMIN'), 'GET /approvals/pending-count': { count: 0 } };
// The real Operations Manager may do everything except what Admin alone does, such as writing off.
const opsMe = meOf('OPS_MANAGER', {
  abilityRules: [
    ...meOf('OPS_MANAGER').abilityRules,
    { action: 'approve', inverted: true, subject: 'Credit' },
  ],
});
const ops = { 'GET /auth/me': opsMe, 'GET /approvals/pending-count': { count: 0 } };

const vendors = {
  'GET /vendors': {
    items: [{ id: 'v1', name: 'Agro Supplies Ltd', isActive: true }],
    page: 1,
    pageSize: 100,
    total: 1,
  },
};
const row = (over: object = {}) => ({
  id: 'i1',
  vendor: { id: 'v1', name: 'Agro Supplies Ltd' },
  invoiceNo: 'INV-77',
  invoiceDate: '2026-11-01',
  dueDate: '2026-11-15',
  amount: '100000.00',
  amountPaid: '0.00',
  balance: '100000.00',
  status: 'UNPAID',
  daysPastDue: 0,
  matchStatus: 'MATCHED',
  ...over,
});
const invoice = (over: object = {}) => ({
  ...row(),
  vatAmount: null,
  whtAmount: null,
  writtenOffAmount: '0.00',
  matchDetail: null,
  varianceAcknowledgedAt: null,
  fileId: null,
  notes: null,
  cancelReason: null,
  writeOffReason: null,
  version: 1,
  lines: [
    {
      lineNo: 1,
      product: { id: 'p1', name: 'Cattle drench' },
      pack: { id: 'k1', name: 'Carton of 12' },
      qtyPacks: '20',
      unitPrice: '5000.00',
    },
  ],
  orders: [{ id: 'po1', number: 'PO-2026-000001' }],
  receipts: [{ id: 'g1', number: 'GRN-2026-000001' }],
  ...over,
});
const page = (items: object[]) => ({ items, page: 1, pageSize: 25, total: items.length });

describe('vendor invoices list', () => {
  it('shows what is owing, what is late, and the match for each', async () => {
    mockApi({
      ...ops,
      ...vendors,
      'GET /vendor-invoices': page([
        row({
          status: 'OVERDUE',
          daysPastDue: 8,
          matchStatus: 'PRICE_VARIANCE',
          balance: '60000.00',
          amountPaid: '40000.00',
        }),
        row({ id: 'i2', invoiceNo: 'INV-78', matchStatus: 'UNMATCHED' }),
      ]),
    });
    renderAt('/purchasing/invoices');
    const late = within(await screen.findByRole('row', { name: /INV-77/ }));
    expect(late.getByText('8 days late')).toBeInTheDocument();
    expect(late.getByText('₦60,000.00')).toBeInTheDocument();
    expect(late.getByText('Price differs')).toBeInTheDocument();
    expect(late.getByText('Overdue')).toBeInTheDocument();
    expect(
      within(screen.getByRole('row', { name: /INV-78/ })).getByText('Nothing to match'),
    ).toBeInTheDocument();
  });

  it('only what is still owed is shown to start with, and the match can come from the address', async () => {
    const calls = mockApi({ ...ops, ...vendors, 'GET /vendor-invoices': page([]) });
    renderAt('/purchasing/invoices?matchStatus=PRICE_VARIANCE');
    await screen.findByText('No invoices found');
    const get = calls.filter((c) => c.path === '/vendor-invoices').at(-1);
    expect(get).toBeDefined();
    expect(screen.getByLabelText('Match')).toHaveValue('PRICE_VARIANCE');
    expect(screen.getByLabelText('Only what is still owed')).toBeChecked();
  });
});

describe('one vendor invoice', () => {
  const variance = invoice({
    matchStatus: 'PRICE_VARIANCE',
    matchDetail: {
      expected: '100000.00',
      differencePct: null,
      issues: [
        {
          productId: 'p1',
          packId: 'k1',
          kind: 'PRICE',
          invoicedPrice: '5500.00',
          agreedPrice: '5000.00',
          pct: '10.0000',
        },
        { productId: 'p1', packId: 'k1', kind: 'QTY', invoicedQty: '22', receivedQty: '20' },
      ],
    },
  });

  it('explains a mismatch in plain words, item by item', async () => {
    mockApi({ ...ops, 'GET /vendor-invoices/i1': variance });
    renderAt('/purchasing/invoices/i1');
    expect(await screen.findByRole('heading', { name: 'Invoice INV-77' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Cattle drench: billed at ₦5,500.00 a pack, agreed ₦5,000.00 (10.00% over).',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Cattle drench: billed for 22 but 20 arrived.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'GRN-2026-000001' })).toHaveAttribute(
      'href',
      '/purchasing/receiving/g1',
    );
    expect(screen.getByRole('link', { name: 'Pay this invoice' })).toHaveAttribute(
      'href',
      '/purchasing/payments/new?vendorId=v1&invoiceId=i1',
    );
  });

  it('says so when someone agreed to pay a mismatched invoice anyway', async () => {
    mockApi({
      ...ops,
      'GET /vendor-invoices/i1': { ...variance, varianceAcknowledgedAt: '2026-11-22T10:00:00Z' },
    });
    renderAt('/purchasing/invoices/i1');
    expect(await screen.findByText(/agreed to pay it anyway, on/)).toBeInTheDocument();
  });

  it('a total-only invoice with a difference shows the percentage and what was expected', async () => {
    mockApi({
      ...ops,
      'GET /vendor-invoices/i1': invoice({
        lines: [],
        matchStatus: 'PRICE_VARIANCE',
        matchDetail: { expected: '100000.00', differencePct: '7.5000', issues: [] },
      }),
    });
    renderAt('/purchasing/invoices/i1');
    expect(
      await screen.findByText(/differ from what was received by 7.50% \(expected ₦100,000.00\)/),
    ).toBeInTheDocument();
  });

  it('the Operations Manager cannot write off; an Admin can, with a reason', async () => {
    mockApi({ ...ops, 'GET /vendor-invoices/i1': invoice() });
    const { unmount } = renderAt('/purchasing/invoices/i1');
    await screen.findByRole('heading', { name: 'Invoice INV-77' });
    expect(
      screen.queryByRole('button', { name: 'Write off what is owed' }),
    ).not.toBeInTheDocument();
    unmount();
    vi.unstubAllGlobals();

    const calls = mockApi({
      ...admin,
      'GET /vendor-invoices/i1': invoice(),
      'POST /vendor-invoices/i1/write-off': invoice({ status: 'WRITTEN_OFF' }),
    });
    renderAt('/purchasing/invoices/i1');
    await userEvent.click(await screen.findByRole('button', { name: 'Write off what is owed' }));
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Write off' }));
    expect(calls.some((c) => c.path === '/vendor-invoices/i1/write-off')).toBe(false);
    await userEvent.type(dialog.getByLabelText('Reason (required)'), 'Vendor closed down');
    await userEvent.click(dialog.getByRole('button', { name: 'Write off' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/vendor-invoices/i1/write-off')?.body).toEqual({
        reason: 'Vendor closed down',
      }),
    );
  });

  it('an invoice that has had a payment cannot be cancelled; one that has not, can, with a reason', async () => {
    mockApi({
      ...ops,
      'GET /vendor-invoices/i1': invoice({
        amountPaid: '1000.00',
        balance: '99000.00',
        status: 'PART_PAID',
      }),
    });
    const { unmount } = renderAt('/purchasing/invoices/i1');
    await screen.findByRole('heading', { name: 'Invoice INV-77' });
    expect(screen.queryByRole('button', { name: 'Cancel the invoice' })).not.toBeInTheDocument();
    unmount();
    vi.unstubAllGlobals();

    const calls = mockApi({
      ...ops,
      'GET /vendor-invoices/i1': invoice(),
      'POST /vendor-invoices/i1/cancel': invoice({ status: 'CANCELLED' }),
    });
    renderAt('/purchasing/invoices/i1');
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel the invoice' }));
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.type(dialog.getByLabelText('Reason (required)'), 'Entered twice');
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel the invoice' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/vendor-invoices/i1/cancel')?.body).toEqual({
        reason: 'Entered twice',
      }),
    );
  });

  it('can be checked again, and a settled invoice offers no payment', async () => {
    const calls = mockApi({
      ...ops,
      'GET /vendor-invoices/i1': invoice(),
      'POST /vendor-invoices/i1/match': invoice(),
    });
    const { unmount } = renderAt('/purchasing/invoices/i1');
    await userEvent.click(await screen.findByRole('button', { name: 'Check it again' }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/vendor-invoices/i1/match')).toBe(true),
    );
    unmount();
    vi.unstubAllGlobals();
    mockApi({
      ...ops,
      'GET /vendor-invoices/i1': invoice({
        status: 'PAID',
        balance: '0.00',
        amountPaid: '100000.00',
      }),
    });
    renderAt('/purchasing/invoices/i1');
    await screen.findByRole('heading', { name: 'Invoice INV-77' });
    expect(screen.queryByRole('link', { name: 'Pay this invoice' })).not.toBeInTheDocument();
  });
});

describe('recording a vendor invoice', () => {
  const routes = (extra: Record<string, unknown> = {}) => ({
    ...ops,
    ...vendors,
    'GET /goods-receipts': {
      items: [{ id: 'g1', number: 'GRN-2026-000001', po: { number: 'PO-2026-000001' } }],
      page: 1,
      pageSize: 50,
      total: 1,
    },
    'GET /purchase-orders': {
      items: [
        { id: 'po1', number: 'PO-2026-000001', status: 'RECEIVED' },
        { id: 'po2', number: 'PO-2026-000002', status: 'DRAFT' },
      ],
      page: 1,
      pageSize: 50,
      total: 2,
    },
    'GET /goods-receipts/g1': {
      lines: [
        {
          product: { id: 'p1', name: 'Cattle drench' },
          pack: { id: 'k1', name: 'Carton of 12' },
          qtyPacks: '20',
        },
        { product: { id: 'p2', name: 'Spade' }, pack: { id: 'k2', name: 'Each' }, qtyPacks: '0' },
      ],
    },
    'POST /vendor-invoices': { id: 'i9' },
    'GET /vendor-invoices/i9': invoice({ id: 'i9' }),
    ...extra,
  });

  it('says what is missing, then sends the receipts it bills; draft orders are not offered', async () => {
    const calls = mockApi(routes());
    renderAt('/purchasing/invoices/new');
    await screen.findByRole('option', { name: 'Agro Supplies Ltd' });
    await userEvent.click(screen.getByRole('button', { name: 'Save and check the invoice' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose the vendor.');
    await userEvent.selectOptions(screen.getByLabelText('Vendor'), 'v1');
    expect(
      await screen.findByLabelText('GRN-2026-000001 (order PO-2026-000001)'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('PO-2026-000001')).toBeInTheDocument();
    expect(screen.queryByLabelText('PO-2026-000002')).not.toBeInTheDocument(); // still a draft
    await userEvent.type(screen.getByLabelText('Invoice number'), 'INV-77');
    await userEvent.type(screen.getByLabelText('Invoice total (₦)'), '107500');
    await userEvent.type(screen.getByLabelText('VAT in the total (₦)'), '7500');
    await userEvent.click(screen.getByLabelText('GRN-2026-000001 (order PO-2026-000001)'));
    await userEvent.click(screen.getByRole('button', { name: 'Save and check the invoice' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/vendor-invoices')).toBe(true),
    );
    const body = calls.find((c) => c.method === 'POST' && c.path === '/vendor-invoices')!
      .body as Record<string, unknown>;
    expect(body).toMatchObject({
      vendorId: 'v1',
      invoiceNo: 'INV-77',
      amount: '107500',
      vatAmount: '7500',
      grnIds: ['g1'],
      poIds: [],
    });
    expect(body).not.toHaveProperty('lines'); // totals only: lines are optional
    expect(body).not.toHaveProperty('dueDate'); // the vendor's terms decide
  });

  it('starts the item lines from what was received, skips items that never arrived, and compares the sum with the total', async () => {
    const calls = mockApi(routes());
    renderAt('/purchasing/invoices/new');
    await screen.findByRole('option', { name: 'Agro Supplies Ltd' });
    await userEvent.selectOptions(screen.getByLabelText('Vendor'), 'v1');
    await userEvent.click(await screen.findByLabelText('GRN-2026-000001 (order PO-2026-000001)'));
    await userEvent.click(screen.getByRole('button', { name: 'Start from the received items' }));
    expect(await screen.findByLabelText('Packs of Cattle drench')).toHaveValue('20');
    expect(screen.queryByLabelText('Packs of Spade')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Price of Cattle drench'), '5000');
    await userEvent.type(screen.getByLabelText('Invoice number'), 'INV-77');
    await userEvent.type(screen.getByLabelText('Invoice total (₦)'), '107500');
    await userEvent.type(screen.getByLabelText('VAT in the total (₦)'), '7500');
    expect(
      screen.getByText(
        /The items add up to ₦100,000.00; the invoice less VAT is ₦100,000.00\. They must be equal\./,
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save and check the invoice' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/vendor-invoices')).toBe(true),
    );
    expect(
      calls.find((c) => c.method === 'POST' && c.path === '/vendor-invoices')!.body,
    ).toMatchObject({
      lines: [{ productId: 'p1', packId: 'k1', qtyPacks: '20', unitPrice: '5000' }],
    });
  });

  it('shows the server’s refusal of a duplicate invoice number', async () => {
    mockApi(
      routes({
        'POST /vendor-invoices': () =>
          apiError(409, 'DUPLICATE', 'This vendor already has an invoice INV-77.'),
      }),
    );
    renderAt('/purchasing/invoices/new');
    await screen.findByRole('option', { name: 'Agro Supplies Ltd' });
    await userEvent.selectOptions(screen.getByLabelText('Vendor'), 'v1');
    await userEvent.type(screen.getByLabelText('Invoice number'), 'INV-77');
    await userEvent.type(screen.getByLabelText('Invoice total (₦)'), '1000');
    await userEvent.click(screen.getByRole('button', { name: 'Save and check the invoice' }));
    expect(
      await screen.findByText('This vendor already has an invoice INV-77.'),
    ).toBeInTheDocument();
  });
});

describe('recording a payment', () => {
  const open = (items: object[]) => ({ ...page(items), pageSize: 100 });
  const owing = [
    row({
      id: 'i1',
      invoiceNo: 'INV-1',
      dueDate: '2026-10-01',
      balance: '30000.00',
      amount: '30000.00',
    }),
    row({
      id: 'i2',
      invoiceNo: 'INV-2',
      dueDate: '2026-11-01',
      balance: '50000.00',
      amount: '50000.00',
      matchStatus: 'PRICE_VARIANCE',
    }),
  ];
  const routes = (extra: Record<string, unknown> = {}) => ({
    ...ops,
    ...vendors,
    'GET /vendor-invoices': open(owing),
    'POST /vendor-payments': { id: 'pay1' },
    'GET /vendor-payments/pay1': {
      id: 'pay1',
      number: 'VPY-2026-000001',
      vendor: { id: 'v1', name: 'Agro Supplies Ltd' },
      paidAt: '2026-11-23',
      amount: '40000.00',
      method: 'TRANSFER',
      reference: 'TRF-1',
      notes: null,
      unallocated: '0.00',
      allocations: [],
    },
    ...extra,
  });

  it('pays the oldest due first by default: no allocations are sent, a transfer needs a reference, the rest stays on account', async () => {
    const calls = mockApi(routes());
    renderAt('/purchasing/payments/new?vendorId=v1');
    await screen.findByText('INV-1');
    await userEvent.type(screen.getByLabelText('Amount paid (₦)'), '100000');
    expect(
      screen.getByText('₦20,000.00 will stay on account for this vendor.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Record the payment' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Enter the transfer reference or the cheque number',
    );
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await userEvent.type(screen.getByLabelText('Reference'), 'TRF-1');
    await userEvent.click(screen.getByRole('button', { name: 'Record the payment' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/vendor-payments')).toBe(true),
    );
    const post = calls.find((c) => c.method === 'POST' && c.path === '/vendor-payments')!;
    expect(post.body).toMatchObject({
      vendorId: 'v1',
      amount: '100000',
      method: 'TRANSFER',
      reference: 'TRF-1',
      acknowledgeVariance: false,
    });
    expect(post.body).not.toHaveProperty('allocations');
    expect(post.headers['Idempotency-Key']).toBeTruthy();
    expect(
      await screen.findByRole('heading', { name: 'Payment VPY-2026-000001' }),
    ).toBeInTheDocument();
  });

  it('coming from an invoice, it starts on that invoice for what it owes, and sends exactly those allocations', async () => {
    const calls = mockApi(routes());
    renderAt('/purchasing/payments/new?vendorId=v1&invoiceId=i1');
    expect(await screen.findByLabelText('Pay on INV-1')).toHaveValue('30000.00');
    expect(screen.getByLabelText('Amount paid (₦)')).toHaveValue('30000.00');
    await userEvent.selectOptions(screen.getByLabelText('How'), 'CASH');
    await userEvent.click(screen.getByRole('button', { name: 'Record the payment' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/vendor-payments')).toBe(true),
    );
    expect(
      calls.find((c) => c.method === 'POST' && c.path === '/vendor-payments')!.body,
    ).toMatchObject({
      amount: '30000.00',
      method: 'CASH',
      allocations: [{ invoiceId: 'i1', amount: '30000.00' }],
    });
  });

  it('choosing invoices: amounts that add up to more than the payment are refused', async () => {
    const calls = mockApi(routes());
    renderAt('/purchasing/payments/new?vendorId=v1');
    await screen.findByText('INV-1');
    await userEvent.click(screen.getByLabelText('I will choose'));
    await userEvent.type(screen.getByLabelText('Amount paid (₦)'), '10000');
    await userEvent.selectOptions(screen.getByLabelText('How'), 'CASH');
    await userEvent.type(screen.getByLabelText('Pay on INV-1'), '12000');
    await userEvent.click(screen.getByRole('button', { name: 'Record the payment' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The invoices add up to more than you are paying.',
    );
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('an invoice that does not match is paid only after the payer confirms; the retry says so and uses a new key', async () => {
    let attempt = 0;
    const calls = mockApi(
      routes({
        'POST /vendor-payments': ({ body }: { body: { acknowledgeVariance?: boolean } }) => {
          attempt++;
          return body.acknowledgeVariance
            ? { id: 'pay1' }
            : apiError(
                409,
                'INVALID_STATE',
                'INV-2 does not match what was ordered and received.',
                {
                  needsAcknowledgement: true,
                  invoices: [{ id: 'i2', invoiceNo: 'INV-2', matchStatus: 'PRICE_VARIANCE' }],
                },
              );
        },
      }),
    );
    renderAt('/purchasing/payments/new?vendorId=v1');
    await screen.findByText('INV-1');
    await userEvent.type(screen.getByLabelText('Amount paid (₦)'), '80000');
    await userEvent.selectOptions(screen.getByLabelText('How'), 'CASH');
    await userEvent.click(screen.getByRole('button', { name: 'Record the payment' }));
    const panel = await screen.findByRole('alert');
    expect(panel).toHaveTextContent('do not match what was ordered and received');
    expect(within(panel).getByRole('link', { name: 'INV-2' })).toHaveAttribute(
      'href',
      '/purchasing/invoices/i2',
    );
    const pay = screen.getByRole('button', { name: 'Pay anyway' });
    expect(pay).toBeDisabled(); // not until they tick the box
    await userEvent.click(screen.getByLabelText('I have checked, and I want to pay these anyway.'));
    await userEvent.click(pay);
    await waitFor(() => expect(attempt).toBe(2));
    const posts = calls.filter((c) => c.method === 'POST' && c.path === '/vendor-payments');
    expect(posts[1]!.body).toMatchObject({ acknowledgeVariance: true });
    expect(posts[1]!.headers['Idempotency-Key']).not.toBe(posts[0]!.headers['Idempotency-Key']);
  });

  it('nothing owed: the payment is kept on account', async () => {
    mockApi(routes({ 'GET /vendor-invoices': open([]) }));
    renderAt('/purchasing/payments/new?vendorId=v1');
    expect(await screen.findByText(/payment is kept on account/)).toBeInTheDocument();
  });
});

describe('payments list and one payment', () => {
  const pay = (over: object = {}) => ({
    id: 'pay1',
    number: 'VPY-2026-000001',
    vendor: { id: 'v1', name: 'Agro Supplies Ltd' },
    paidAt: '2026-11-20',
    amount: '50000.00',
    method: 'TRANSFER',
    reference: 'TRF-9',
    notes: null,
    unallocated: '20000.00',
    allocations: [{ id: 'a1', invoice: { id: 'i1', invoiceNo: 'INV-1' }, amount: '30000.00' }],
    ...over,
  });

  it('lists payments and flags money still on account', async () => {
    mockApi({
      ...ops,
      ...vendors,
      'GET /vendor-payments': page([
        pay(),
        pay({ id: 'pay2', number: 'VPY-2026-000002', unallocated: '0.00' }),
      ]),
    });
    renderAt('/purchasing/payments');
    const r = within(await screen.findByRole('row', { name: /VPY-2026-000001/ }));
    expect(r.getByText('₦20,000.00')).toBeInTheDocument();
    expect(r.getByText('TRF-9')).toBeInTheDocument();
  });

  it('money left on account can be put on invoices later, oldest due first, but never more than is left', async () => {
    const calls = mockApi({
      ...ops,
      'GET /vendor-payments/pay1': pay(),
      'GET /vendor-invoices': {
        ...page([
          row({ id: 'i3', invoiceNo: 'INV-3', balance: '15000.00' }),
          row({ id: 'i4', invoiceNo: 'INV-4', balance: '40000.00' }),
        ]),
        pageSize: 100,
      },
      'POST /vendor-payments/pay1/allocate': pay({ unallocated: '0.00' }),
    });
    renderAt('/purchasing/payments/pay1');
    expect(await screen.findByLabelText('Use on INV-3')).toHaveValue('15000.00');
    expect(screen.getByLabelText('Use on INV-4')).toHaveValue('5000.00'); // what is left of the 20,000
    await userEvent.clear(screen.getByLabelText('Use on INV-4'));
    await userEvent.type(screen.getByLabelText('Use on INV-4'), '9000');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'more than the ₦20,000.00 left on this payment',
    );
    expect(screen.getByRole('button', { name: 'Use it on these invoices' })).toBeDisabled();
    await userEvent.clear(screen.getByLabelText('Use on INV-4'));
    await userEvent.type(screen.getByLabelText('Use on INV-4'), '5000');
    await userEvent.click(screen.getByRole('button', { name: 'Use it on these invoices' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/vendor-payments/pay1/allocate')?.body).toEqual({
        allocations: [
          { invoiceId: 'i3', amount: '15000.00' },
          { invoiceId: 'i4', amount: '5000' },
        ],
        acknowledgeVariance: false,
      }),
    );
  });

  it('a payment fully used shows no allocation form', async () => {
    mockApi({ ...ops, 'GET /vendor-payments/pay1': pay({ unallocated: '0.00' }) });
    renderAt('/purchasing/payments/pay1');
    await screen.findByRole('heading', { name: 'Payment VPY-2026-000001' });
    expect(screen.queryByText('Put the rest on invoices')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'INV-1' })).toHaveAttribute(
      'href',
      '/purchasing/invoices/i1',
    );
  });
});

describe('who we owe', () => {
  it('shows each vendor by how late it is, with totals, money on account and unused credit', async () => {
    mockApi({
      ...ops,
      'GET /payables/aging': {
        asOf: '2026-11-23',
        totals: {
          CURRENT: '100000.00',
          D1_30: '50000.00',
          D31_60: '0.00',
          D61_90: '0.00',
          D90_PLUS: '25000.00',
          total: '175000.00',
        },
        vendors: [
          {
            vendor: { id: 'v1', name: 'Agro Supplies Ltd' },
            CURRENT: '100000.00',
            D1_30: '50000.00',
            D31_60: '0.00',
            D61_90: '0.00',
            D90_PLUS: '25000.00',
            total: '175000.00',
            paidOnAccount: '10000.00',
            unusedCredit: '2500.00',
          },
        ],
      },
    });
    renderAt('/purchasing/payables');
    const r = within(await screen.findByRole('row', { name: /Agro Supplies Ltd/ }));
    expect(r.getByRole('link', { name: 'Agro Supplies Ltd' })).toHaveAttribute(
      'href',
      '/purchasing/vendors/v1/statement',
    );
    expect(r.getByText('₦175,000.00')).toBeInTheDocument();
    expect(r.getByText('₦10,000.00')).toBeInTheDocument();
    expect(r.getByText('₦2,500.00')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Over 90' })).toBeInTheDocument();
  });

  it('says when nothing is owed', async () => {
    mockApi({
      ...ops,
      'GET /payables/aging': {
        asOf: '2026-11-23',
        totals: {
          CURRENT: '0.00',
          D1_30: '0.00',
          D31_60: '0.00',
          D61_90: '0.00',
          D90_PLUS: '0.00',
          total: '0.00',
        },
        vendors: [],
      },
    });
    renderAt('/purchasing/payables');
    expect(await screen.findByText('Nothing is owed')).toBeInTheDocument();
  });
});

describe('a vendor statement and credit', () => {
  const statement = {
    vendor: { id: 'v1', name: 'Agro Supplies Ltd', paymentTermsDays: 14, paymentTermsText: null },
    openingBalance: '0.00',
    closingBalance: '80000.00',
    openInvoices: 1,
    overdue: '80000.00',
    lines: [
      {
        date: '2026-10-01',
        kind: 'INVOICE',
        reference: 'INV-1',
        owed: '100000.00',
        paid: '0.00',
        balance: '100000.00',
      },
      {
        date: '2026-10-20',
        kind: 'PAYMENT',
        reference: 'VPY-2026-000001',
        owed: '0.00',
        paid: '20000.00',
        balance: '80000.00',
      },
    ],
    orders: [
      {
        id: 'po1',
        number: 'PO-2026-000001',
        status: 'RECEIVED',
        orderDate: '2026-09-28',
        total: '100000.00',
      },
    ],
    receipts: [
      { id: 'g1', number: 'GRN-2026-000001', receivedOn: '2026-09-30', order: 'PO-2026-000001' },
    ],
  };
  const credit = {
    id: 'c1',
    amount: '12000.00',
    appliedAmount: '2000.00',
    remaining: '10000.00',
    vendorReturn: { id: 'r1', number: 'VRT-2026-000001' },
    note: null,
    createdAt: '2026-10-25T10:00:00Z',
  };

  it('shows the running balance, what is late, and the orders and receipts for reference', async () => {
    mockApi({
      ...ops,
      'GET /vendors/v1/statement': statement,
      'GET /vendors/v1/credit-notes': { items: [] },
    });
    renderAt('/purchasing/vendors/v1/statement');
    expect(
      await screen.findByRole('heading', { name: 'Agro Supplies Ltd: statement' }),
    ).toBeInTheDocument();
    const paid = within(screen.getByRole('row', { name: /VPY-2026-000001/ }));
    expect(paid.getByText('Payment')).toBeInTheDocument();
    expect(paid.getAllByText('₦80,000.00').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'PO-2026-000001' })).toHaveAttribute(
      'href',
      '/purchasing/orders/po1',
    );
    expect(screen.getByRole('link', { name: 'GRN-2026-000001' })).toHaveAttribute(
      'href',
      '/purchasing/receiving/g1',
    );
    expect(screen.queryByText('Credit you can use')).not.toBeInTheDocument();
  });

  it('credit from a return can be used on open invoices, oldest due first, and a mismatch needs confirming', async () => {
    let call = 0;
    const calls = mockApi({
      ...ops,
      'GET /vendors/v1/statement': statement,
      'GET /vendors/v1/credit-notes': { items: [credit] },
      'GET /vendor-invoices': {
        ...page([row({ id: 'i1', invoiceNo: 'INV-1', balance: '80000.00' })]),
        pageSize: 100,
      },
      'POST /vendor-credit-notes/c1/apply': ({
        body,
      }: {
        body: { acknowledgeVariance?: boolean };
      }) => {
        call++;
        return body.acknowledgeVariance
          ? { items: [] }
          : apiError(409, 'INVALID_STATE', 'INV-1 does not match.', {
              needsAcknowledgement: true,
              invoices: [{ id: 'i1', invoiceNo: 'INV-1', matchStatus: 'QTY_VARIANCE' }],
            });
      },
    });
    renderAt('/purchasing/vendors/v1/statement');
    expect(await screen.findByText('Credit you can use')).toBeInTheDocument();
    expect(screen.getByText('Return VRT-2026-000001')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Use it' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByLabelText(/INV-1: owing ₦80,000.00/)).toHaveValue('10000.00'); // all the credit left
    await userEvent.click(dialog.getByRole('button', { name: 'Use the credit' }));
    await dialog.findByText(/do not match what was ordered and received/);
    await userEvent.click(dialog.getByLabelText('I have checked, and I want to pay these anyway.'));
    await userEvent.click(dialog.getByRole('button', { name: 'Use it anyway' }));
    await waitFor(() => expect(call).toBe(2));
    expect(calls.filter((c) => c.path === '/vendor-credit-notes/c1/apply')[1]!.body).toEqual({
      allocations: [{ invoiceId: 'i1', amount: '10000.00' }],
      acknowledgeVariance: true,
    });
  });
});
