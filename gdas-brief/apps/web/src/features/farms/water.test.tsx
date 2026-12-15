import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const farmer = { 'GET /auth/me': meOf('FARM_MANAGER', { locationIds: ['loc-akr'] }) };
const farms = { items: [{ id: 'f1', name: 'Akure farm', locationId: 'loc-akr' }] };
const row = (over: Record<string, unknown> = {}) => ({
  id: 'w1',
  farmId: 'f1',
  farmName: 'Akure farm',
  date: '2026-12-04',
  minutes: 90,
  rate: '2000.000',
  rateUnit: 'L_PER_HOUR',
  volumeLitres: '3000.000',
  equipmentId: 'e1',
  equipmentName: 'Borehole pump',
  source: 'Borehole',
  notes: null,
  createdById: 'me',
  voidedAt: null,
  voidReason: null,
  ...over,
});
const list = (items: object[]) => ({
  items,
  page: 1,
  pageSize: 25,
  total: items.length,
  thisMonth: { from: '2026-12-01', litres: '3000.000', minutes: 90, entries: 1 },
  lastMonth: { from: '2026-11-01', litres: '42000.000', minutes: 1260, entries: 9 },
});

describe('water pumped on the farm (D40)', () => {
  it('shows this month and last month, and each spell of pumping', async () => {
    mockApi({
      ...farmer,
      'GET /farms': farms,
      'GET /water-pumping': list([row()]),
      'GET /equipment': { items: [], page: 1, pageSize: 25, total: 0 },
    });
    renderAt('/farms/water');
    expect(await screen.findByRole('heading', { name: 'Water' })).toBeInTheDocument();
    expect(await screen.findByText(/42,000/)).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).getByText('1 h 30 min')).toBeInTheDocument();
    expect(within(table).getByText('3,000 L')).toBeInTheDocument();
    expect(within(table).getByText('Borehole pump · Borehole')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Water' })).toHaveAttribute('href', '/farms/water');
  });

  it('records how long the pump ran at what rate, starting from the last entry', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...farmer,
      'GET /farms': farms,
      'GET /water-pumping': list([row()]),
      'GET /equipment': {
        items: [{ id: 'e1', name: 'Borehole pump', farmId: 'f1', status: 'ACTIVE' }],
        page: 1,
        pageSize: 25,
        total: 1,
      },
      'POST /water-pumping': row({ id: 'w2', minutes: 45, volumeLitres: '1500.000' }),
    });
    renderAt('/farms/water');
    await user.click(await screen.findByRole('button', { name: 'Record pumping' }));
    expect(screen.getByLabelText('Pump rate')).toHaveValue('2000');
    expect(screen.getByLabelText('Pump (optional)')).toHaveValue('e1');
    await user.type(screen.getByLabelText('Minutes'), '45');
    expect(screen.getByText('1,500 L')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.method === 'POST' && c.path === '/water-pumping')?.body,
      ).toMatchObject({
        farmId: 'f1',
        minutes: 45,
        rate: '2000',
        rateUnit: 'L_PER_HOUR',
        equipmentId: 'e1',
        source: 'Borehole',
      }),
    );
  });

  it('a mistaken entry is voided with a reason', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...farmer,
      'GET /farms': farms,
      'GET /water-pumping': list([row({ createdById: 'u1' })]),
      'GET /equipment': { items: [], page: 1, pageSize: 25, total: 0 },
      'POST /water-pumping/:id/void': row({
        voidedAt: '2026-12-05T10:00:00Z',
        voidReason: 'Typed twice',
      }),
    });
    renderAt('/farms/water');
    await user.click(await screen.findByRole('button', { name: 'Void' }));
    const dialog = await screen.findByRole('dialog', { name: 'Void this entry?' });
    await user.type(within(dialog).getByLabelText('Why'), 'Typed twice');
    await user.click(within(dialog).getByRole('button', { name: 'Void entry' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/water-pumping/w1/void')?.body).toEqual({
        reason: 'Typed twice',
      }),
    );
  });
});

describe('water on the farm overview and the filters (D40)', () => {
  const summary = (byFarm: object[]) => ({
    thisMonth: { from: '2026-12-01', litres: '18000.000', minutes: 540, entries: 6 },
    lastMonth: { from: '2026-11-01', litres: '42000.000', entries: 9 },
    last7Days: { from: '2026-12-03', litres: '7500.000', entries: 3 },
    lastRecorded: '2026-12-08',
    byFarm,
  });
  const overview = {
    'GET /dashboards/me': { sections: {} },
    'GET /crop-cycles': { items: [], page: 1, pageSize: 8, total: 0 },
    'GET /farm-tasks': { items: [], page: 1, pageSize: 50, total: 0 },
    'GET /farms/unused-inputs': { items: [] },
    'GET /unused-inputs': { items: [] },
  };

  it('the farm manager sees this month, the last 7 days and last month on the overview', async () => {
    mockApi({
      ...farmer,
      ...overview,
      'GET /farms': farms,
      'GET /water-pumping/summary': summary([
        {
          farmId: 'f1',
          farmName: 'Akure farm',
          thisMonthLitres: '18000.000',
          lastMonthLitres: '42000.000',
        },
      ]),
    });
    renderAt('/farms');
    const card = await screen.findByRole('region', { name: 'Water pumped' });
    expect(await within(card).findByText('18,000 L')).toBeInTheDocument();
    expect(within(card).getByText('7,500 L')).toBeInTheDocument();
    expect(within(card).getByText('42,000 L')).toBeInTheDocument();
    expect(within(card).queryByRole('table')).not.toBeInTheDocument(); // one farm: no split
    expect(within(card).getByRole('link', { name: 'Water report' })).toHaveAttribute(
      'href',
      '/reports?key=farm.water',
    );
  });

  it('the Admin sees each farm on the overview', async () => {
    mockApi({
      'GET /auth/me': meOf('ADMIN'),
      'GET /approvals/pending-count': { count: 0 },
      ...overview,
      'GET /farms': {
        items: [...farms.items, { id: 'f2', name: 'Ibadan farm', locationId: 'loc-ibd' }],
      },
      'GET /water-pumping/summary': summary([
        {
          farmId: 'f1',
          farmName: 'Akure farm',
          thisMonthLitres: '18000.000',
          lastMonthLitres: '42000.000',
        },
        {
          farmId: 'f2',
          farmName: 'Ibadan farm',
          thisMonthLitres: '0.000',
          lastMonthLitres: '1000.000',
        },
      ]),
    });
    renderAt('/farms');
    const table = await screen.findByRole('table', { name: 'Water pumped by farm' });
    expect(within(table).getByText('Ibadan farm')).toBeInTheDocument();
    expect(within(table).getByText('1,000 L')).toBeInTheDocument();
  });

  it('filters the entries by date and shows the total for the period', async () => {
    const user = userEvent.setup();
    const asked: string[] = [];
    mockApi({
      ...farmer,
      'GET /farms': farms,
      'GET /equipment': { items: [], page: 1, pageSize: 25, total: 0 },
      'GET /water-pumping': ({ url }: { url: URL }) => (
        asked.push(url.search),
        {
          ...list([row()]),
          period: url.searchParams.get('from')
            ? {
                from: url.searchParams.get('from'),
                to: null,
                litres: '3000.000',
                minutes: 90,
                entries: 1,
              }
            : null,
        }
      ),
    });
    renderAt('/farms/water');
    await screen.findByText(/42,000/);
    await user.type(screen.getByLabelText('From'), '2026-12-01');
    expect(await screen.findByText(/Chosen period/)).toBeInTheDocument();
    expect(asked.some((q) => q.includes('from=2026-12-01'))).toBe(true);
  });
});
