import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => vi.unstubAllGlobals());

const customer = (over: Record<string, unknown> = {}) => ({
  id: 'c1',
  name: 'Mrs Bello',
  phone: '+2348031234567',
  email: null,
  address: null,
  farmLocation: null,
  type: 'FARMER',
  isActive: true,
  consentSms: true,
  consentEmail: false,
  optedOutSmsAt: null,
  optedOutEmailAt: null,
  creditStatus: 'APPROVED',
  creditLimit: '100000.00',
  outstanding: '30000.00',
  availableCredit: '70000.00',
  notes: null,
  ...over,
});
const invoice = (
  id: string,
  number: string,
  balance: string,
  over: Record<string, unknown> = {},
) => ({
  id,
  number,
  status: 'ISSUED',
  amount: balance,
  amountPaid: '0.00',
  balance,
  issueDate: '2026-10-01',
  dueDate: '2026-11-01',
  daysPastDue: 21,
  ...over,
});
const profile = (me: ReturnType<typeof meOf>) => ({
  'GET /auth/me': me,
  'GET /customers/c1': customer(),
  'GET /invoices': {
    items: [invoice('i1', 'INV-000001', '20000.00'), invoice('i2', 'INV-000002', '10000.00')],
    page: 1,
    pageSize: 100,
    total: 2,
  },
  'GET /customers/c1/payments': [],
});

describe('customers', () => {
  it('lists customers with credit and balance in words and naira', async () => {
    mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /customers': {
        items: [
          customer(),
          customer({ id: 'c2', name: 'Mr Ade', creditStatus: 'PAUSED', outstanding: '5000.00' }),
        ],
        page: 1,
        pageSize: 25,
        total: 2,
      },
    });
    renderAt('/customers');
    const link = await screen.findByRole('link', { name: 'Mrs Bello' });
    expect(link).toHaveAttribute('href', '/customers/c1');
    const table = within(screen.getByRole('table'));
    expect(table.getByText('Paused')).toBeInTheDocument();
    expect(table.getByText('₦5,000.00')).toBeInTheDocument();
  });

  it('shows credit controls to the Admin and not to an attendant', async () => {
    mockApi(profile(meOf('ADMIN')));
    const admin = renderAt('/customers/c1');
    expect(await screen.findByLabelText('Credit limit (₦)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pause credit' })).toBeInTheDocument();
    admin.unmount();
    vi.unstubAllGlobals();

    mockApi(profile(meOf('STORE_ATTENDANT')));
    renderAt('/customers/c1');
    expect(await screen.findByText('Owes now')).toBeInTheDocument();
    expect(screen.queryByLabelText('Credit limit (₦)')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Merge a duplicate into this customer' }),
    ).not.toBeInTheDocument();
  });

  it('will not pause credit without a reason', async () => {
    const calls = mockApi({
      ...profile(meOf('ADMIN')),
      'POST /customers/:id/credit/pause': customer({ creditStatus: 'PAUSED' }),
    });
    renderAt('/customers/c1');
    const pause = await screen.findByRole('button', { name: 'Pause credit' });
    expect(pause).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Reason'), 'Two months late');
    await userEvent.click(pause);
    const buttons = await screen.findAllByRole('button', { name: 'Pause credit' });
    await userEvent.click(buttons[buttons.length - 1]!); // the confirm button in the dialog
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/customers/c1/credit/pause')?.body).toEqual({
        reason: 'Two months late',
      }),
    );
  });

  it('records a payment against chosen invoices with an idempotency key', async () => {
    const calls = mockApi({
      ...profile(meOf('OPS_MANAGER')),
      'GET /approvals/pending-count': { count: 0 },
      'POST /customer-payments': { id: 'pay1', number: 'PR-000001' },
    });
    renderAt('/customers/c1');
    await userEvent.click(await screen.findByRole('button', { name: 'Record payment' }));
    const form = within(await screen.findByRole('region', { name: 'Record payment' }));
    await userEvent.type(form.getByLabelText('Amount received (₦)'), '15000');
    await userEvent.click(form.getByLabelText(/Choose which invoices/));
    await userEvent.type(form.getByLabelText('Amount for INV-000002'), '10000');
    await userEvent.type(form.getByLabelText('Amount for INV-000001'), '5000');
    await userEvent.click(form.getByRole('button', { name: 'Record payment' }));
    const ask = within(await screen.findByRole('dialog'));
    expect(ask.getByText(/received by cash/)).toBeInTheDocument();
    await userEvent.click(ask.getByRole('button', { name: 'Record payment' }));
    expect(await screen.findByText(/Receipt PR-000001/)).toBeInTheDocument();
    const call = calls.find((c) => c.path === '/customer-payments')!;
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    expect(call.body).toMatchObject({
      customerId: 'c1',
      amount: '15000',
      method: 'CASH',
      allocations: [
        { invoiceId: 'i1', amount: '5000' },
        { invoiceId: 'i2', amount: '10000' },
      ],
    });
  });

  it('stops an allocation that is more than the payment or more than the invoice owes', async () => {
    mockApi({ ...profile(meOf('OPS_MANAGER')), 'GET /approvals/pending-count': { count: 0 } });
    renderAt('/customers/c1');
    await userEvent.click(await screen.findByRole('button', { name: 'Record payment' }));
    const form = within(await screen.findByRole('region', { name: 'Record payment' }));
    await userEvent.type(form.getByLabelText('Amount received (₦)'), '1000');
    await userEvent.click(form.getByLabelText(/Choose which invoices/));
    await userEvent.type(form.getByLabelText('Amount for INV-000001'), '5000');
    expect(
      form
        .getAllByRole('alert')
        .map((a) => a.textContent)
        .join(' '),
    ).toMatch(/more than the payment/);
    expect(form.getByRole('button', { name: 'Record payment' })).toBeDisabled();
  });

  it('shows overdue in words in the aging page', async () => {
    mockApi({
      'GET /auth/me': meOf('OPS_MANAGER'),
      'GET /approvals/pending-count': { count: 0 },
      'GET /receivables/aging': {
        asOf: '2026-11-22',
        totals: {
          CURRENT: '0.00',
          D1_30: '30000.00',
          D31_60: '0.00',
          D61_90: '0.00',
          D90_PLUS: '0.00',
          total: '30000.00',
        },
        customers: [
          {
            customer: { id: 'c1', name: 'Mrs Bello' },
            CURRENT: '0.00',
            D1_30: '30000.00',
            D31_60: '0.00',
            D61_90: '0.00',
            D90_PLUS: '0.00',
            total: '30000.00',
          },
        ],
      },
      'GET /invoices': {
        items: [
          invoice('i1', 'INV-000001', '30000.00', {
            status: 'OVERDUE',
            customer: { id: 'c1', name: 'Mrs Bello' },
          }),
        ],
        page: 1,
        pageSize: 25,
        total: 1,
      },
    });
    renderAt('/customers/receivables');
    expect(await screen.findByText(/21 days overdue/)).toBeInTheDocument();
    const invoices = within(screen.getByRole('region', { name: 'Invoices' }));
    expect(invoices.getByText('Overdue', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getAllByText('Total owed').length).toBeGreaterThan(0);
  });
});
