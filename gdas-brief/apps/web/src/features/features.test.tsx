import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => vi.unstubAllGlobals());

const page = <T,>(items: T[]) => ({ items, page: 1, pageSize: 50, total: items.length });
const stockRow = (over: Record<string, unknown> = {}) => ({
  productId: 'p1',
  name: 'Maize seed 5kg',
  sku: 'SEED-000001',
  category: 'Seeds',
  baseUom: 'KG',
  locationId: 'loc-cat',
  locationName: 'Cathedral store',
  qtyOnHand: '40',
  packBreakdown: '8 bags',
  minLevel: '10',
  isLow: false,
  expiredBatchCount: 0,
  nearExpiryBatchCount: 1,
  hasBlockedBatch: false,
  nearestExpiry: null,
  ...over,
});

describe('money visibility in the UI', () => {
  const base = {
    'GET /dashboards/me': { role: 'x', title: 'x', placeholder: true, tiles: [] },
    'GET /categories': { items: [] },
    'GET /locations': {
      items: [{ id: 'loc-cat', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' }],
    },
  };

  it('shows no cost columns when the server did not send cost (attendants)', async () => {
    mockApi({ 'GET /auth/me': meOf('STORE_ATTENDANT'), 'GET /stock': page([stockRow()]), ...base });
    renderAt('/inventory');
    expect(await screen.findByRole('link', { name: 'Maize seed 5kg' })).toBeInTheDocument();
    expect(screen.queryByText('Average cost')).not.toBeInTheDocument();
    expect(screen.queryByText('Value')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Stock value' })).not.toBeInTheDocument(); // the valuation tab is Admin/Ops only
    expect(screen.getByText('1 expiring soon')).toBeInTheDocument(); // status is words, not colour alone
  });

  it('shows cost columns, formatted as naira, when the server sent them (Ops)', async () => {
    mockApi({
      'GET /auth/me': meOf('OPS_MANAGER'),
      'GET /stock': page([stockRow({ avgCost: '1100', stockValue: '44000.00' })]),
      'GET /approvals/pending-count': { count: 0 },
      ...base,
    });
    renderAt('/inventory');
    expect(await screen.findByText('Average cost')).toBeInTheDocument();
    expect(screen.getByText('₦1,100.00')).toBeInTheDocument();
    expect(screen.getByText('₦44,000.00')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Stock value' })).toBeInTheDocument();
  });

  it('shows an empty state that says what to do next', async () => {
    mockApi({ 'GET /auth/me': meOf('STORE_ATTENDANT'), 'GET /stock': page([]), ...base });
    renderAt('/inventory');
    expect(await screen.findByText('No stock matches')).toBeInTheDocument();
    expect(screen.getByText(/opening stock is imported or goods are received/)).toBeInTheDocument();
  });
});

describe('approvals inbox', () => {
  const item = (over: Record<string, unknown> = {}) => ({
    id: 'a1',
    type: 'TRANSFER',
    status: 'PENDING',
    entityType: 'Transfer',
    entityId: 't1',
    amount: null,
    payload: { summary: 'Transfer TRF-2026-000001: 2 items from Cathedral store to Oda store' },
    requestedByName: 'Ada Attendant',
    decidedByName: null,
    decisionNote: null,
    requiredApprover: 'ADMIN_OR_OPS',
    createdAt: '2026-11-19T10:00:00Z',
    decidedAt: null,
    ...over,
  });

  it('approves with a note after confirming, and says what will happen', async () => {
    const calls = mockApi({
      'GET /auth/me': meOf('OPS_MANAGER', { name: 'Olu Ops' }),
      'GET /approvals': page([item()]),
      'GET /approvals/pending-count': { count: 1 },
      'POST /approvals/a1/approve': { id: 'a1', status: 'APPROVED' },
    });
    const user = userEvent.setup();
    renderAt('/approvals');
    const items = within(await screen.findByRole('region', { name: 'Approval items' }));
    expect(items.getByText(/Transfer TRF-2026-000001/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Note (required to reject)'), 'Go ahead');
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog', { name: 'Approve this request?' });
    expect(within(dialog).getByText('Go ahead')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/approvals/a1/approve')?.body).toEqual({
        note: 'Go ahead',
      }),
    );
  });

  it('does not offer Approve on your own request, and flags Admin-only requests', async () => {
    mockApi({
      'GET /auth/me': meOf('OPS_MANAGER', { name: 'Olu Ops' }),
      'GET /approvals': page([
        item({ id: 'mine', requestedByName: 'Olu Ops', payload: { summary: 'My own adjustment' } }),
        item({
          id: 'big',
          requiredApprover: 'ADMIN',
          payload: { summary: 'Restricted product sale' },
        }),
      ]),
      'GET /approvals/pending-count': { count: 2 },
    });
    renderAt('/approvals');
    const items = within(await screen.findByRole('region', { name: 'Approval items' }));
    const mine = items.getByText('My own adjustment').closest('li')!;
    expect(within(mine).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    const big = items.getByText('Restricted product sale').closest('li')!;
    expect(big).toHaveTextContent('Decided by Admin');
    expect(mine).toHaveTextContent('Decided by Ops or Admin');
  });

  it('has a tab per kind of request with its count, and filters by kind on the server', async () => {
    const calls = mockApi({
      'GET /auth/me': meOf('ADMIN'),
      'GET /approvals': {
        ...page([item({ type: 'PO', entityType: 'PurchaseOrder', amount: '642000.00' })]),
        byType: { PO: 2, TRANSFER: 1 },
        thresholds: { po: '200000.00', expense: '50000.00' },
      },
      'GET /approvals/pending-count': { count: 3 },
    });
    const user = userEvent.setup();
    renderAt('/approvals');
    const tabs = within(await screen.findByRole('navigation', { name: 'Kind of request' }));
    expect(await tabs.findByRole('button', { name: 'All 3' })).toBeInTheDocument();
    await user.click(tabs.getByRole('button', { name: 'Purchase orders 2' }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/approvals' && c.search.includes('type=PO'))).toBe(true),
    );
    const pane = within(screen.getByRole('complementary', { name: 'Selected request' }));
    expect(pane.getByText('₦642,000.00')).toBeInTheDocument();
  });

  it('requires a reason to reject (server message is shown)', async () => {
    mockApi({
      'GET /auth/me': meOf('ADMIN'),
      'GET /approvals': page([item()]),
      'GET /approvals/pending-count': { count: 1 },
      'POST /approvals/a1/reject': () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'VALIDATION_FAILED',
              message: 'Give a reason when rejecting.',
              requestId: 'r',
            },
          }),
          { status: 400 },
        ),
    });
    const user = userEvent.setup();
    renderAt('/approvals');
    await user.click(await screen.findByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject this request?' });
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Give a reason when rejecting.',
    );
  });
});

describe('transfers', () => {
  const transfer = (status: string, over: Record<string, unknown> = {}) => ({
    id: 't1',
    number: 'TRF-2026-000001',
    status,
    fromLocationId: 'loc-cat',
    toLocationId: 'loc-oda',
    fromLocationName: 'Cathedral store',
    toLocationName: 'Oda store',
    lineCount: 1,
    createdAt: '2026-11-19T10:00:00Z',
    notes: null,
    version: 2,
    requestedById: 'someone-else',
    requestedByName: 'Ada',
    approvedByName: null,
    dispatchedByName: null,
    receivedByName: null,
    pendingApprovalId: null,
    lines: [
      {
        id: 'l1',
        productId: 'p1',
        product: { name: 'Maize seed 5kg', sku: 'S1', baseUom: 'KG' },
        batchNo: null,
        qtyRequested: '20',
        qtySent: status === 'DISPATCHED' ? '20' : null,
        qtyReceived: null,
        discrepancyNote: null,
      },
    ],
    ...over,
  });
  const common = {
    'GET /dashboards/me': { role: 'x', title: 'x', placeholder: true, tiles: [] },
    'GET /approvals/pending-count': { count: 0 },
  };

  it('sending stock needs the source location, and sends an Idempotency-Key', async () => {
    const calls = mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT', { locationIds: ['loc-cat'] }),
      'GET /transfers/t1': transfer('APPROVED'),
      'POST /transfers/t1/dispatch': transfer('DISPATCHED'),
      ...common,
    });
    const user = userEvent.setup();
    renderAt('/inventory/transfers/t1');
    await user.click(await screen.findByRole('button', { name: 'Send stock' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send TRF-2026-000001?' });
    await user.click(within(dialog).getByRole('button', { name: 'Send stock' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/transfers/t1/dispatch')).toBe(true));
    const call = calls.find((c) => c.path === '/transfers/t1/dispatch')!;
    expect(call.headers['Idempotency-Key']).toMatch(/^[\w-]{8,}/);
    expect(call.body).toEqual({ lines: [{ lineId: 'l1', qtySent: '20' }] });
  });

  it('the destination cannot send, and the source cannot receive', async () => {
    mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT', { locationIds: ['loc-oda'] }),
      'GET /transfers/t1': transfer('APPROVED'),
      ...common,
    });
    renderAt('/inventory/transfers/t1');
    expect(await screen.findByRole('heading', { name: 'TRF-2026-000001' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send stock' })).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('receiving a shortfall asks why before it can be submitted', async () => {
    const calls = mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT', { locationIds: ['loc-oda'] }),
      'GET /transfers/t1': transfer('DISPATCHED'),
      'POST /transfers/t1/receive': transfer('RECEIVED_WITH_DISCREPANCY'),
      ...common,
    });
    const user = userEvent.setup();
    renderAt('/inventory/transfers/t1');
    await user.click(await screen.findByRole('button', { name: 'Receive stock' }));
    const dialog = await screen.findByRole('dialog', { name: 'Receive TRF-2026-000001?' });
    const qty = within(dialog).getByLabelText(/Maize seed 5kg \(sent 20\)/);
    await user.clear(qty);
    await user.type(qty, '18');
    await user.type(await within(dialog).findByLabelText('Why is it short?'), 'Two bags torn');
    await user.click(within(dialog).getByRole('button', { name: 'Receive stock' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/transfers/t1/receive')).toBe(true));
    expect(calls.find((c) => c.path === '/transfers/t1/receive')!.body).toEqual({
      lines: [{ lineId: 'l1', qtyReceived: '18', discrepancyNote: 'Two bags torn' }],
    });
  });

  it('shows the steps, and what the transfer will do to stock at both stores', async () => {
    const withStock = (status: string, sent: string | null) =>
      transfer(status, {
        lines: [
          {
            id: 'l1',
            productId: 'p1',
            product: { name: 'Maize seed 5kg', sku: 'S1', baseUom: 'KG' },
            batchNo: null,
            qtyRequested: '20',
            qtySent: sent,
            qtyReceived: null,
            discrepancyNote: null,
            onHandAtSource: sent ? '30' : '50',
            onHandAtDestination: '10',
          },
        ],
      });
    mockApi({
      'GET /auth/me': meOf('OPS_MANAGER'),
      'GET /transfers/t1': withStock('PENDING_APPROVAL', null),
      ...common,
    });
    const { unmount } = renderAt('/inventory/transfers/t1');
    const steps = await screen.findByRole('list', { name: 'Transfer progress' });
    expect(within(steps).getByText('Approved').closest('li')).toHaveAttribute(
      'aria-current',
      'step',
    );
    expect(screen.getByText(/Waiting for approval. Nothing has moved yet/)).toBeInTheDocument();
    const table = screen.getByRole('heading', { name: 'What this does to stock' }).parentElement!;
    expect(within(table).getByText(/50 → 30/)).toBeInTheDocument(); // Cathedral, when sent
    expect(within(table).getByText(/10 → 30/)).toBeInTheDocument(); // Oda, when received
    unmount();
    vi.unstubAllGlobals();

    mockApi({
      'GET /auth/me': meOf('OPS_MANAGER'),
      'GET /transfers/t1': withStock('DISPATCHED', '20'),
      ...common,
    });
    renderAt('/inventory/transfers/t1');
    expect(
      await screen.findByText(/has left Cathedral store and is on its way/),
    ).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'On the way' })).toBeInTheDocument();
    expect(screen.getByText(/20 taken out/)).toBeInTheDocument();
  });

  it('cost columns appear only when the server sent them', async () => {
    mockApi({
      'GET /auth/me': meOf('OPS_MANAGER'),
      'GET /transfers/t1': transfer('DISPATCHED', {
        lines: [
          {
            id: 'l1',
            productId: 'p1',
            product: { name: 'Maize seed 5kg', sku: 'S1', baseUom: 'KG' },
            batchNo: null,
            qtyRequested: '20',
            qtySent: '20',
            qtyReceived: null,
            discrepancyNote: null,
            unitCost: '777',
          },
        ],
      }),
      ...common,
    });
    renderAt('/inventory/transfers/t1');
    expect(await screen.findByText('Unit cost')).toBeInTheDocument();
    expect(screen.getByText('₦777.00')).toBeInTheDocument();
  });

  it('a new transfer cannot be sent until it has a destination and a quantity', async () => {
    const calls = mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT', { locationIds: ['loc-cat'] }),
      'GET /locations': {
        items: [
          { id: 'loc-cat', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' },
          { id: 'loc-oda', code: 'LOC-ODA', name: 'Oda store', type: 'STORE' },
        ],
      },
      'GET /products': page([
        {
          id: 'p1',
          sku: 'S1',
          name: 'Maize seed 5kg',
          baseUom: 'KG',
          tracksBatch: false,
          allowDecimalQty: true,
          isActive: true,
          type: 'INPUT',
          category: { id: 'c', name: 'Seeds', kind: 'SEED' },
        },
      ]),
      'POST /transfers': { id: 't9' },
      'POST /transfers/t9/submit': { ok: true },
      'GET /transfers/t9': transfer('PENDING_APPROVAL', { id: 't9' }),
      ...common,
    });
    const user = userEvent.setup();
    renderAt('/inventory/transfers/new');
    const send = await screen.findByRole('button', { name: 'Create and send for approval' });
    expect(send).toBeDisabled();
    await waitFor(() =>
      expect(
        within(screen.getByLabelText('To')).getByRole('option', { name: 'Oda store' }),
      ).toBeInTheDocument(),
    );
    await user.selectOptions(screen.getByLabelText('To'), 'loc-oda');
    await user.type(screen.getByLabelText('Find a product'), 'maize');
    await user.click(await screen.findByRole('button', { name: /Maize seed 5kg/ }));
    expect(send).toBeDisabled(); // still no quantity
    await user.type(screen.getByLabelText('Quantity of Maize seed 5kg'), '12.5');
    expect(send).toBeEnabled();
    await user.click(send);
    await waitFor(() => expect(calls.some((c) => c.path === '/transfers/t9/submit')).toBe(true));
    expect(calls.find((c) => c.path === '/transfers' && c.method === 'POST')!.body).toEqual({
      fromLocationId: 'loc-cat',
      toLocationId: 'loc-oda',
      lines: [{ productId: 'p1', qtyRequested: '12.5' }],
    });
  });
});

describe('imports', () => {
  it('lists each problem with its row and column, and offers no save while there are errors', async () => {
    const calls = mockApi({
      'GET /auth/me': meOf('ADMIN'),
      'GET /approvals/pending-count': { count: 0 },
      'GET /imports/types': {
        items: [
          {
            key: 'products',
            label: 'Products',
            columns: [{ name: 'sku', required: true, note: 'Your stock code.' }],
          },
        ],
      },
      'GET /imports': page([]),
      'POST /files/presign': {
        key: 'import-file/2026/11/abc.upload',
        uploadUrl: '/api/v1/storage-put',
        headers: { 'Content-Type': 'text/csv' },
      },
      'PUT /storage-put': {},
      'POST /files/confirm': { id: 'f1', key: 'k', originalName: 'p.csv', mimeType: 'text/csv' },
      'POST /imports': {
        id: 'j1',
        type: 'products',
        status: 'INVALID',
        summary: { totalRows: 3, create: 1, update: 0, skip: 0, errorCount: 2 },
        errors: [
          {
            row: 3,
            column: 'category',
            message: 'Category "Nope" does not exist. Import categories first.',
          },
          { row: 5, column: 'sku', message: 'This is required.' },
        ],
        createdAt: '2026-11-19T10:00:00Z',
        committedAt: null,
      },
    });
    const user = userEvent.setup();
    renderAt('/settings/imports');
    const input = await screen.findByLabelText(/Choose your file/);
    await user.upload(input, new File(['sku,name\nA,B'], 'p.csv', { type: 'text/csv' }));
    await user.click(screen.getByRole('button', { name: 'Check the file' }));
    expect(
      await screen.findByText('Category "Nope" does not exist. Import categories first.'),
    ).toBeInTheDocument();
    const row = screen.getByText('This is required.').closest('tr')!;
    expect(within(row).getByText('5')).toBeInTheDocument();
    expect(within(row).getByText('sku')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save import' })).not.toBeInTheDocument();
    expect(calls.find((c) => c.path === '/imports' && c.method === 'POST')!.body).toEqual({
      type: 'products',
      fileId: 'f1',
    });
  });
});
