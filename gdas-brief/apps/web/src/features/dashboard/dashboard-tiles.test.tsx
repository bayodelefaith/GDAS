import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const base = { 'GET /approvals/pending-count': { count: 0 } };
const opsRoutes = { ...base, 'GET /auth/me': meOf('OPS_MANAGER') };

const days = Array.from({ length: 14 }, (_, i) => `2026-11-${String(12 + i).padStart(2, '0')}`);
const trend = {
  days,
  series: [
    {
      locationId: 'l1',
      name: 'Cathedral store',
      values: days.map((_, i) => `${1000000 + i * 10000}.00`),
    },
    { locationId: 'l2', name: 'Oda store', values: days.map((_, i) => `${500000 + i * 5000}.00`) },
  ],
};

/** An Operations Manager's dashboard: everything the design shows, as the server would send it. */
const manager = (extra: Record<string, unknown> = {}) => ({
  role: 'OPS_MANAGER',
  title: 'Operations dashboard',
  placeholder: false,
  tiles: [],
  attention: [
    {
      key: 'poToApprove',
      label: 'Purchase orders waiting for you',
      count: 2,
      link: '/purchasing',
      severity: 'critical',
    },
  ],
  range: { from: '2026-11-25', to: '2026-11-25' },
  preference: { hidden: [], order: [] },
  sections: {
    sales: {
      sales: 214,
      revenue: '1842350.00',
      discounts: '21000.00',
      returns: '36650.00',
      netRevenue: '1842350.00',
      byMethod: { CASH: '900000.00' },
      previousNetRevenue: '1645000.00',
      changePct: 12,
      grossProfit: '338984.00',
      marginPct: '18.4',
      avgBasket: '8609.11',
      marginMtd: { pct: '18.4', targetPct: '20', from: '2026-11-01', to: '2026-11-25' },
      stockValue: {
        total: '38960120.00',
        byLocation: [
          { locationId: 'l1', locationName: 'Cathedral store', value: '21000000.00' },
          { locationId: 'l2', locationName: 'Oda store', value: '17960120.00' },
        ],
      },
    },
    salesTrend: trend,
    ...extra,
  },
});

describe('dashboard tiles from the design', () => {
  it('shows the month-to-date margin against its target as a bullet chart, with the figures as text', async () => {
    mockApi({ ...opsRoutes, 'GET /dashboards/me': manager() });
    renderAt('/');
    expect(await screen.findByText('Margin this month')).toBeInTheDocument();
    expect(screen.getByText('target 20%')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Margin this month: 18.4%, target 20%' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Gross profit')).toBeInTheDocument();
  });

  it('shows the stock value at cost with a line per location', async () => {
    mockApi({ ...opsRoutes, 'GET /dashboards/me': manager() });
    renderAt('/');
    expect(await screen.findByText('₦38,960,120.00')).toBeInTheDocument();
    expect(screen.getByText('At weighted average cost')).toBeInTheDocument();
    expect(screen.getByText('₦17,960,120.00')).toBeInTheDocument();
  });

  it('shows the average sale in the sales tile', async () => {
    mockApi({ ...opsRoutes, 'GET /dashboards/me': manager() });
    renderAt('/');
    expect(await screen.findByText('Average sale')).toBeInTheDocument();
    expect(screen.getByText('₦8,609.11')).toBeInTheDocument();
  });

  it('draws the 14-day trend with a description, and the exact figures are one press away', async () => {
    const user = userEvent.setup();
    mockApi({ ...opsRoutes, 'GET /dashboards/me': manager() });
    renderAt('/');
    expect(await screen.findByRole('heading', { name: 'Sales' })).toBeInTheDocument();
    expect(
      screen.getByRole('img', {
        name: 'Bar chart of money in each day for the last 14 days, for Cathedral store and Oda store.',
      }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'View as table' }));
    const table = within(screen.getByRole('table'));
    expect(table.getByRole('columnheader', { name: 'Cathedral store' })).toBeInTheDocument();
    expect(table.getByRole('columnheader', { name: 'Oda store' })).toBeInTheDocument();
    expect(table.getByText('₦1,130,000.00')).toBeInTheDocument(); // Cathedral, the last day
    await user.click(screen.getByRole('button', { name: 'View as chart' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('names the stock alerts, worst first, with a symbol, a word and the quantity', async () => {
    mockApi({
      ...opsRoutes,
      'GET /dashboards/me': manager({
        stockAlerts: {
          total: 7,
          items: [
            {
              productId: 'p1',
              name: 'Glyphosate 41% SL, 1 L',
              locationName: 'Oda store',
              qtyOnHand: '4',
              baseUom: 'BOTTLE',
              level: 'OUT_SOON',
            },
            {
              productId: 'p2',
              name: 'Oxytetracycline 100 ml',
              locationName: 'Oda store',
              qtyOnHand: '9',
              baseUom: 'BOTTLE',
              level: 'LOW',
            },
          ],
        },
      }),
    });
    renderAt('/');
    const heading = await screen.findByRole('heading', { name: 'Stock health' });
    const card = within(heading.closest('section') as HTMLElement);
    expect(card.getByText('Glyphosate 41% SL, 1 L')).toBeInTheDocument();
    expect(card.getByText(/Out soon · 4/)).toBeInTheDocument();
    expect(card.getByText(/Low · 9/)).toBeInTheDocument();
    expect(card.getByRole('link', { name: 'See all 7' })).toHaveAttribute(
      'href',
      '/inventory?status=ATTENTION',
    );
  });

  it('shows how much of the harvest has been shared out as a progress bar', async () => {
    mockApi({
      ...opsRoutes,
      'GET /dashboards/me': manager({
        farm: {
          activeCycles: 4,
          tasksDueToday: 3,
          tasksOverdue: 1,
          treatmentsPlannedThisWeek: 2,
          equipmentDueForService: 1,
          harvestedKg: '4200.000',
          toShareOutKg: '1600.000',
          requisitionsOpen: 2,
          sharedOutPct: 62,
        },
      }),
    });
    renderAt('/');
    const bar = await screen.findByRole('progressbar', {
      name: 'of what was harvested has been shared out',
    });
    expect(bar).toHaveAttribute('aria-valuenow', '62');
    expect(screen.getByText('62% · of what was harvested has been shared out')).toBeInTheDocument();
  });

  it('lets a manager switch to one location, and asks the server for just that one', async () => {
    const user = userEvent.setup();
    const seen: (string | null)[] = [];
    mockApi({
      ...opsRoutes,
      // A manager is not tied to particular stores, so every location is on offer.
      'GET /auth/me': meOf('OPS_MANAGER', { locationIds: [] }),
      'GET /locations': {
        items: [
          { id: 'l1', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' },
          { id: 'l2', code: 'LOC-ODA', name: 'Oda store', type: 'STORE' },
        ],
      },
      'GET /dashboards/me': ({ url }: { url: URL }) => {
        seen.push(url.searchParams.get('locationId'));
        return manager();
      },
    });
    renderAt('/');
    const select = await screen.findByRole('combobox', { name: 'Location' });
    await user.selectOptions(select, 'Oda store');
    await waitFor(() => expect(seen).toContain('l2'));
    expect(seen[0]).toBeNull(); // the first look is everything the person may see
  });

  it('gives a person with one store no switch to use', async () => {
    mockApi({
      ...base,
      'GET /auth/me': meOf('STORE_ATTENDANT', { locationIds: ['l1'] }),
      'GET /locations': {
        items: [
          { id: 'l1', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' },
          { id: 'l2', code: 'LOC-ODA', name: 'Oda store', type: 'STORE' },
        ],
      },
      'GET /dashboards/me': {
        ...manager(),
        role: 'STORE_ATTENDANT',
        sections: {
          sales: {
            sales: 38,
            revenue: '335000.00',
            discounts: '0.00',
            returns: '0.00',
            netRevenue: '335000.00',
            byMethod: {},
            previousNetRevenue: '0.00',
            changePct: null,
          },
        },
      },
    });
    renderAt('/');
    await screen.findByText(/Profit, margin and stock value aren't sent to your role/);
    expect(screen.queryByRole('combobox', { name: 'Location' })).not.toBeInTheDocument();
  });

  it('puts "Needs your attention" beside the trend, as in the design', async () => {
    mockApi({ ...opsRoutes, 'GET /dashboards/me': manager() });
    renderAt('/');
    const attention = await screen.findByLabelText('Needs your attention');
    expect(attention.className).toContain('lg:col-span-4');
  });
});
