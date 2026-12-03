import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';
import { automaticOf } from './ExpensePages';

afterEach(() => vi.unstubAllGlobals());

const as = (role: Parameters<typeof meOf>[0]) => ({
  'GET /auth/me': meOf(role),
  'GET /approvals/pending-count': { count: 0 },
});

const expense = (over: Record<string, unknown> = {}) => ({
  id: 'e1',
  number: 'EXP-2026-000010',
  date: '2026-12-01',
  status: 'APPROVED',
  description: 'Generator diesel',
  categoryName: 'Gasoline fuel and oil',
  unitName: 'Cathedral store',
  version: 2,
  queryNote: null,
  receiptFileIds: [],
  submittedById: 'u1',
  amount: '4500.00',
  source: 'MANUAL',
  sourceRefType: null,
  sourceRefId: null,
  paidAt: null,
  paidMethod: null,
  paidReference: null,
  ...over,
});

describe('expenses the system booked by itself (docs/14 D3)', () => {
  it('says what it was and links to the document behind it', () => {
    expect(
      automaticOf({
        source: 'AUTO_STOCK',
        categoryName: 'Stock loss: waste (auto)',
        sourceRefType: 'StockAdjustment',
        sourceRefId: 'a1',
      }),
    ).toEqual({ label: 'Automatic: stock loss', to: '/inventory/adjustments/a1' });
    expect(
      automaticOf({
        source: 'AUTO_STOCK',
        categoryName: 'Purchase price variance (auto)',
        sourceRefType: 'GoodsReceipt',
        sourceRefId: 'g1',
      }),
    ).toEqual({
      label: 'Automatic: price difference on a receipt',
      to: '/purchasing/receiving/g1',
    });
    expect(
      automaticOf({
        source: 'AUTO_BAD_DEBT',
        categoryName: 'Bad debt (auto)',
        sourceRefType: 'Invoice',
        sourceRefId: 'i1',
      }),
    ).toEqual({ label: 'Automatic: bad debt', to: null });
    expect(
      automaticOf({
        source: 'MANUAL',
        categoryName: 'Utilities',
        sourceRefType: null,
        sourceRefId: null,
      }),
    ).toBeNull();
  });

  it('shows the label in the list, and offers no "Mark paid" for it', async () => {
    const auto = expense({
      id: 'e2',
      source: 'AUTO_STOCK',
      categoryName: 'Stock loss: waste (auto)',
      sourceRefType: 'StockAdjustment',
      sourceRefId: 'a1',
    });
    mockApi({
      ...as('OPS_MANAGER'),
      'GET /expenses': { items: [auto], page: 1, pageSize: 25, total: 1 },
      'GET /expenses/e2': auto,
    });
    renderAt('/finance/expenses');
    expect(await screen.findByRole('link', { name: 'Automatic: stock loss' })).toHaveAttribute(
      'href',
      '/inventory/adjustments/a1',
    );
    renderAt('/finance/expenses/e2');
    expect(await screen.findAllByText('Automatic: stock loss')).not.toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Mark paid' })).not.toBeInTheDocument();
  });
});

describe('marking an expense paid (docs/14 D8)', () => {
  it('asks first, then records the date and method', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...as('OPS_MANAGER'),
      'GET /expenses/e1': expense(),
      'POST /expenses/:id/mark-paid': expense({ paidAt: '2026-12-01', paidMethod: 'CASH' }),
    });
    renderAt('/finance/expenses/e1');
    await user.selectOptions(await screen.findByLabelText('How'), 'CASH');
    await user.type(screen.getByLabelText('Reference (optional)'), 'PV-17');
    await user.click(screen.getByRole('button', { name: 'Mark paid' }));
    const ask = within(await screen.findByRole('dialog'));
    expect(ask.getByText(/₦4,500\.00/)).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/expenses/e1/mark-paid')).toBe(false);
    await user.click(ask.getByRole('button', { name: 'Mark paid' }));
    const post = calls.find((c) => c.method === 'POST' && c.path === '/expenses/e1/mark-paid');
    expect(post?.body).toMatchObject({ method: 'CASH', reference: 'PV-17' });
  });

  it('is not offered to the person who reported it', async () => {
    mockApi({ ...as('FARM_MANAGER'), 'GET /expenses/e1': expense({ amount: undefined }) });
    renderAt('/finance/expenses/e1');
    expect(await screen.findByText('Generator diesel')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark paid' })).not.toBeInTheDocument();
  });
});

describe('the farm P&L line (docs/14 D1)', () => {
  it('shows the inputs a farm used, and how much had no crop cycle', async () => {
    mockApi({
      ...as('OPS_MANAGER'),
      'GET /finance/pnl/units': {
        period: { from: '2026-12-01', to: '2026-12-31' },
        comparison: null,
        units: [
          {
            unitId: 'f1',
            name: 'Akure farm',
            revenue: '0.00',
            costOfSales: '0.00',
            grossProfit: '0.00',
            grossMarginPct: null,
            expensesTotal: '50000.00',
            payrollCost: '0.00',
            inputsUsed: '30000.00',
            inputsNotLinkedToCycle: '12000.00',
            internalTransfersOutAtCost: '0.00',
            operatingResult: '-80000.00',
            expenses: [],
          },
        ],
      },
    });
    renderAt('/finance/pnl');
    expect(await screen.findByRole('columnheader', { name: 'Inputs used' })).toBeInTheDocument();
    expect(screen.getAllByText('₦30,000.00').length).toBeGreaterThan(0);
    expect(screen.getByText(/₦12,000\.00 not linked to a crop cycle/)).toBeInTheDocument();
  });
});

describe('closing a shift short (docs/14 D9)', () => {
  it('says the shortage will be recorded as an expense', async () => {
    const { CloseShiftPanel } = await import('../sales/ShiftPanel');
    const { Providers } = await import('@/app/providers');
    mockApi({ ...as('STORE_ATTENDANT') });
    const user = userEvent.setup();
    render(
      <Providers>
        <CloseShiftPanel
          shift={
            {
              id: 's1',
              openedAt: '2026-12-02T07:00:00Z',
              openingFloat: '1000.00',
              expectedCashNow: '5000.00',
            } as never
          }
        />
      </Providers>,
    );
    await user.type(screen.getByLabelText('Cash counted (₦)'), '4400');
    expect(screen.getByRole('status')).toHaveTextContent(
      '₦600.00 short. A shortage is recorded as an expense for this store once the shift is closed.',
    );
  });
});

describe('writing off an invoice (docs/14 D4)', () => {
  it('says how much becomes bad debt, and for which unit, and needs a reason', async () => {
    const { InvoiceTable } = await import('../customers/ReceivablesPages');
    const { Providers } = await import('@/app/providers');
    const calls = mockApi({ ...as('ADMIN'), 'POST /invoices/:id/write-off': {} });
    const user = userEvent.setup();
    render(
      <Providers>
        <InvoiceTable
          items={[
            {
              id: 'i1',
              number: 'INV-2026-000042',
              status: 'OVERDUE',
              amount: '1000.00',
              amountPaid: '300.00',
              balance: '700.00',
              issueDate: '2026-10-01',
              dueDate: '2026-10-31',
              daysPastDue: 32,
              unit: { name: 'Cathedral store' },
            },
          ]}
        />
      </Providers>,
    );
    await user.click(await screen.findByRole('button', { name: 'Write off' }));
    const ask = within(await screen.findByRole('dialog'));
    expect(ask.getByText(/will be recorded as bad debt/)).toHaveTextContent(
      '₦700.00 will be recorded as bad debt for Cathedral store.',
    );
    await user.click(ask.getByRole('button', { name: 'Write off' }));
    expect(calls.some((c) => c.path === '/invoices/i1/write-off')).toBe(false); // no reason yet
    await user.type(ask.getByLabelText(/Why/), 'Customer has moved away');
    await user.click(ask.getByRole('button', { name: 'Write off' }));
    const post = calls.find((c) => c.method === 'POST' && c.path === '/invoices/i1/write-off');
    expect(post?.body).toEqual({ reason: 'Customer has moved away' });
  });
});
