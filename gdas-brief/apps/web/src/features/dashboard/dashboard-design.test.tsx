import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const sales = (over: Record<string, unknown> = {}) => ({
  sales: 76,
  revenue: '640000.00',
  discounts: '5000.00',
  returns: '5550.00',
  netRevenue: '629450.00',
  byMethod: { CASH: '400000.00', TRANSFER: '229450.00' },
  previousNetRevenue: '561000.00',
  changePct: 12,
  ...over,
});

const dashboard = (role: string, over: Record<string, unknown> = {}) => ({
  role,
  title: 'Oda today',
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
    {
      key: 'dayOpen',
      label: 'A store day is still open',
      count: 1,
      link: '/sales',
      severity: 'warning',
    },
  ],
  range: { from: '2026-11-25', to: '2026-11-25' },
  preference: { hidden: [], order: [] },
  sections: { sales: sales(over) },
});

const base = { 'GET /approvals/pending-count': { count: 0 } };

describe('dashboard design (Neubrutalism harvest)', () => {
  it('shows profit to a manager and tells a store attendant that it is not sent to their role', async () => {
    mockApi({
      ...base,
      'GET /auth/me': meOf('OPS_MANAGER'),
      'GET /dashboards/me': dashboard('OPS_MANAGER', {
        grossProfit: '120000.00',
        marginPct: '19.1',
      }),
    });
    const first = renderAt('/');
    expect(await screen.findByText('Gross profit')).toBeInTheDocument();
    expect(screen.getByText('₦120,000.00')).toBeInTheDocument();
    expect(screen.getByText('19.1% margin')).toBeInTheDocument();
    expect(screen.queryByText(/aren't sent to your role/)).not.toBeInTheDocument();
    first.unmount();

    mockApi({
      ...base,
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /dashboards/me': dashboard('STORE_ATTENDANT'),
    });
    renderAt('/');
    expect(
      await screen.findByText(/Profit, margin and stock value aren't sent to your role/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Gross profit')).not.toBeInTheDocument();
    expect(screen.queryByText('₦120,000.00')).not.toBeInTheDocument();
  });

  it('marks every status with a symbol and a word, not colour alone', async () => {
    mockApi({
      ...base,
      'GET /auth/me': meOf('OPS_MANAGER'),
      'GET /dashboards/me': dashboard('OPS_MANAGER', { grossProfit: '1.00', marginPct: null }),
    });
    renderAt('/');
    const attention = await screen.findByLabelText('Needs your attention');
    expect(within(attention).getByText('Urgent')).toBeInTheDocument();
    expect(within(attention).getByText('Check')).toBeInTheDocument();
    // The symbol is there for the eye and hidden from screen readers; the word carries the meaning.
    expect(attention.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThanOrEqual(2);
  });

  it('says in words, with a symbol, how sales compare with the last period', async () => {
    mockApi({
      ...base,
      'GET /auth/me': meOf('OPS_MANAGER'),
      'GET /dashboards/me': dashboard('OPS_MANAGER', {
        grossProfit: '1.00',
        marginPct: null,
        changePct: -8,
      }),
    });
    renderAt('/');
    expect(await screen.findByText('Down 8% on the last period')).toBeInTheDocument();
  });
});
