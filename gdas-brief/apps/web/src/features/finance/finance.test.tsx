import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const admin = { 'GET /auth/me': meOf('ADMIN'), 'GET /approvals/pending-count': { count: 0 } };
const ops = { 'GET /auth/me': meOf('OPS_MANAGER'), 'GET /approvals/pending-count': { count: 0 } };
const posted = (calls: { method: string; path: string; body: unknown }[], path: string) =>
  calls.filter((c) => c.method === 'POST' && c.path === path);

const revenue = {
  month: '2026-11',
  units: [
    { id: 'u1', code: 'CATHEDRAL', name: 'Cathedral store' },
    { id: 'u2', code: 'PIGGERY', name: 'Piggery' },
  ],
  grid: {
    weeks: [
      {
        start: '2026-11-02',
        end: '2026-11-08',
        byUnit: { u1: '150000.50', u2: '0.00' },
        total: '150000.50',
      },
    ],
    unitTotals: { u1: '150000.50', u2: '200000.00' },
    grandTotal: '350000.50',
  },
  cashCollected: { byUnit: { u1: '65000.00' }, unattributed: '0.00', total: '65000.00' },
};

describe('finance overview (templates/finance.html)', () => {
  const overview = {
    'GET /finance/revenue': revenue,
    'GET /finance/pnl/units': {
      period: { from: '2026-11-01', to: '2026-11-30' },
      comparison: null,
      units: [
        {
          unitId: 'u1',
          name: 'Cathedral store',
          revenue: '21400000.00',
          costOfSales: '16264000.00',
          expensesTotal: '1320500.00',
          payrollCost: '0.00',
          operatingResult: '3815500.00',
          internalTransfersOutAtCost: '0.00',
          grossProfit: '5136000.00',
          grossMarginPct: '24.0',
          expenses: [{ category: 'Generator fuel', amount: '1320500.00' }],
        },
      ],
    },
    'GET /expenses': { items: [], page: 1, pageSize: 6, total: 0 },
    'GET /notifications': { items: [], page: 1, pageSize: 4, total: 0, unread: 0 },
    'GET /vendor-invoices': {
      items: [
        {
          id: 'vi1',
          vendor: { id: 'v1', name: 'Harvest Inputs Nig. Ltd' },
          invoiceNo: 'INV-9',
          dueDate: '2026-11-20',
          balance: '726600.00',
          daysPastDue: 4,
        },
      ],
      page: 1,
      pageSize: 3,
      total: 1,
    },
    'GET /piggery/summary': {
      pnl: { revenue: '0', expensesTotal: '0', payrollCost: '0', operatingResult: '0' },
      sales: { count: 0, pigs: 0, weightKg: null, amount: '2190000.00' },
      headcount: { month: '2026-11', count: 146, note: null },
      feedAndDrugs: [],
    },
    'GET /finance/cash-position': {
      cashIn: { collected: '20000000.00' },
      cashOut: {
        vendorPayments: '0',
        sourcePayments: '0',
        payrollPayments: '0',
        total: '1659784.60',
      },
      net: '18340215.40',
      note: '',
    },
  };

  it('the Operations Manager sees revenue, unit results, payables and the piggery, but no cash or month-end pack', async () => {
    const calls = mockApi({ ...ops, ...overview });
    renderAt('/finance?month=2026-11');
    expect(await screen.findByText('₦350,000.50')).toBeInTheDocument();
    const units = within(await screen.findByRole('region', { name: 'Unit results' }));
    expect(units.getByText('Cathedral store')).toBeInTheDocument();
    expect(units.getByText(/₦3,815,500.00/)).toBeInTheDocument();
    expect(await screen.findByText('Overdue 4 days')).toBeInTheDocument();
    expect(await screen.findByText('₦2,190,000.00')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Cash position' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Month-end pack/ })).not.toBeInTheDocument();
    expect(calls.some((c) => c.path === '/finance/cash-position')).toBe(false);
  });

  it('the Admin also sees the cash position and the month-end pack', async () => {
    mockApi({ ...admin, ...overview });
    renderAt('/finance?month=2026-11');
    const cash = within(await screen.findByRole('region', { name: 'Cash position' }));
    expect(await cash.findByText('₦18,340,215.40')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Month-end pack/ })).toBeInTheDocument();
  });
});

describe('finance', () => {
  it('shows the revenue sheet with cash collected beside it', async () => {
    mockApi({ ...ops, 'GET /finance/revenue': revenue });
    renderAt('/finance/revenue');
    const table = within(await screen.findByRole('table'));
    expect(table.getByText('Cathedral store')).toBeInTheDocument();
    expect(table.getByText('₦350,000.50')).toBeInTheDocument();
    expect(table.getByText('Cash collected')).toBeInTheDocument();
    // The Cathedral figure and the total.
    expect(table.getAllByText('₦65,000.00')).toHaveLength(2);
  });

  it('the Operations Manager does not see the Admin-only tabs; the Admin does', async () => {
    mockApi({ ...ops, 'GET /finance/revenue': revenue });
    const { unmount } = renderAt('/finance/revenue');
    await screen.findByText('Cathedral store');
    expect(screen.getByRole('link', { name: 'Profit and loss' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Cash position' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Close a month' })).not.toBeInTheDocument();
    unmount();
    mockApi({ ...admin, 'GET /finance/revenue': revenue });
    renderAt('/finance');
    expect(await screen.findByRole('link', { name: 'Cash position' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Close a month' })).toBeInTheDocument();
  });

  it('shows the unit results and, for the Admin, whether the consolidated figures add up', async () => {
    const unit = {
      unitId: 'u1',
      name: 'Cathedral store',
      revenue: '90000.00',
      costOfSales: '57600.00',
      grossProfit: '32400.00',
      grossMarginPct: '36.0',
      expensesTotal: '5000.00',
      payrollCost: '111000.00',
      internalTransfersOutAtCost: '0.00',
      operatingResult: '-83600.00',
      expenses: [{ category: 'Utilities', amount: '5000.00' }],
    };
    mockApi({
      ...admin,
      'GET /finance/pnl/units': {
        period: { from: '2026-11-01', to: '2026-11-30' },
        comparison: null,
        units: [unit],
      },
      'GET /finance/pnl/consolidated': {
        period: { from: '2026-11-01', to: '2026-11-30' },
        consolidated: {
          revenue: '90000.00',
          costOfSales: '57600.00',
          grossProfit: '32400.00',
          expensesTotal: '5000.00',
          payrollCost: '111000.00',
          internalTransfersOutAtCost: '0.00',
          operatingResult: '-83600.00',
          reconciliation: {
            externalRevenue: '90000.00',
            externalCosts: '173600.00',
            differenceFromResult: '0.00',
            transfersBalanced: true,
            ok: true,
          },
        },
      },
    });
    renderAt('/finance/pnl');
    expect(await screen.findByText('Checks out')).toBeInTheDocument();
    expect(screen.getAllByText('-₦83,600.00').length).toBeGreaterThan(0);
    // The month as PDFs: the units for both managers, all units together for the Admin only (docs/11 D20).
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'All units PDF' })).toBeEnabled();
  });

  it('the Admin closes a month, and reopening needs a reason', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...admin,
      'GET /finance/closed-months': [
        {
          id: 'c1',
          month: '2026-10',
          isClosed: true,
          closedAt: '2026-11-01T08:00:00Z',
          reopenedAt: null,
          reason: null,
        },
      ],
      'POST /finance/closed-months': { id: 'c2', month: '2026-11', isClosed: true },
      'POST /finance/closed-months/reopen': { id: 'c1', month: '2026-10', isClosed: false },
    });
    renderAt('/finance/months');
    const reopen = await screen.findByRole('button', { name: 'Reopen' });
    expect(reopen).toBeDisabled();
    await user.type(screen.getByLabelText('Reason for reopening'), 'Missed a utility bill');
    expect(reopen).toBeEnabled();
    await user.click(reopen);
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Reopen' }),
    );
    await waitFor(() => expect(posted(calls, '/finance/closed-months/reopen')).toHaveLength(1));
    expect(posted(calls, '/finance/closed-months/reopen')[0]?.body).toEqual({
      month: '2026-10',
      reason: 'Missed a utility bill',
    });
  });
});

describe('piggery', () => {
  it('lists the month’s pig sales with what is still owed', async () => {
    mockApi({
      ...ops,
      'GET /piggery/summary': {
        pnl: {
          revenue: '650000.00',
          expensesTotal: '30000.00',
          payrollCost: '0.00',
          operatingResult: '620000.00',
        },
        sales: { count: 2, pigs: 14, weightKg: null, amount: '650000.00' },
        headcount: { month: '2026-10', count: 118, note: null },
        feedAndDrugs: [],
      },
      'GET /piggery/sales': [
        {
          id: 's1',
          number: 'PGS-2026-000002',
          date: '2026-11-11',
          buyerName: null,
          customerName: 'Pig buyer',
          pigsCount: 4,
          totalWeightKg: null,
          amount: '150000.00',
          amountPaidTotal: '60000.00',
          balance: '90000.00',
          status: 'PART_PAID',
          invoice: { number: 'INV-2026-000009' },
        },
      ],
      'GET /customers': { items: [], page: 1, pageSize: 100, total: 0 },
    });
    renderAt('/finance/piggery');
    expect(await screen.findByText('PGS-2026-000002')).toBeInTheDocument();
    expect(screen.getByText('₦90,000.00')).toBeInTheDocument();
    expect(screen.getByText('Part paid')).toBeInTheDocument();
    expect(screen.getByText(/Last count: 118/)).toBeInTheDocument();
  });
});
