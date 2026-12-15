import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, meOf, mockApi, renderAt } from '@/test/mockApi';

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
const admin = {
  'GET /auth/me': meOf('ADMIN'),
  'GET /approvals/pending-count': { count: 0 },
  ...locations,
};
const attendant = { 'GET /auth/me': meOf('STORE_ATTENDANT'), ...locations };

const line = (over: object = {}) => ({
  id: 'l1',
  lineNo: 1,
  product: { id: 'p1', sku: 'DRENCH-1', name: 'Cattle drench', baseUom: 'ML' },
  pack: { id: 'k1', name: 'Carton of 12', unitsPerPack: '12' },
  qtyPacks: '10',
  unitPrice: '5000.00',
  lineTotal: '50000.00',
  qtyReceivedBase: '0',
  qtyReceivedPacks: '0',
  note: null,
  ...over,
});
const order = (over: object = {}) => ({
  id: 'po1',
  number: 'PO-2026-000001',
  displayNumber: 'PO-2026-000001',
  revision: 0,
  status: 'DRAFT',
  vendor: { id: 'v1', name: 'Agro Supplies Ltd', isActive: true },
  deliveryLocation: { id: 'loc-cat', name: 'Cathedral store' },
  deliverToPiggery: false,
  orderDate: '2026-11-20',
  expectedDate: '2026-11-27',
  promisedDate: null,
  notes: null,
  subtotal: '50000.00',
  total: '50000.00',
  splitFlagged: false,
  version: 1,
  createdById: 'someone-else',
  approvedAt: null,
  sentAt: null,
  confirmedAt: null,
  cancelReason: null,
  unpricedLines: 0,
  lines: [line()],
  needsAdmin: false,
  openApprovalId: null,
  ...over,
});
const poRoutes = (po: object, extra: Record<string, unknown> = {}) => ({
  'GET /purchase-orders/po1': po,
  'GET /purchase-orders/po1/revisions': { items: [] },
  'GET /purchase-orders/po1/messages': { items: [] },
  ...extra,
});

describe('purchase orders list', () => {
  const page = (items: object[]) => ({ items, page: 1, pageSize: 25, total: items.length });
  const row = {
    id: 'po1',
    number: 'PO-2026-000001',
    displayNumber: 'PO-2026-000001/R1',
    status: 'SENT',
    vendor: { id: 'v1', name: 'Agro Supplies Ltd' },
    deliveryLocation: { id: 'loc-cat', name: 'Cathedral store' },
    deliverToPiggery: false,
    orderDate: '2026-11-20',
    expectedDate: '2026-11-27',
    lineCount: 2,
    splitFlagged: true,
    createdById: 'u2',
  };

  it('an Operations Manager sees the money and the split-order flag', async () => {
    mockApi({
      ...ops,
      'GET /purchase-orders': page([{ ...row, total: '150000.00' }]),
      'GET /vendors': page([]),
    });
    renderAt('/purchasing/orders');
    expect(await screen.findByRole('heading', { name: 'Purchase orders' })).toBeInTheDocument();
    const r = within(await screen.findByRole('row', { name: /PO-2026-000001\/R1/ }));
    expect(r.getByText('₦150,000.00')).toBeInTheDocument();
    expect(r.getByText('Split order')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Total' })).toBeInTheDocument();
  });

  it('an attendant sees their drafts with no totals, and no vendor filter', async () => {
    mockApi({
      ...attendant,
      'GET /purchase-orders': page([{ ...row, status: 'DRAFT', splitFlagged: false }]),
    });
    renderAt('/purchasing/orders');
    expect(await screen.findByRole('heading', { name: 'My order drafts' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Total' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Vendor')).not.toBeInTheDocument();
    // One in the section tabs, one in the page header.
    expect(screen.getAllByRole('link', { name: 'Reorder list' }).length).toBeGreaterThanOrEqual(1);
    // An attendant cannot choose a vendor, so there is no "New order" button.
    expect(screen.queryByRole('link', { name: /New order/ })).not.toBeInTheDocument();
  });

  it('starts from the status in the address, as the overview tiles link', async () => {
    const calls = mockApi({ ...ops, 'GET /purchase-orders': page([]), 'GET /vendors': page([]) });
    renderAt('/purchasing/orders?status=APPROVED');
    await screen.findByText('No orders match');
    await waitFor(() => {
      const get = calls.filter((c) => c.path === '/purchase-orders').at(-1);
      expect(get).toBeDefined();
    });
    expect(screen.getByLabelText('Status')).toHaveValue('APPROVED');
  });

  it('shows the four figures and the threshold rule, and searches by number or vendor', async () => {
    const calls = mockApi({
      ...ops,
      'GET /purchase-orders': page([]),
      'GET /vendors': page([]),
      'GET /purchase-orders/summary': {
        approvalLimit: '200000.00',
        open: { count: 11, total: '3412800.00' },
        approvedNotSent: 2,
        late: { count: 1, oldest: { vendor: 'VetCare', daysLate: 3 } },
        payablesDue: { count: 4, total: '1208400.00', weekEnds: '2026-12-13' },
      },
    });
    const user = userEvent.setup();
    renderAt('/purchasing/orders');
    expect(await screen.findByText(/POs up to ₦200,000.00/)).toBeInTheDocument();
    expect(await screen.findByText('₦3,412,800.00 total')).toBeInTheDocument();
    expect(screen.getByText('VetCare · 3 days late')).toBeInTheDocument();
    expect(screen.getByText('₦1,208,400.00')).toBeInTheDocument();
    expect(screen.getByText('4 vendor invoices')).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Search PO number or vendor' }), 'agro');
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/purchase-orders' && c.search.includes('q=agro'))).toBe(
        true,
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Sent' }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.path === '/purchase-orders' && c.search.includes('stage=SENT')),
      ).toBe(true),
    );
  });
});

describe('purchase order detail: what each person can do', () => {
  it('Operations Manager, order within the limit: fill prices, approve (a confirmation says approving does not send)', async () => {
    const calls = mockApi({
      ...ops,
      ...poRoutes(
        order({
          unpricedLines: 1,
          lines: [line({ unitPrice: null, lineTotal: null })],
          total: '0.00',
        }),
        {
          'POST /purchase-orders/po1/fill-prices': order(),
          'POST /purchase-orders/po1/approve': order({ status: 'APPROVED' }),
        },
      ),
    });
    renderAt('/purchasing/orders/po1');
    await screen.findByRole('heading', { name: 'PO-2026-000001' });
    expect(
      screen.getByRole('button', { name: 'Fill prices from the vendor list' }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Fill prices from the vendor list' }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/purchase-orders/po1/fill-prices')).toBe(true),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/does not send the order/)).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === 'POST' && c.path === '/purchase-orders/po1/approve'),
      ).toBe(true),
    );
  });

  it('typed prices are saved with their line numbers', async () => {
    const calls = mockApi({
      ...ops,
      ...poRoutes(
        order({
          unpricedLines: 1,
          lines: [line({ unitPrice: null, lineTotal: null })],
          total: '0.00',
        }),
        {
          'POST /purchase-orders/po1/prices': order(),
        },
      ),
    });
    renderAt('/purchasing/orders/po1');
    await userEvent.type(await screen.findByLabelText('Price for Cattle drench'), '4800');
    await userEvent.click(screen.getByRole('button', { name: 'Save the prices I typed' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/purchase-orders/po1/prices')?.body).toEqual({
        prices: [{ lineNo: 1, unitPrice: '4800' }],
      }),
    );
  });

  it('above ₦200,000 an Operations Manager cannot approve or send; they are told an Admin must', async () => {
    mockApi({ ...ops, ...poRoutes(order({ total: '250000.00', needsAdmin: true })) });
    renderAt('/purchasing/orders/po1');
    await screen.findByRole('heading', { name: 'PO-2026-000001' });
    expect(screen.getByText(/above the Operations Manager.s limit/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send for Admin approval' })).toBeInTheDocument();
  });

  it('an Admin can approve the same order', async () => {
    mockApi({ ...admin, ...poRoutes(order({ total: '250000.00', needsAdmin: true })) });
    renderAt('/purchasing/orders/po1');
    await screen.findByRole('heading', { name: 'PO-2026-000001' });
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(screen.queryByText(/above the Operations Manager.s limit/)).not.toBeInTheDocument();
  });

  it('Send is disabled until the order is approved, and says why', async () => {
    mockApi({ ...ops, ...poRoutes(order({ status: 'DRAFT' })) });
    renderAt('/purchasing/orders/po1');
    expect(
      await screen.findByRole('button', { name: 'Send to the vendor · approve first' }),
    ).toBeDisabled();
  });

  it('above the limit an Operations Manager sees Send disabled: an Admin has to send it', async () => {
    mockApi({
      ...ops,
      ...poRoutes(order({ status: 'APPROVED', total: '250000.00', needsAdmin: true })),
    });
    renderAt('/purchasing/orders/po1');
    expect(
      await screen.findByRole('button', { name: 'Send to the vendor · an Admin has to send it' }),
    ).toBeDisabled();
  });

  it('an approved order offers Send, as a separate step; a sent one offers resend, confirm, amend, receive and cancel', async () => {
    mockApi({ ...ops, ...poRoutes(order({ status: 'APPROVED' })) });
    const { unmount } = renderAt('/purchasing/orders/po1');
    expect(await screen.findByRole('button', { name: 'Send to the vendor' })).toBeEnabled();
    unmount();
    vi.unstubAllGlobals();

    mockApi({ ...ops, ...poRoutes(order({ status: 'SENT', sentAt: '2026-11-21T09:00:00Z' })) });
    renderAt('/purchasing/orders/po1');
    await screen.findByRole('link', { name: 'Send again' });
    // 09:00 UTC is 10:00 in Lagos: the Send button says when it went.
    expect(screen.getByRole('button', { name: 'Sent 10:00' })).toBeDisabled();
    for (const name of ['Vendor confirmed', 'Cancel the order'])
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Change the order' })).toHaveAttribute(
      'href',
      '/purchasing/orders/po1/amend',
    );
    expect(screen.getByRole('link', { name: 'Receive goods' })).toHaveAttribute(
      'href',
      '/purchasing/receiving/new?poId=po1',
    );
  });

  it('a part-received order cannot be cancelled, only closed short, and a reason is needed', async () => {
    const calls = mockApi({
      ...ops,
      ...poRoutes(order({ status: 'PARTIALLY_RECEIVED' }), {
        'POST /purchase-orders/po1/close': order({ status: 'CLOSED' }),
      }),
    });
    renderAt('/purchasing/orders/po1');
    await screen.findByRole('button', { name: 'Close what is still owed' });
    expect(screen.queryByRole('button', { name: 'Cancel the order' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close what is still owed' }));
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.type(
      dialog.getByLabelText('Reason (required)'),
      'Vendor cannot supply the rest',
    );
    await userEvent.click(dialog.getByRole('button', { name: 'Close' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/purchase-orders/po1/close')?.body).toEqual({
        reason: 'Vendor cannot supply the rest',
      }),
    );
  });

  it('cancelling needs a reason; after cancelling a sent order the vendor can be told', async () => {
    const calls = mockApi({
      ...ops,
      ...poRoutes(order({ status: 'SENT', sentAt: '2026-11-21T09:00:00Z' }), {
        'POST /purchase-orders/po1/cancel': { vendorShouldBeTold: true },
      }),
    });
    renderAt('/purchasing/orders/po1');
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel the order' }));
    const dialog = within(await screen.findByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel the order' }));
    expect(calls.some((c) => c.path === '/purchase-orders/po1/cancel')).toBe(false); // no reason, nothing sent
    await userEvent.type(dialog.getByLabelText('Reason (required)'), 'Too slow');
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel the order' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/purchase-orders/po1/cancel')?.body).toEqual({
        reason: 'Too slow',
      }),
    );
    expect(await screen.findByRole('link', { name: 'Tell them it is cancelled' })).toHaveAttribute(
      'href',
      '/purchasing/orders/po1/send?mode=cancel',
    );
  });

  it('an attendant sees their own draft with quantities only, can send it for approval, and cannot approve', async () => {
    const calls = mockApi({
      ...attendant,
      'GET /purchase-orders/po1': {
        ...order({
          createdById: 'u1',
          lines: [line({ unitPrice: undefined, lineTotal: undefined })],
        }),
        subtotal: undefined,
        total: undefined,
        needsAdmin: undefined,
        openApprovalId: undefined,
      },
      'POST /purchase-orders/po1/submit': order({ status: 'PENDING_APPROVAL' }),
    });
    renderAt('/purchasing/orders/po1');
    await screen.findByRole('heading', { name: 'PO-2026-000001' });
    expect(screen.queryByRole('columnheader', { name: /Price/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Total' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Messages to the vendor/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/purchase-orders/po1/submit')).toBe(true),
    );
    // Managers-only data is never requested for an attendant.
    expect(calls.some((c) => c.path.endsWith('/messages') || c.path.endsWith('/revisions'))).toBe(
      false,
    );
  });

  it('shows the messages sent to the vendor with their delivery status', async () => {
    mockApi({
      ...ops,
      ...poRoutes(order({ status: 'SENT', sentAt: '2026-11-21T09:00:00Z' }), {
        'GET /purchase-orders/po1/messages': {
          items: [
            {
              id: 'm1',
              channel: 'EMAIL',
              toAddress: 'orders@agro.example',
              subject: 'PO',
              status: 'BOUNCED',
              lastError: 'Bounced: no such user',
              createdAt: '2026-11-21T09:00:00Z',
            },
            {
              id: 'm2',
              channel: 'SMS',
              toAddress: '+2348031234567',
              subject: null,
              status: 'DELIVERED',
              lastError: null,
              createdAt: '2026-11-21T09:00:01Z',
            },
          ],
        },
      }),
    });
    renderAt('/purchasing/orders/po1');
    expect(await screen.findByText('orders@agro.example')).toBeInTheDocument();
    expect(screen.getByText('Bounced')).toBeInTheDocument();
    expect(screen.getByText('Bounced: no such user')).toBeInTheDocument();
    expect(screen.getByText('Delivered')).toBeInTheDocument();
  });
});

describe('new order', () => {
  it('a manager builds an order from vendor, place and items; a price is sent only when typed', async () => {
    const calls = mockApi({
      ...ops,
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
            sku: 'DRENCH-1',
            name: 'Cattle drench',
            baseUom: 'ML',
            tracksBatch: false,
            packs: [
              { id: 'k1', name: 'Carton of 12', isPurchasable: true, isActive: true },
              { id: 'k2', name: 'Single bottle', isPurchasable: false, isActive: true },
            ],
          },
        ],
        page: 1,
        pageSize: 8,
        total: 1,
      },
      'POST /purchase-orders': { id: 'po9' },
      'GET /purchase-orders/po9': order({ id: 'po9' }),
    });
    renderAt('/purchasing/orders/new');
    await screen.findByRole('option', { name: 'Agro Supplies Ltd' });
    await userEvent.selectOptions(screen.getByLabelText('Vendor'), 'v1');
    await userEvent.selectOptions(screen.getByLabelText('Deliver to'), 'loc-cat');
    await userEvent.type(screen.getByLabelText('Find an item to order'), 'dre');
    await userEvent.click(await screen.findByRole('button', { name: /Cattle drench/ }));
    await userEvent.type(screen.getByLabelText('Packs of Cattle drench'), '10');
    await userEvent.click(screen.getByRole('button', { name: 'Save as draft' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.method === 'POST' && c.path === '/purchase-orders')?.body,
      ).toMatchObject({
        vendorId: 'v1',
        deliveryLocationId: 'loc-cat',
        lines: [{ productId: 'p1', packId: 'k1', qtyPacks: '10' }],
      }),
    );
    const body = calls.find((c) => c.method === 'POST' && c.path === '/purchase-orders')!.body as {
      lines: object[];
    };
    expect(body.lines[0]).not.toHaveProperty('unitPrice');
    await screen.findByRole('heading', { name: 'PO-2026-000001' });
  });

  it('says what is missing before anything is sent', async () => {
    const calls = mockApi({
      ...ops,
      'GET /vendors': { items: [], page: 1, pageSize: 100, total: 0 },
    });
    renderAt('/purchasing/orders/new');
    await userEvent.click(await screen.findByRole('button', { name: 'Save as draft' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a vendor.');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });
});

describe('the Send screen', () => {
  const preview = {
    poNumber: 'PO-2026-000001',
    status: 'APPROVED',
    mode: 'send',
    vendor: {
      id: 'v1',
      name: 'Agro Supplies Ltd',
      emails: ['orders@agro.example', 'sales@agro.example'],
      phones: ['+2348031234567'],
    },
    email: {
      to: ['orders@agro.example'],
      cc: ['admin@gdas.example', 'ops@gdas.example'],
      subject: 'Purchase order PO-2026-000001 from GDAS',
      body: 'Hello Agro Supplies Ltd,\n\nPlease find the order attached.',
    },
    sms: { to: ['+2348031234567'], body: 'GDAS: Purchase order PO-2026-000001 has been sent.' },
    pdf: null,
  };
  const sendRoutes = (extra: Record<string, unknown> = {}) => ({
    ...ops,
    'GET /purchase-orders/po1/send-preview': preview,
    'POST /purchase-orders/po1/send': { status: 'SENT', resent: false, messageIds: ['m1', 'm2'] },
    ...poRoutes(order({ status: 'SENT' })),
    ...extra,
  });

  it('shows exactly what will be sent, and nothing leaves until it is confirmed', async () => {
    const calls = mockApi(sendRoutes());
    renderAt('/purchasing/orders/po1/send');
    expect(await screen.findByRole('heading', { name: 'Send PO-2026-000001' })).toBeInTheDocument();
    expect(screen.getByLabelText('Subject')).toHaveValue(preview.email.subject);
    expect(screen.getByLabelText('Message')).toHaveValue(preview.email.body);
    expect(screen.getByText('orders@agro.example')).toBeInTheDocument();
    expect(screen.getByText(/Copied to: admin@gdas.example, ops@gdas.example/)).toBeInTheDocument();
    expect(screen.getByText('The order PDF is attached.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/Send PO-2026-000001 to Agro Supplies Ltd\?/)).toBeInTheDocument();
    expect(dialog.getByText(/orders@agro.example and texts \+2348031234567/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await userEvent.click(dialog.getByRole('button', { name: 'Send now' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/purchase-orders/po1/send')).toBe(
        true,
      ),
    );
    const post = calls.find((c) => c.method === 'POST' && c.path === '/purchase-orders/po1/send')!;
    // Nothing was reworded, so the template's own wording is used on the server.
    expect(post.body).toEqual({ emailTo: ['orders@agro.example'], smsTo: ['+2348031234567'] });
    expect(post.headers['Idempotency-Key']).toBeTruthy();
  });

  it('reworded text, an extra address and a removed number are sent as chosen', async () => {
    const calls = mockApi(sendRoutes());
    renderAt('/purchasing/orders/po1/send');
    const subject = await screen.findByLabelText('Subject');
    await userEvent.clear(subject);
    await userEvent.type(subject, 'URGENT: our order');
    await userEvent.type(screen.getByLabelText('Add to send to'), 'sales@agro.example');
    await userEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]!);
    await userEvent.click(screen.getByRole('button', { name: 'Remove +2348031234567' }));
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send now' }),
    );
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/purchase-orders/po1/send')).toBe(
        true,
      ),
    );
    expect(
      calls.find((c) => c.method === 'POST' && c.path === '/purchase-orders/po1/send')!.body,
    ).toEqual({
      emailTo: ['orders@agro.example', 'sales@agro.example'],
      smsTo: [],
      subject: 'URGENT: our order',
    });
  });

  it('will not send without an email address, or a text that is too long', async () => {
    mockApi(sendRoutes());
    renderAt('/purchasing/orders/po1/send');
    await screen.findByRole('heading', { name: 'Send PO-2026-000001' });
    await userEvent.click(screen.getByRole('button', { name: 'Remove orders@agro.example' }));
    expect(screen.getByRole('button', { name: /^Send · add a recipient/ })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Add to send to'), 'orders@agro.example');
    await userEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]!);
    expect(screen.getByRole('button', { name: /^Send/ })).toBeEnabled();
    const sms = screen.getByLabelText('Text');
    await userEvent.clear(sms);
    await userEvent.type(sms, 'x'.repeat(321), { delay: null });
    expect(screen.getByText('321 of 320 characters')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Send/ })).toBeDisabled();
  });

  it('shows the server’s reason if sending is refused (over the limit)', async () => {
    mockApi(
      sendRoutes({
        'POST /purchase-orders/po1/send': () =>
          apiError(
            403,
            'THRESHOLD_EXCEEDED',
            'This order is above your limit. An Admin has to send it.',
          ),
      }),
    );
    renderAt('/purchasing/orders/po1/send');
    await userEvent.click(await screen.findByRole('button', { name: 'Send' }));
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send now' }),
    );
    expect((await screen.findAllByRole('alert'))[0]).toHaveTextContent('An Admin has to send it.');
  });

  it('a cancellation notice has no PDF and its own wording', async () => {
    const calls = mockApi({
      ...sendRoutes({
        'GET /purchase-orders/po1/send-preview': {
          ...preview,
          mode: 'cancel',
          email: {
            ...preview.email,
            subject: 'Purchase order PO-2026-000001 is cancelled',
            body: 'It is cancelled.',
          },
          sms: { to: [], body: 'GDAS: cancelled.' },
        },
        'POST /purchase-orders/po1/notify-cancellation': { messageIds: ['m1'] },
      }),
    });
    renderAt('/purchasing/orders/po1/send?mode=cancel');
    expect(
      await screen.findByRole('heading', { name: 'Tell Agro Supplies Ltd it is cancelled' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('The order PDF is attached.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View the PDF' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send the notice' }));
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send now' }),
    );
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/purchase-orders/po1/notify-cancellation')).toBe(true),
    );
  });
});

describe('the reorder list', () => {
  const item = (over: object = {}) => ({
    productId: 'p1',
    sku: 'DRENCH-1',
    name: 'Cattle drench',
    baseUom: 'ML',
    locationId: 'loc-cat',
    locationName: 'Cathedral store',
    qtyOnHand: '10',
    minLevel: '12',
    qtyOnOpenPos: '0',
    pack: { id: 'k1', name: 'Carton of 12', unitsPerPack: '12' },
    suggestion: { packs: '3', qtyBase: '36', avgDailySales: '2' },
    ...over,
  });

  it('an attendant sees what to order and never a vendor or a price, and makes drafts', async () => {
    const calls = mockApi({
      ...attendant,
      'GET /inventory/reorder-list': {
        items: [
          item({ hasVendor: true }),
          item({ productId: 'p2', name: 'Seed maize', hasVendor: false, suggestion: null }),
        ],
      },
      'POST /inventory/reorder-list/draft-pos': {
        orders: [
          {
            id: 'po7',
            number: 'PO-2026-000007',
            vendorId: 'v1',
            locationId: 'loc-cat',
            lineCount: 1,
          },
        ],
        skipped: [],
      },
    });
    renderAt('/purchasing/reorder');
    expect(await screen.findByText('Cattle drench')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Vendor' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: /Price/ })).not.toBeInTheDocument();
    expect(screen.getByText('No vendor yet')).toBeInTheDocument();
    // The item with a suggestion is ticked, the one without is not.
    expect(screen.getByLabelText('Order Cattle drench for Cathedral store')).toBeChecked();
    expect(screen.getByLabelText('Order Seed maize for Cathedral store')).not.toBeChecked();
    expect(screen.getByLabelText('Packs of Cattle drench')).toHaveValue('3');

    await userEvent.clear(screen.getByLabelText('Packs of Cattle drench'));
    await userEvent.type(screen.getByLabelText('Packs of Cattle drench'), '4');
    await userEvent.click(screen.getByRole('button', { name: 'Make draft orders (1)' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/inventory/reorder-list/draft-pos')?.body).toEqual({
        items: [{ productId: 'p1', locationId: 'loc-cat', qtyPacks: '4' }],
      }),
    );
    expect(await screen.findByRole('link', { name: 'PO-2026-000007' })).toHaveAttribute(
      'href',
      '/purchasing/orders/po7',
    );
  });

  it('a manager sees the vendor and price, and items skipped for want of a vendor are explained', async () => {
    mockApi({
      ...ops,
      'GET /inventory/reorder-list': {
        items: [item({ vendor: { id: 'v1', name: 'Agro Supplies Ltd' }, price: '5000.00' })],
      },
      'POST /inventory/reorder-list/draft-pos': {
        orders: [],
        skipped: [
          { productId: 'p1', locationId: 'loc-cat', reason: 'No vendor is chosen for this item.' },
        ],
      },
    });
    renderAt('/purchasing/reorder');
    expect(await screen.findByText('Agro Supplies Ltd')).toBeInTheDocument();
    expect(screen.getByText('₦5,000.00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Make draft orders (1)' }));
    expect(
      await screen.findByText(
        /Cattle drench at Cathedral store: No vendor is chosen for this item\./,
      ),
    ).toBeInTheDocument();
  });

  it('says when nothing needs reordering', async () => {
    mockApi({ ...attendant, 'GET /inventory/reorder-list': { items: [] } });
    renderAt('/purchasing/reorder');
    expect(await screen.findByText('Nothing needs reordering')).toBeInTheDocument();
  });
});

describe('who sees which purchasing links', () => {
  it('store staff reach the reorder list and receiving from Inventory; managers get the full Purchasing strip', async () => {
    mockApi({
      ...attendant,
      'GET /stock': { items: [], page: 1, pageSize: 25, total: 0 },
      'GET /categories': { items: [] },
    });
    const { unmount } = renderAt('/inventory');
    const nav = await screen.findByRole('navigation', { name: 'Inventory sections' });
    expect(within(nav).getByRole('link', { name: 'Reorder list' })).toHaveAttribute(
      'href',
      '/purchasing/reorder',
    );
    expect(within(nav).getByRole('link', { name: 'Receive goods' })).toHaveAttribute(
      'href',
      '/purchasing/receiving',
    );
    unmount();
    vi.unstubAllGlobals();

    mockApi({
      ...ops,
      'GET /purchase-orders': { items: [], page: 1, pageSize: 1, total: 0 },
      'GET /goods-receipts/open-orders': { items: [] },
      'GET /payables/aging': {
        asOf: '2026-11-23',
        totals: { total: '0.00', CURRENT: '0.00' },
        vendors: [],
      },
      'GET /vendor-invoices': { items: [], page: 1, pageSize: 1, total: 0 },
    });
    renderAt('/purchasing');
    const strip = await screen.findByRole('navigation', { name: 'Purchasing sections' });
    for (const name of [
      'Overview',
      'Orders',
      'Reorder list',
      'Receiving',
      'Returns',
      'Vendors',
      'Invoices',
      'Payments',
      'Who we owe',
    ])
      expect(within(strip).getByRole('link', { name })).toBeInTheDocument();
  });

  it('an attendant who opens a manager-only page is turned away', async () => {
    mockApi({ ...attendant });
    renderAt('/purchasing/vendors');
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Vendors' })).not.toBeInTheDocument(),
    );
  });
});

describe('the purchasing overview', () => {
  it('a manager sees what needs attention, with the money, and each tile opens the right list', async () => {
    mockApi({
      ...ops,
      'GET /purchase-orders': ({ url }: { url: URL }) => ({
        items: [],
        page: 1,
        pageSize: 1,
        total: url.searchParams.get('status') === 'PENDING_APPROVAL' ? 3 : 2,
      }),
      'GET /goods-receipts/open-orders': { items: [{}, {}, {}, {}] },
      'GET /payables/aging': {
        asOf: '2026-11-23',
        totals: { total: '175000.00', CURRENT: '100000.00' },
        vendors: [],
      },
      'GET /vendor-invoices': ({ url }: { url: URL }) => ({
        items: [],
        page: 1,
        pageSize: 1,
        total: url.searchParams.get('matchStatus') === 'PRICE_VARIANCE' ? 1 : 4,
      }),
    });
    renderAt('/purchasing');
    const waiting = await screen.findByRole('link', { name: /Orders waiting for approval/ });
    await waitFor(() => expect(waiting).toHaveTextContent('3'));
    expect(waiting).toHaveAttribute('href', '/purchasing/orders?status=PENDING_APPROVAL');
    expect(screen.getByRole('link', { name: /Approved but not sent/ })).toHaveTextContent('2');
    expect(screen.getByRole('link', { name: /Deliveries on their way/ })).toHaveTextContent('4');
    const owed = screen.getByRole('link', { name: /Owed to vendors/ });
    await waitFor(() => expect(owed).toHaveTextContent('₦175,000.00'));
    expect(owed).toHaveTextContent('₦75,000.00 of it is late');
    const mismatch = screen.getByRole('link', { name: /Invoices that do not match/ });
    await waitFor(() => expect(mismatch).toHaveTextContent('5')); // 1 price + 4 quantity
  });

  it('an attendant sees no money and asks the server for nothing a manager would', async () => {
    const calls = mockApi({
      ...attendant,
      'GET /purchase-orders': { items: [], page: 1, pageSize: 1, total: 2 },
      'GET /goods-receipts/open-orders': { items: [{}] },
    });
    renderAt('/purchasing');
    expect(await screen.findByRole('link', { name: /My order drafts/ })).toBeInTheDocument();
    expect(screen.queryByText(/Owed to vendors/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Orders waiting for approval/)).not.toBeInTheDocument();
    expect(calls.some((c) => c.path === '/payables/aging' || c.path === '/vendor-invoices')).toBe(
      false,
    );
  });
});
