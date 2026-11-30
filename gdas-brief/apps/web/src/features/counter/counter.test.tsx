import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Role } from '@gdas/shared';
import { navFor } from '@/app/navigation';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const locations = {
  'GET /locations': {
    items: [
      { id: 'l1', code: 'LOC-ODA', name: 'Oda store', type: 'STORE' },
      { id: 'l2', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' },
    ],
  },
};
const cashier = (over: Record<string, unknown> = {}) => ({
  'GET /auth/me': meOf('STORE_ATTENDANT', { name: 'Bola Ade', locationIds: ['l1'], ...over }),
  ...locations,
});

const shift = {
  id: 's1',
  status: 'OPEN',
  openedAt: '2026-11-25T07:02:00Z', // 08:02 in Lagos
  openedOn: '2026-11-25',
  expectedCashNow: '112000.00',
  fromEarlierDay: false,
};
const counter = (over: Record<string, unknown> = {}) => ({
  today: '2026-11-25',
  location: { id: 'l1', name: 'Oda store' },
  shift,
  mySales: { sales: 38, takings: '329450.00' },
  ...over,
});
const openOrders = (dates: (string | null)[]) => ({
  items: dates.map((d) => ({ expectedDate: d, promisedDate: null })),
});

const routes = (over: Record<string, unknown> = {}) => ({
  ...cashier(),
  'GET /dashboards/counter': counter(),
  'GET /shifts/current': { items: [{ ...shift, locationId: 'l1', totals: { cashSales: '0' } }] },
  'GET /goods-receipts/open-orders': openOrders(['2026-11-25', '2026-11-24', '2026-12-01']),
  ...over,
});

describe('the cashier home on the counter tablet', () => {
  it('asks "What do you need to do?" and offers each action as a big tile with where it goes', async () => {
    mockApi(routes());
    renderAt('/counter');
    expect(
      await screen.findByRole('heading', { level: 2, name: 'What do you need to do?' }),
    ).toBeInTheDocument();
    await screen.findByRole('link', { name: /Close the day/ }); // it appears once the till is known
    const link = (name: RegExp) => screen.getByRole('link', { name });
    expect(link(/New sale/)).toHaveAttribute('href', '/sales');
    expect(link(/Advise a farmer/)).toHaveAttribute('href', '/advisory/consultations/new');
    expect(link(/Take credit payment/)).toHaveAttribute('href', '/customers');
    expect(link(/Receive stock/)).toHaveAttribute('href', '/purchasing/receiving');
    expect(link(/Transfer stock/)).toHaveAttribute('href', '/inventory/transfers/new');
    expect(link(/Close the day/)).toHaveAttribute('href', '/sales?close=1');
    expect(screen.getByText('Scan or search · cash, transfer, POS or credit')).toBeInTheDocument();
    expect(screen.getByText('Crop, poultry or livestock problem')).toBeInTheDocument();
  });

  it('says how many deliveries are expected today (late ones count, ones still to come do not)', async () => {
    mockApi(routes());
    renderAt('/counter');
    expect(await screen.findByText('2 deliveries expected today')).toBeInTheDocument();
  });

  it('says so when nothing is expected', async () => {
    mockApi(routes({ 'GET /goods-receipts/open-orders': openOrders(['2026-12-01', null]) }));
    renderAt('/counter');
    expect(await screen.findByText('Nothing expected today')).toBeInTheDocument();
  });

  it('names the other store in "Transfer stock"', async () => {
    mockApi(routes());
    renderAt('/counter');
    expect(await screen.findByText('Send to or request from Cathedral store')).toBeInTheDocument();
  });

  it("shows the person's own till today: sales, takings and the cash that should be in the drawer", async () => {
    mockApi(routes());
    renderAt('/counter');
    const till = within(await screen.findByLabelText('My till today'));
    expect(till.getByText('My sales today')).toBeInTheDocument();
    expect(till.getByText('38')).toBeInTheDocument();
    expect(till.getByText('₦329,450.00')).toBeInTheDocument();
    expect(till.getByText('₦112,000.00')).toBeInTheDocument();
    // Selling prices only: nothing about cost, margin or stock value is on the screen.
    expect(screen.getByText(/aren't sent to the cashier role/)).toBeInTheDocument();
  });

  it('turns "Close the day" red, with the day named, when a till was left open from yesterday', async () => {
    mockApi(
      routes({
        'GET /dashboards/counter': counter({
          shift: { ...shift, openedOn: '2026-11-24', fromEarlierDay: true },
        }),
      }),
    );
    renderAt('/counter');
    const tile = await screen.findByRole('link', { name: /Close the day/ });
    expect(tile.className).toContain('bg-danger');
    expect(within(tile).getByText(/Yesterday \(24 Nov\) is still open/)).toBeInTheDocument();
  });

  it('keeps "Close the day" plain when the till is from today', async () => {
    mockApi(routes());
    renderAt('/counter');
    const tile = await screen.findByRole('link', { name: /Close the day/ });
    expect(tile.className).not.toContain('bg-danger');
    expect(within(tile).getByText('Count the drawer and close your shift')).toBeInTheDocument();
  });

  it('has no "Close the day" tile when no till is open, and says so', async () => {
    mockApi(routes({ 'GET /dashboards/counter': counter({ shift: null }) }));
    renderAt('/counter');
    await screen.findByLabelText('My till today');
    expect(screen.queryByRole('link', { name: /Close the day/ })).not.toBeInTheDocument();
    expect(screen.getByText('No till open', { selector: 'p' })).toBeInTheDocument();
  });

  it('only offers "Advise a farmer" to someone who advises', async () => {
    mockApi(routes({ ...cashier({ isAdvisor: false }) }));
    renderAt('/counter');
    await screen.findByRole('link', { name: /New sale/ });
    expect(screen.queryByRole('link', { name: /Advise a farmer/ })).not.toBeInTheDocument();
  });

  it('has the counter header: the store, the till as a yellow chip, the date and who is signed in; and no sidebar', async () => {
    mockApi(routes());
    renderAt('/counter');
    expect(await screen.findByText('GDAS · Oda store')).toBeInTheDocument();
    expect(await screen.findByText('Till open since 08:02')).toBeInTheDocument();
    expect(screen.getByText('Bola Ade · Cashier')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back office' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument();
  });

  it('says "No till open" in the header when there is none', async () => {
    mockApi(
      routes({
        'GET /dashboards/counter': counter({ shift: null }),
        'GET /shifts/current': { items: [] },
      }),
    );
    renderAt('/counter');
    expect(await screen.findByText('No till open', { selector: 'span' })).toBeInTheDocument();
  });

  it('lets a person with several stores pick one, and asks for just that store', async () => {
    const user = userEvent.setup();
    const seen: (string | null)[] = [];
    mockApi(
      routes({
        'GET /auth/me': meOf('OPS_MANAGER', { locationIds: [] }),
        'GET /approvals/pending-count': { count: 0 },
        'GET /dashboards/counter': ({ url }: { url: URL }) => {
          seen.push(url.searchParams.get('locationId'));
          return counter();
        },
      }),
    );
    renderAt('/counter');
    const select = await screen.findByRole('combobox', { name: 'Store' });
    await waitFor(() => expect(seen).toContain('l1')); // the first store until they choose
    await user.selectOptions(select, 'Cathedral store');
    await waitFor(() => expect(seen).toContain('l2'));
  });

  it("is not for roles that cannot sell, and the Counter link is the cashier's only", async () => {
    expect(navFor(Role.STORE_ATTENDANT).map((n) => n.label)).toContain('Counter');
    expect(navFor(Role.ADMIN).map((n) => n.label)).not.toContain('Counter');
    expect(navFor(Role.FARM_MANAGER).map((n) => n.label)).not.toContain('Counter');
    mockApi({ 'GET /auth/me': meOf('FARM_MANAGER'), ...locations });
    renderAt('/counter');
    expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
  });
});

describe('the till opens on closing the shift when sent from "Close the day"', () => {
  it('shows the close-shift screen for /sales?close=1', async () => {
    mockApi({
      ...cashier(),
      'GET /shifts/current': {
        items: [
          {
            id: 's1',
            locationId: 'l1',
            status: 'OPEN',
            openingFloat: '5000.00',
            openedAt: '2026-11-25T07:02:00Z',
            expectedCashNow: '112000.00',
            totals: { cashSales: '107000.00' },
          },
        ],
      },
    });
    renderAt('/sales?close=1');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Close shift' }),
    ).toBeInTheDocument();
  });
});
