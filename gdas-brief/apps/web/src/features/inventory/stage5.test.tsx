import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => vi.unstubAllGlobals());

const as = (role: Parameters<typeof meOf>[0], locationIds: string[] = []) => ({
  'GET /auth/me': meOf(role, { locationIds }),
  'GET /approvals/pending-count': { count: 0 },
});
const where = {
  items: [
    {
      productId: 'p1',
      name: 'Fungicide 1 L',
      baseUom: 'EACH',
      places: [
        {
          locationId: 'loc-oda',
          locationName: 'Oda store',
          type: 'STORE',
          qtyOnHand: '12',
          heldForCustomers: '2',
          nearestExpiry: '2027-01-15',
        },
        {
          locationId: 'loc-akr',
          locationName: 'Akure farm store',
          type: 'FARM',
          qtyOnHand: '3',
          heldForCustomers: '0',
          nearestExpiry: null,
        },
      ],
      harvests: [],
    },
  ],
};
const req = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  number: 'REQ-2026-000004',
  status: 'ISSUED',
  requestingLocationId: 'loc-akr',
  sourceLocationId: 'loc-cat',
  requestingLocationName: 'Akure farm store',
  sourceLocationName: 'Cathedral store',
  neededBy: null,
  createdAt: '2026-12-01T08:00:00Z',
  version: 3,
  notes: null,
  requestedById: 'u1',
  transfers: [],
  lines: [
    {
      id: 'l1',
      productId: 'p1',
      productName: 'Maize seed',
      baseUom: 'BAG',
      tracksBatch: false,
      qtyRequested: '40',
      qtyApproved: '40',
      qtyIssued: '40',
      qtyReturned: '15.000',
      qtyNet: '25.000',
      note: null,
    },
  ],
  ...over,
});

describe('where else is it (docs/14 D11)', () => {
  it('lists each place with what is kept for customers, and offers a request and a referral', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...as('STORE_ATTENDANT', ['loc-cat']),
      'GET /stock/where': where,
      'POST /referrals': { id: 'ref1' },
      'GET /stock': { items: [], page: 1, pageSize: 50, total: 0, counts: {} },
    });
    const { WhereElsePanel } = await import('./WhereElse');
    const { render } = await import('@testing-library/react');
    const { Providers } = await import('@/app/providers');
    const { MemoryRouter } = await import('react-router');
    render(
      <Providers>
        <MemoryRouter>
          <WhereElsePanel productId="p1" here="loc-cat" />
        </MemoryRouter>
      </Providers>,
    );
    const list = await screen.findByRole('list', { name: 'Other places with Fungicide 1 L' });
    expect(
      within(list).getByText(/12 each · nearest expiry 15 Jan 2027 · 2 kept for customers/),
    ).toBeInTheDocument();
    expect(
      within(list).getByRole('button', { name: 'Request from Oda store' }),
    ).toBeInTheDocument();
    await user.click(within(list).getAllByRole('button', { name: 'Refer the customer' })[0]!);
    await user.type(screen.getByLabelText(/How many each/), '2');
    await user.click(screen.getByRole('button', { name: 'Record the referral' }));
    const post = calls.find((c) => c.method === 'POST' && c.path === '/referrals');
    expect(post?.body).toMatchObject({
      fromLocationId: 'loc-cat',
      toLocationId: 'loc-oda',
      productId: 'p1',
      qty: '2',
      hold: true,
    });
  });
});

describe('sending unused items back (docs/14 D2)', () => {
  it('shows issued, sent back and kept, and the farm sends more back', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...as('FARM_MANAGER', ['loc-akr']),
      'GET /requisitions/r1': req(),
      'POST /requisitions/:id/returns': { id: 't9' },
    });
    renderAt('/inventory/requisitions/r1');
    expect(await screen.findByRole('columnheader', { name: 'Sent back' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Kept at the farm' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Return to store' }));
    await user.type(screen.getByLabelText('Send back of Maize seed'), '5');
    await user.click(screen.getByRole('button', { name: 'Send back to Cathedral store' }));
    const post = calls.find((c) => c.method === 'POST' && c.path === '/requisitions/r1/returns');
    expect(post?.body).toEqual({ lines: [{ lineId: 'l1', qty: '5' }] });
  });

  it('opens on the return form from the farm’s "Return to store" link', async () => {
    mockApi({ ...as('FARM_MANAGER', ['loc-akr']), 'GET /requisitions/r1': req() });
    renderAt('/inventory/requisitions/r1?return=l1');
    expect(await screen.findByLabelText('Send back of Maize seed')).toBeInTheDocument();
  });

  it('is not offered to the store that was asked', async () => {
    mockApi({ ...as('STORE_ATTENDANT', ['loc-cat']), 'GET /requisitions/r1': req() });
    renderAt('/inventory/requisitions/r1');
    await screen.findByRole('columnheader', { name: 'Sent back' });
    expect(screen.queryByRole('button', { name: 'Return to store' })).not.toBeInTheDocument();
  });
});

describe('requests waiting on my place (docs/14 D12)', () => {
  it('the transfers page opens on the requests other places made of mine', async () => {
    let asked: string | null = null;
    mockApi({
      ...as('STORE_ATTENDANT', ['loc-oda']),
      'GET /transfers': ({ url }: { url: URL }) => {
        asked = url.searchParams.get('incoming');
        return { items: [], page: 1, pageSize: 25, total: 0 };
      },
    });
    renderAt('/inventory/transfers?incoming=true');
    expect(await screen.findByLabelText('Show')).toHaveValue('incoming');
    expect(asked).toBe('true');
  });
});

describe('asking a farm for produce (D31)', () => {
  it('sends the request for the Admin to approve', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...as('STORE_ATTENDANT', ['loc-cat']),
      'GET /stock/where': {
        items: [
          {
            productId: 'okra',
            name: 'Okra (fresh)',
            baseUom: 'KG',
            places: [],
            harvests: [
              {
                harvestId: 'h1',
                number: 'HV-2026-000009',
                date: '2026-12-02',
                farmName: 'Akure farm',
                locationId: 'loc-akr',
                cropName: 'Okra',
                remaining: '40.000',
              },
            ],
          },
        ],
      },
      'POST /harvests/:id/requests': { approvalId: 'a1', status: 'PENDING' },
    });
    const { WhereElsePanel } = await import('./WhereElse');
    const { render } = await import('@testing-library/react');
    const { Providers } = await import('@/app/providers');
    const { MemoryRouter } = await import('react-router');
    render(
      <Providers>
        <MemoryRouter>
          <WhereElsePanel productId="okra" here="loc-cat" />
        </MemoryRouter>
      </Providers>,
    );
    await user.click(await screen.findByRole('button', { name: 'Ask Akure farm for it' }));
    await user.type(screen.getByLabelText('How many kg'), '15');
    await user.click(screen.getByRole('button', { name: 'Send the request' }));
    const post = calls.find((c) => c.method === 'POST' && c.path === '/harvests/h1/requests');
    expect(post?.body).toEqual({ locationId: 'loc-cat', productId: 'okra', qty: '15' });
    expect(await screen.findByRole('status')).toHaveTextContent('The Admin approves it.');
  });
});
