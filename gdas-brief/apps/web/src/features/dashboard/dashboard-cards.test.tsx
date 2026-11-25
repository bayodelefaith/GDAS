import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const admin = { 'GET /auth/me': meOf('ADMIN'), 'GET /approvals/pending-count': { count: 0 } };
const ops = { 'GET /auth/me': meOf('OPS_MANAGER'), 'GET /approvals/pending-count': { count: 0 } };

const dashboard = (over: { company?: boolean; hidden?: string[] } = {}) => ({
  role: 'ADMIN',
  title: 'Admin dashboard',
  placeholder: false,
  tiles: [],
  attention: [
    {
      key: 'payrollToApprove',
      label: 'Payroll runs waiting for your approval',
      count: 1,
      link: '/payroll',
      severity: 'warning',
    },
  ],
  range: { from: '2026-11-01', to: '2026-11-24' },
  preference: { hidden: over.hidden ?? [], order: [] },
  sections: {
    finance: {
      revenueByUnit: [{ unitId: 'u1', name: 'Cathedral store', revenue: '150000.00' }],
      unitResults: [{ unitId: 'u1', name: 'Cathedral store', result: '32400.00' }],
      expensesAwaitingConfirmation: 2,
      expensesAwaitingApproval: 0,
      ...(over.company
        ? { company: { revenue: '350000.00', result: '163400.00', transfersBalanced: true } }
        : {}),
    },
    payroll: {
      runsInProgress: { draft: 0, inReview: 1, approved: 0, partlyPaid: 0 },
      nextPayDates: [
        {
          id: 'r1',
          number: 'PAY-M-2026-11',
          frequency: 'MONTHLY',
          payDate: '2026-11-30',
          status: 'IN_REVIEW',
        },
      ],
      costThisMonth: '333000.00',
      advancesOutstanding: '40000.00',
      advancesRunning: 1,
      weeklyAttendanceMissing: 3,
    },
  },
});

describe('dashboard money and payroll cards', () => {
  it('shows the Admin the company result with its check, and the payroll position', async () => {
    mockApi({ ...admin, 'GET /dashboards/me': dashboard({ company: true }) });
    renderAt('/');
    expect(await screen.findByText('Result (all units)')).toBeInTheDocument();
    expect(screen.getByText('₦163,400.00')).toBeInTheDocument();
    expect(screen.getByText('Balanced')).toBeInTheDocument();
    expect(screen.getByText('₦333,000.00')).toBeInTheDocument();
    expect(screen.getByText('PAY-M-2026-11')).toBeInTheDocument();
    expect(screen.getByText('Payroll runs waiting for your approval')).toBeInTheDocument();
  });

  it('shows the Operations Manager the units but not the company-wide result', async () => {
    mockApi({ ...ops, 'GET /dashboards/me': dashboard() });
    renderAt('/');
    expect(await screen.findByText('Result by unit, best first')).toBeInTheDocument();
    expect(screen.queryByText('Result (all units)')).not.toBeInTheDocument();
  });

  it('leaves out a card the person has hidden', async () => {
    mockApi({ ...admin, 'GET /dashboards/me': dashboard({ company: true, hidden: ['payroll'] }) });
    renderAt('/');
    expect(await screen.findByText('Result (all units)')).toBeInTheDocument();
    expect(screen.queryByText('Cost this month')).not.toBeInTheDocument();
  });

  it('saves which cards you hide and the order you choose', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...admin,
      'GET /dashboards/me': dashboard({ company: true }),
      'PUT /dashboards/preferences': { hidden: ['payroll'], order: ['finance', 'payroll'] },
    });
    renderAt('/');
    await user.click(await screen.findByRole('button', { name: 'Customise' }));
    await user.click(screen.getByRole('checkbox', { name: 'Payroll' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'PUT' && c.path === '/dashboards/preferences')).toBe(
        true,
      ),
    );
    const put = calls.find((c) => c.method === 'PUT' && c.path === '/dashboards/preferences');
    expect(put?.body).toEqual({ hidden: ['payroll'], order: ['finance', 'payroll'] });
  });
});
