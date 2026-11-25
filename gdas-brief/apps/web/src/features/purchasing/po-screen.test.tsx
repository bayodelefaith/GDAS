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
const attendant = { 'GET /auth/me': meOf('STORE_ATTENDANT'), 'GET /locations': { items: [] } };

const line = (over: Record<string, unknown> = {}) => ({
  id: 'l1',
  lineNo: 1,
  product: { id: 'p1', sku: 'GLY-1', name: 'Glyphosate 41% SL, 1 L', baseUom: 'BOTTLE' },
  pack: { id: 'k1', name: 'Carton of 12', unitsPerPack: '12' },
  qtyPacks: '10',
  unitPrice: '51600.00',
  lineTotal: '516000.00',
  qtyReceivedBase: '0',
  qtyReceivedPacks: '0',
  note: null,
  lastPaid: '51000.00',
  lastPaidOn: '2026-10-01',
  priceRise: false,
  ...over,
});
const order = (over: Record<string, unknown> = {}) => ({
  id: 'po1',
  number: 'PO-2026-000187',
  displayNumber: 'PO-2026-000187',
  revision: 0,
  status: 'PENDING_APPROVAL',
  vendor: { id: 'v1', name: 'Agrovet Supplies Ltd', isActive: true },
  deliveryLocation: { id: 'loc-oda', name: 'Oda store' },
  deliverToPiggery: false,
  orderDate: '2026-11-24',
  expectedDate: '2026-12-01',
  promisedDate: null,
  notes: null,
  subtotal: '516000.00',
  total: '516000.00',
  splitFlagged: false,
  version: 1,
  createdById: 'someone-else',
  createdByName: 'Chidi Okafor',
  approvedAt: null,
  sentAt: null,
  confirmedAt: null,
  cancelReason: null,
  unpricedLines: 0,
  lines: [line()],
  needsAdmin: false,
  openApprovalId: 'ap1',
  approvalLimit: { amount: '200000.00', effectiveFrom: '2026-10-01' },
  sendTo: { email: 'orders@agrovet.ng', sms: '0803 *** 2210' },
  trail: [
    { at: '2026-11-24T15:40:00Z', actor: 'Chidi Okafor', text: 'created the draft' },
    { at: '2026-11-24T15:52:00Z', actor: 'Chidi Okafor', text: 'sent it for approval' },
  ],
  ...over,
});
const routes = (o: object, who: object = ops, extra: Record<string, unknown> = {}) => ({
  ...who,
  'GET /purchase-orders/po1': o,
  'GET /purchase-orders/po1/revisions': { items: [] },
  'GET /purchase-orders/po1/messages': { items: [] },
  ...extra,
});

describe('the step indicator on a purchase order', () => {
  const current = async () => {
    const list = await screen.findByRole('list', { name: 'Purchase order progress' });
    return within(list)
      .getAllByRole('listitem')
      .findIndex((li) => li.getAttribute('aria-current') === 'step');
  };
  const at = async (status: string, who: object = ops) => {
    mockApi(routes(order({ status }), who));
    return renderAt('/purchasing/orders/po1');
  };

  it.each([
    ['DRAFT', 0],
    ['PENDING_APPROVAL', 1],
    ['APPROVED', 2],
    ['SENT', 3],
    ['CONFIRMED', 3],
    ['PARTIALLY_RECEIVED', 3],
    ['RECEIVED', 4],
  ])('puts a %s order on step index %i', async (status, index) => {
    await at(status);
    expect(await current()).toBe(index);
  });

  it('marks every step done once the order is closed', async () => {
    await at('CLOSED');
    const list = await screen.findByRole('list', { name: 'Purchase order progress' });
    for (const li of within(list).getAllByRole('listitem')) expect(li).toHaveTextContent('✓');
  });

  it('shows no progress for a cancelled order', async () => {
    await at('CANCELLED');
    await screen.findByRole('heading', { name: 'PO-2026-000187' });
    expect(screen.queryByRole('list', { name: 'Purchase order progress' })).not.toBeInTheDocument();
  });

  it('shows the same progress to a cashier who raised the order', async () => {
    await at('APPROVED', attendant);
    expect(await current()).toBe(2);
  });
});

describe('the header and the over-limit note', () => {
  it('says who raised it and when, and that it is waiting for the manager looking at it', async () => {
    mockApi(routes(order()));
    renderAt('/purchasing/orders/po1');
    expect(
      await screen.findByText(
        'Agrovet Supplies Ltd · for Oda store · raised by Chidi Okafor on 24 Nov 2026',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Awaiting your approval')).toBeInTheDocument();
  });

  it('states the limit and when it took effect when an Operations Manager is over it', async () => {
    mockApi(routes(order({ total: '2480000.00', subtotal: '2480000.00', needsAdmin: true })));
    renderAt('/purchasing/orders/po1');
    const note = await screen.findByRole('note');
    expect(note).toHaveTextContent('Over the ₦200,000.00 limit for the Operations Manager.');
    expect(note).toHaveTextContent('needs an Admin');
    expect(note).toHaveTextContent('effective from 1 Oct 2026');
    expect(screen.queryByText('Awaiting your approval')).not.toBeInTheDocument();
  });

  it('shows an Admin no limit note for the same order', async () => {
    mockApi(
      routes(order({ total: '2480000.00', needsAdmin: true }), {
        'GET /auth/me': meOf('ADMIN'),
        'GET /approvals/pending-count': { count: 0 },
        'GET /locations': { items: [] },
      }),
    );
    renderAt('/purchasing/orders/po1');
    await screen.findByRole('heading', { name: 'PO-2026-000187' });
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });
});

describe('the items table', () => {
  it('shows what was last paid, flags a price that has risen beyond tolerance with ▲ and words, and a dash where nothing was billed', async () => {
    mockApi(
      routes(
        order({
          lines: [
            line(),
            line({
              id: 'l2',
              lineNo: 2,
              product: { id: 'p2', sku: 'KNP', name: 'Knapsack sprayer, 16 L', baseUom: 'EACH' },
              unitPrice: '14200.00',
              lineTotal: '568000.00',
              lastPaid: '13900.00',
              priceRise: true,
            }),
            line({
              id: 'l3',
              lineNo: 3,
              product: { id: 'p3', sku: 'NEW', name: 'Never bought before', baseUom: 'EACH' },
              lastPaid: null,
              lastPaidOn: null,
            }),
          ],
        }),
      ),
    );
    renderAt('/purchasing/orders/po1');
    const table = within(await screen.findByRole('table'));
    expect(table.getByRole('columnheader', { name: 'Last paid' })).toBeInTheDocument();
    const rise = within(table.getByRole('row', { name: /Knapsack/ }));
    expect(rise.getByText(/₦13,900.00/)).toHaveTextContent('₦13,900.00 ▲');
    expect(rise.getByText("(today's price is higher)")).toBeInTheDocument();
    expect(
      within(table.getByRole('row', { name: /Glyphosate/ })).queryByText(/▲/),
    ).not.toBeInTheDocument();
    expect(
      within(table.getByRole('row', { name: /Never bought/ })).getByText('—'),
    ).toBeInTheDocument();
  });

  it('captions the table with its line count', async () => {
    mockApi(routes(order()));
    renderAt('/purchasing/orders/po1');
    expect(await screen.findByText('Items · 1 line')).toBeInTheDocument();
  });

  it('adds a subtotal row only when it differs from the total', async () => {
    mockApi(routes(order()));
    const { unmount } = renderAt('/purchasing/orders/po1');
    const same = within(await screen.findByRole('table'));
    expect(same.queryByText('Subtotal')).not.toBeInTheDocument();
    expect(same.getAllByText('Total')).toHaveLength(2); // the column and the footer row
    unmount();
    vi.unstubAllGlobals();
    mockApi(routes(order({ subtotal: '515000.00', total: '516000.00' })));
    renderAt('/purchasing/orders/po1');
    expect(await screen.findByText('Subtotal')).toBeInTheDocument();
    expect(screen.getByText('₦515,000.00')).toBeInTheDocument();
  });

  it('shows a cashier no last-paid column, no prices, no decision card and no audit trail', async () => {
    mockApi(
      routes(
        order({
          status: 'DRAFT',
          createdById: 'u1',
          total: undefined,
          subtotal: undefined,
          openApprovalId: undefined,
          approvalLimit: undefined,
          sendTo: undefined,
          trail: undefined,
          lines: [{ ...line(), unitPrice: undefined, lineTotal: undefined, lastPaid: undefined }],
        }),
        attendant,
      ),
    );
    renderAt('/purchasing/orders/po1');
    await screen.findByRole('table');
    expect(screen.queryByRole('columnheader', { name: 'Last paid' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Your decision')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Audit trail')).not.toBeInTheDocument();
    expect(screen.queryByText(/visible to purchasing, finance/)).not.toBeInTheDocument();
  });
});

describe('the decision card', () => {
  it('offers Approve, and Reject that needs a note, for an order waiting on a decision', async () => {
    const user = userEvent.setup();
    const calls = mockApi(routes(order(), ops, { 'POST /approvals/ap1/reject': {} }));
    renderAt('/purchasing/orders/po1');
    const card = within(await screen.findByLabelText('Your decision'));
    expect(card.getByRole('button', { name: 'Approve' })).toBeEnabled();
    const reject = card.getByRole('button', { name: 'Reject · write a note' });
    expect(reject).toBeDisabled();
    await user.type(card.getByLabelText('Note (required if you reject)'), 'Wrong vendor');
    await user.click(card.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/approvals/ap1/reject')).toBe(true));
    expect(calls.find((c) => c.path === '/approvals/ap1/reject')?.body).toEqual({
      note: 'Wrong vendor',
    });
  });

  it('cannot reject an order that has not been sent for approval, and says why', async () => {
    mockApi(routes(order({ status: 'DRAFT', openApprovalId: null })));
    renderAt('/purchasing/orders/po1');
    const card = within(await screen.findByLabelText('Your decision'));
    expect(card.getByRole('button', { name: 'Reject · not sent for approval' })).toBeDisabled();
    expect(card.getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('has no Approve for an Operations Manager over the limit, but offers to send it to the Admin', async () => {
    mockApi(routes(order({ status: 'DRAFT', needsAdmin: true, openApprovalId: null })));
    renderAt('/purchasing/orders/po1');
    await screen.findByRole('button', { name: 'Send for Admin approval' });
    expect(screen.queryByLabelText('Your decision')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('shows where it will be sent, a Send that waits for approval, and that nothing goes automatically', async () => {
    mockApi(routes(order()));
    renderAt('/purchasing/orders/po1');
    const card = within(await screen.findByLabelText('Your decision'));
    expect(card.getByText('Then send to vendor')).toBeInTheDocument();
    expect(card.getByText(/Email · orders@agrovet.ng/)).toBeInTheDocument();
    expect(card.getByText(/SMS notice · 0803 \*\*\* 2210/)).toBeInTheDocument();
    expect(card.getByRole('button', { name: 'Send to the vendor · approve first' })).toBeDisabled();
    expect(card.getByText(/Nothing is sent automatically/)).toBeInTheDocument();
  });

  it('says so when the vendor has nobody to send to', async () => {
    mockApi(routes(order({ sendTo: { email: null, sms: null } })));
    renderAt('/purchasing/orders/po1');
    expect(
      await screen.findByText('The vendor has no email address or phone number yet.'),
    ).toBeInTheDocument();
  });

  it('becomes a Sending card once approved, with Send ready', async () => {
    mockApi(routes(order({ status: 'APPROVED', openApprovalId: null })));
    renderAt('/purchasing/orders/po1');
    const card = within(await screen.findByLabelText('Sending'));
    expect(card.getByRole('button', { name: 'Send to the vendor' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /^Reject/ })).not.toBeInTheDocument();
  });
});

describe('the audit trail', () => {
  it('lists who did what and when, in words', async () => {
    mockApi(routes(order()));
    renderAt('/purchasing/orders/po1');
    const trail = within(await screen.findByLabelText('Audit trail'));
    const items = trail.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('24 Nov 2026, 16:40 · Chidi Okafor created the draft');
    expect(items[1]).toHaveTextContent('Chidi Okafor sent it for approval');
  });

  it('says so when nothing has been recorded', async () => {
    mockApi(routes(order({ trail: [] })));
    renderAt('/purchasing/orders/po1');
    expect(await screen.findByText('Nothing has been recorded yet.')).toBeInTheDocument();
  });
});
