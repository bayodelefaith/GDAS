import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ops = {
  'GET /auth/me': meOf('OPS_MANAGER'),
  'GET /approvals/pending-count': { count: 0 },
  'GET /locations': { items: [] },
};
const payment = (over: Record<string, unknown> = {}) => ({
  status: 'PART_PAID',
  billed: '100000.00',
  paid: '40000.00',
  outstanding: '60000.00',
  notBilled: '0.00',
  bills: [
    {
      id: 'vi1',
      invoiceNo: 'AGV-881',
      invoiceDate: '2026-12-01',
      dueDate: '2026-12-31',
      amount: '100000.00',
      amountPaid: '40000.00',
      status: 'PART_PAID',
      sharedWithOtherOrders: false,
    },
  ],
  ...over,
});
const order = (over: Record<string, unknown> = {}) => ({
  id: 'po1',
  number: 'PO-2026-000190',
  displayNumber: 'PO-2026-000190',
  revision: 0,
  status: 'SENT',
  vendor: { id: 'v1', name: 'Agrovet Supplies Ltd', isActive: true },
  deliveryLocation: { id: 'loc-oda', name: 'Oda store' },
  deliverToPiggery: false,
  orderDate: '2026-11-24',
  expectedDate: '2026-12-01',
  promisedDate: null,
  notes: null,
  subtotal: '100000.00',
  total: '100000.00',
  splitFlagged: false,
  version: 1,
  createdById: 'someone-else',
  createdByName: 'Chidi Okafor',
  approvedAt: '2026-11-24T10:00:00Z',
  sentAt: '2026-11-24T11:00:00Z',
  confirmedAt: null,
  cancelReason: null,
  unpricedLines: 0,
  lines: [],
  needsAdmin: false,
  openApprovalId: null,
  approvalLimit: null,
  sendTo: { email: null, sms: null },
  trail: [],
  lpos: [],
  payment: payment(),
  ...over,
});
const routes = (o: () => object, extra: Record<string, unknown> = {}) => ({
  ...ops,
  'GET /purchase-orders/po1': o,
  'GET /purchase-orders/po1/revisions': { items: [] },
  'GET /purchase-orders/po1/messages': { items: [] },
  ...extra,
});

describe('LPO and payment on a purchase order (D41)', () => {
  it('shows how far the order is paid, with its bill and a way to record a payment', async () => {
    mockApi(routes(() => order()));
    renderAt('/purchasing/orders/po1');
    const card = await screen.findByLabelText('LPO and payment');
    expect(within(card).getAllByText('Part paid')).toHaveLength(2); // the order and its bill
    expect(within(card).getByText('₦60,000.00')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Bill AGV-881' })).toHaveAttribute(
      'href',
      '/purchasing/invoices/vi1',
    );
    expect(within(card).getByRole('link', { name: 'Record a payment' })).toHaveAttribute(
      'href',
      '/purchasing/payments/new?vendorId=v1&invoiceId=vi1',
    );
    expect(within(card).getByRole('link', { name: "Enter the vendor's bill" })).toHaveAttribute(
      'href',
      '/purchasing/invoices/new?vendorId=v1&poId=po1',
    );
    expect(within(card).getByText('No LPO uploaded yet.')).toBeInTheDocument();
  });

  it('uploads the signed LPO and keeps it on the order', async () => {
    const user = userEvent.setup({ applyAccept: false });
    let attached = false;
    const lpo = {
      id: 'f1',
      name: 'LPO 190 signed.pdf',
      uploadedAt: '2026-12-05T09:00:00Z',
      uploadedByName: 'Ops Manager',
    };
    const calls = mockApi(
      routes(() => order(attached ? { lpos: [lpo] } : {}), {
        'POST /files/presign': { key: 'k1', uploadUrl: '/upload/k1', headers: {} },
        'PUT /upload/:key': {},
        'POST /files/confirm': {
          id: 'f1',
          key: 'k1',
          originalName: lpo.name,
          mimeType: 'application/pdf',
        },
        'POST /purchase-orders/:id/lpo': () => {
          attached = true;
          return order({ lpos: [lpo] });
        },
        'GET /files/:id/url': { url: '/files/lpo.pdf' },
      }),
    );
    renderAt('/purchasing/orders/po1');
    await user.upload(
      await screen.findByLabelText('LPO file'),
      new File(['%PDF-1.4'], lpo.name, { type: 'application/pdf' }),
    );
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/purchase-orders/po1/lpo')?.body).toEqual({
        fileId: 'f1',
      }),
    );
    expect(calls.find((c) => c.path === '/files/presign')?.body).toMatchObject({ purpose: 'lpo' });
    expect(await screen.findByRole('link', { name: lpo.name })).toHaveAttribute(
      'href',
      '/files/lpo.pdf',
    );
  });

  it('the order list shows each order’s payment', async () => {
    mockApi({
      ...ops,
      'GET /purchase-orders': {
        items: [
          {
            id: 'po1',
            number: 'PO-2026-000190',
            displayNumber: 'PO-2026-000190',
            status: 'RECEIVED',
            vendor: { id: 'v1', name: 'Agrovet Supplies Ltd' },
            deliveryLocation: { id: 'loc-oda', name: 'Oda store' },
            deliverToPiggery: false,
            orderDate: '2026-11-24',
            expectedDate: '2026-12-01',
            total: '100000.00',
            lineCount: 1,
            splitFlagged: false,
            createdById: 'x',
            paymentStatus: 'UNPAID',
            lpoCount: 1,
          },
        ],
        page: 1,
        pageSize: 25,
        total: 1,
      },
      'GET /purchase-orders/summary': {},
    });
    renderAt('/purchasing/orders');
    const row = within(await screen.findByRole('row', { name: /PO-/ }));
    expect(row.getByText('Payment:')).toBeInTheDocument();
    expect(row.getByText('Unpaid')).toBeInTheDocument();
    expect(screen.getByText('· LPO')).toBeInTheDocument();
  });
});

describe('LPO on a new order and the payment filter (D41)', () => {
  it('a new order can carry the signed LPO from the start', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const calls = mockApi({
      ...ops,
      'GET /vendors': {
        items: [{ id: 'v1', name: 'Agrovet Supplies Ltd', isActive: true }],
        page: 1,
        pageSize: 100,
        total: 1,
      },
      'POST /files/presign': { key: 'k1', uploadUrl: '/upload/k1', headers: {} },
      'PUT /upload/:key': {},
      'POST /files/confirm': {
        id: 'f9',
        key: 'k1',
        originalName: 'LPO 201.pdf',
        mimeType: 'application/pdf',
      },
    });
    renderAt('/purchasing/orders/new');
    expect(await screen.findByText('Signed LPO (optional)')).toBeInTheDocument();
    await user.upload(
      screen.getByLabelText('LPO file'),
      new File(['%PDF-1.4'], 'LPO 201.pdf', { type: 'application/pdf' }),
    );
    expect(await screen.findByText('LPO 201.pdf')).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/files/presign')?.body).toMatchObject({ purpose: 'lpo' });
  });

  it('the order list filters by payment', async () => {
    const user = userEvent.setup();
    const asked: string[] = [];
    mockApi({
      ...ops,
      'GET /purchase-orders': ({ url }: { url: URL }) => (
        asked.push(url.search),
        { items: [], page: 1, pageSize: 25, total: 0 }
      ),
      'GET /purchase-orders/summary': {},
      'GET /vendors': { items: [], page: 1, pageSize: 100, total: 0 },
    });
    renderAt('/purchasing/orders');
    await user.selectOptions(await screen.findByLabelText('Payment'), 'OWED');
    await waitFor(() => expect(asked.some((q) => q.includes('payment=OWED'))).toBe(true));
  });
});
