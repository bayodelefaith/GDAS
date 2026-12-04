import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => vi.unstubAllGlobals());

const as = (role: Parameters<typeof meOf>[0]) => ({
  'GET /auth/me': meOf(role),
  'GET /approvals/pending-count': { count: 0 },
});

const flow = {
  period: { from: '2026-12-01', to: '2026-12-31' },
  units: [
    {
      unitId: 'u1',
      name: 'Akure farm',
      revenue: '0.00',
      costOfSales: '0.00',
      expensesTotal: '15000.00',
      payrollCost: '0.00',
      inputsUsed: '0.00',
      operatingResult: '-6000.00',
    },
  ],
  flows: [
    {
      kind: 'PRODUCE_FROM_FARM',
      fromUnitName: 'Akure farm',
      toUnitName: 'Supply',
      amount: '9000.00',
      documents: [
        {
          type: 'Harvest',
          id: 'a1',
          number: 'HV-2026-000001',
          date: '2026-12-02',
          amount: '6000.00',
        },
        {
          type: 'CropCycleTrueUp',
          id: 'c1',
          number: 'CC-1 true-up',
          date: '2026-12-03',
          amount: '3000.00',
        },
      ],
    },
  ],
  stockLosses: [
    {
      unitId: 'u2',
      unitName: 'Cathedral store',
      amount: '750.00',
      documents: [
        { type: 'Expense', id: 'e1', number: 'EXP-1', date: '2026-12-02', amount: '750.00' },
      ],
    },
  ],
  badDebt: [],
};

describe('Money flow (docs/14 D15, D30)', () => {
  it('shows each unit, what moved between them at cost with its documents, and losses', async () => {
    const user = userEvent.setup();
    mockApi({ ...as('ADMIN'), 'GET /finance/money-flow': flow });
    renderAt('/finance/flow');
    expect(await screen.findByText('Produce from farms')).toBeInTheDocument();
    expect(screen.getAllByText('₦9,000.00').length).toBeGreaterThan(0);
    await user.click(screen.getAllByText('2 documents')[0]!);
    expect(screen.getByRole('link', { name: 'CC-1 true-up' })).toHaveAttribute(
      'href',
      '/farms/cycles/c1',
    );
    expect(screen.getByText('No invoices written off.')).toBeInTheDocument();
  });

  it('is not offered to the Operations Manager', async () => {
    mockApi({
      ...as('OPS_MANAGER'),
      'GET /finance/revenue': {
        month: '2026-12',
        units: [],
        grid: { weeks: [], unitTotals: {}, grandTotal: '0.00' },
        cashCollected: { byUnit: {}, unattributed: '0.00', total: '0.00' },
      },
    });
    renderAt('/finance');
    const tabs = await screen.findByRole('navigation', { name: /finance/i });
    expect(within(tabs).queryByRole('link', { name: 'Money flow' })).not.toBeInTheDocument();
  });
});

describe('the true-up in the P&L (D32)', () => {
  it('adds a column only in a month with a true-up', async () => {
    const unit = (over: Record<string, unknown>) => ({
      unitId: 'x',
      name: 'x',
      revenue: '0.00',
      costOfSales: '0.00',
      grossProfit: '0.00',
      grossMarginPct: null,
      expensesTotal: '0.00',
      payrollCost: '0.00',
      internalTransfersOutAtCost: '0.00',
      operatingResult: '0.00',
      expenses: [],
      trueUpRecovered: '0.00',
      trueUpCost: '0.00',
      ...over,
    });
    mockApi({
      ...as('OPS_MANAGER'),
      'GET /finance/pnl/units': {
        period: { from: '2026-12-01', to: '2026-12-31' },
        comparison: null,
        units: [
          unit({ unitId: 'u1', name: 'Akure farm', trueUpRecovered: '3000.00' }),
          unit({ unitId: 'u2', name: 'Supply', trueUpCost: '3000.00' }),
        ],
      },
    });
    renderAt('/finance/pnl');
    expect(
      await screen.findByRole('columnheader', { name: 'Cycle-close true-up' }),
    ).toBeInTheDocument();
    expect(screen.getByText('₦3,000.00 recovered')).toBeInTheDocument();
    expect(screen.getByText('₦3,000.00 cost')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'All units PDF' })).not.toBeInTheDocument();
  });
});
