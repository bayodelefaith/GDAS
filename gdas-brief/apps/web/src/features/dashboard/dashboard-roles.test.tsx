import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const base = (role: string, sections: Record<string, unknown>) => ({
  role,
  title: 'Dashboard',
  placeholder: false,
  tiles: [],
  attention: [],
  preference: { hidden: [], order: [] },
  sections,
});

describe('dashboards fitted to the job', () => {
  it('gives a store attendant their quick actions and flags a till left open from an earlier day', async () => {
    mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /approvals/pending-count': { count: 0 },
      'GET /dashboards/me': base('STORE_ATTENDANT', {
        myShift: {
          id: 's1',
          status: 'OPEN',
          openedAt: '2026-01-02T08:00:00Z',
          expectedCashNow: '20600.00',
        },
        heldCarts: 2,
      }),
    });
    renderAt('/');
    expect(await screen.findByRole('heading', { name: 'Quick actions' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /New sale/ })).toHaveAttribute('href', '/sales');
    expect(screen.getByRole('link', { name: /Resume held cart/ })).toHaveAttribute(
      'href',
      '/sales?held=1',
    );
    expect(screen.getByText(/^Open for \d+ days$/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Close the day' })).toHaveAttribute(
      'href',
      '/sales?close=1',
    );
  });

  it('gives a supply officer orders and trips to start', async () => {
    mockApi({
      'GET /auth/me': meOf('SUPPLY_OFFICER'),
      'GET /dashboards/me': base('SUPPLY_OFFICER', {}),
    });
    renderAt('/');
    expect(await screen.findByRole('link', { name: /New supply order/ })).toHaveAttribute(
      'href',
      '/supply/orders/new',
    );
    expect(screen.getByRole('link', { name: /New trip/ })).toHaveAttribute(
      'href',
      '/supply/trips/new',
    );
  });

  it('names a farm manager’s farm and lists their crop cycles, soonest harvest first', async () => {
    const cycle = (
      id: string,
      plotCode: string,
      cropName: string,
      expectedHarvestDate: string,
    ) => ({
      id,
      number: `CC-${id}`,
      status: 'GROWING',
      version: 1,
      farmId: 'f1',
      farmName: 'Akure farm',
      plotId: `p-${id}`,
      plotCode,
      cropId: 'c1',
      cropName,
      varietyText: null,
      startDate: '2026-01-01',
      expectedHarvestDate,
    });
    mockApi({
      'GET /auth/me': meOf('FARM_MANAGER'),
      'GET /farms': { items: [{ id: 'f1', name: 'Akure farm' }] },
      'GET /crop-cycles': {
        items: [cycle('a', 'B2', 'Maize', '2099-03-01'), cycle('b', 'A3', 'Tomato', '2099-01-15')],
        total: 2,
        page: 1,
        pageSize: 50,
      },
      'GET /dashboards/me': base('FARM_MANAGER', {
        farm: {
          activeCycles: 2,
          tasksDueToday: 3,
          tasksOverdue: 0,
          treatmentsPlannedThisWeek: 0,
          equipmentDueForService: 0,
          harvestedKg: '0',
          toShareOutKg: '0',
          requisitionsOpen: 0,
        },
      }),
    });
    renderAt('/');
    expect(await screen.findByText('Akure farm')).toBeInTheDocument();
    const links = await screen.findAllByRole('link', { name: /^Plot / });
    expect(links.map((l) => l.textContent)).toEqual(['Plot A3 · Tomato', 'Plot B2 · Maize']);
    expect(screen.getByRole('link', { name: /Today's tasks/ })).toHaveTextContent('3 due today');
  });
});
