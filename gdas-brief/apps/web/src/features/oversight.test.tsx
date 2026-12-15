import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => vi.unstubAllGlobals());

const sales = {
  sales: 12,
  revenue: '250000.00',
  discounts: '5000.00',
  returns: '10000.00',
  netRevenue: '240000.00',
  byMethod: { CASH: '100000.00', TRANSFER: '90000.00', CARD: '0.00', CREDIT: '60000.00' },
  previousNetRevenue: '200000.00',
  changePct: '20',
};
const dash = (over: Record<string, unknown> = {}) => ({
  role: 'ADMIN',
  title: 'Admin dashboard',
  placeholder: false,
  tiles: [],
  attention: [],
  sections: { sales },
  range: { from: '2026-11-22', to: '2026-11-22' },
  ...over,
});

describe('dashboard cards', () => {
  it('shows profit and receivables to the Admin, with attention items first', async () => {
    mockApi({
      'GET /auth/me': meOf('ADMIN'),
      'GET /approvals/pending-count': { count: 0 },
      'GET /dashboards/me': dash({
        attention: [
          {
            key: 'reminders',
            label: 'Reminder batches waiting for you',
            count: 1,
            link: '/customers/reminders',
            severity: 'warning',
          },
        ],
        sections: {
          sales: { ...sales, grossProfit: '80000.00', marginPct: '33.3' },
          receivables: {
            total: '300000.00',
            notYetDue: '100000.00',
            overdue: '200000.00',
            overdueCustomers: 4,
            pausedCustomers: 1,
            nearLimit: [],
          },
        },
      }),
    });
    renderAt('/');
    expect(await screen.findByRole('link', { name: /Reminder batches waiting/ })).toHaveAttribute(
      'href',
      '/customers/reminders',
    );
    expect(screen.getByText('Gross profit')).toBeInTheDocument();
    expect(screen.getByText('33.3% margin')).toBeInTheDocument();
    expect(screen.getByText('Up 20% on the last period')).toBeInTheDocument();
    expect(screen.getByText('₦200,000.00')).toBeInTheDocument(); // overdue
  });

  it('shows no profit card when the server did not send one (attendant)', async () => {
    mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /dashboards/me': dash({
        role: 'STORE_ATTENDANT',
        title: 'Store dashboard',
        sections: {
          sales,
          myShift: null,
          heldCarts: 2,
          overdueCredit: [
            {
              customerName: 'Mr Ade',
              amountDue: '5000.00',
              dueDate: '2026-11-01',
              daysOverdue: 21,
            },
          ],
        },
      }),
    });
    renderAt('/');
    expect(await screen.findByText(/Revenue .* \(after returns\)/)).toBeInTheDocument();
    expect(screen.queryByText('Gross profit')).not.toBeInTheDocument();
    expect(screen.getByText(/You have no open shift/)).toBeInTheDocument();
    expect(screen.getByText(/2 held carts/)).toBeInTheDocument();
    expect(screen.getByText(/21 days overdue/)).toBeInTheDocument();
  });

  it('asks the server for the period that was picked', async () => {
    const calls = mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /dashboards/me': dash({ sections: { sales } }),
    });
    renderAt('/');
    await userEvent.click(await screen.findByRole('button', { name: 'This week' }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/dashboards/me' && c.body === undefined)).toBe(true),
    );
    expect(screen.getByRole('button', { name: 'This week' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});

describe('notifications', () => {
  it('shows the unread count on the bell and marks one read when it is opened', async () => {
    const calls = mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /notifications/unread-count': { unread: 3 },
      'GET /notifications': {
        items: [
          {
            id: 'n1',
            type: 'alert.cash_variance',
            title: 'A till is out of balance',
            body: 'Short by ₦500.00',
            link: null,
            severity: 'WARNING',
            readAt: null,
            createdAt: '2026-11-22T10:00:00.000Z',
          },
        ],
        unread: 3,
        total: 1,
        page: 1,
        pageSize: 25,
      },
      'POST /notifications/:id/read': { unread: 2 },
    });
    renderAt('/notifications');
    expect(
      await screen.findByRole('link', { name: 'Notifications, 3 unread' }),
    ).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: /A till is out of balance/ }));
    await waitFor(() => expect(calls.some((c) => c.path === '/notifications/n1/read')).toBe(true));
  });

  it('will not let a mandatory alert be switched off', async () => {
    const calls = mockApi({
      'GET /auth/me': meOf('OPS_MANAGER'),
      'GET /approvals/pending-count': { count: 0 },
      'GET /notifications/preferences': {
        items: [
          {
            type: 'approval.requested',
            label: 'Someone asks for my approval',
            channels: ['IN_APP', 'EMAIL'],
            email: true,
            inApp: true,
            digest: false,
            mandatory: true,
          },
          {
            type: 'alert.low_stock',
            label: 'Stock is running low',
            channels: ['IN_APP', 'EMAIL'],
            email: true,
            inApp: true,
            digest: false,
            mandatory: false,
          },
        ],
      },
      'PUT /notifications/preferences': {},
    });
    renderAt('/notifications/preferences');
    const locked = await screen.findByLabelText('Someone asks for my approval: by email');
    expect(locked).toBeDisabled();
    expect(screen.getByText('Always on for your role')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Stock is running low: by email'));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
        type: 'alert.low_stock',
        email: false,
      }),
    );
  });
});

describe('reports', () => {
  const defs = {
    items: [
      {
        key: 'sales.daily',
        title: 'Sales by day',
        module: 'Sales',
        filters: ['period', 'store', 'groupBy'],
        groups: ['day', 'store'],
        defaultGroup: 'day',
      },
      {
        key: 'receivables.statement',
        title: 'Customer statement',
        module: 'Receivables',
        filters: ['customer'],
        groups: null,
        defaultGroup: null,
      },
    ],
  };
  it('lists the catalogue by area, finds a report, and opens it with the chosen period', async () => {
    const user = userEvent.setup();
    mockApi({
      'GET /auth/me': meOf('ADMIN'),
      'GET /locations': { items: [] },
      'GET /reports': defs,
      'GET /reports/home': {
        recentExports: [
          {
            id: 'a1',
            key: 'sales.daily',
            title: 'Sales by day',
            format: 'Excel',
            from: '2026-11-01',
            to: '2026-11-30',
            at: '2026-12-09T07:40:00.000Z',
          },
        ],
        weeklySummary: {
          when: 'Every Saturday at 18:00',
          at: '18:00',
          next: '2026-12-12',
          lastSentAt: null,
        },
      },
      'GET /reports/sales.daily': {
        key: 'sales.daily',
        title: 'Sales by day',
        columns: [{ key: 'label', label: 'Day', type: 'text' }],
        rows: [],
      },
    });
    renderAt('/reports');
    const nav = within(await screen.findByRole('navigation', { name: 'Report catalogue' }));
    expect(nav.getByRole('heading', { name: 'Sales' })).toBeInTheDocument();
    expect(nav.getByRole('heading', { name: 'Receivables' })).toBeInTheDocument();
    expect(await screen.findByText('Sat 18:00')).toBeInTheDocument();
    expect(screen.getByText('Next: 12 Dec 2026 · to Admin only')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Sales by day again' })).toHaveAttribute(
      'href',
      '/reports?key=sales.daily&from=2026-11-01&to=2026-11-30',
    );

    await user.type(screen.getByLabelText('Find a report'), 'statement');
    expect(nav.queryByRole('heading', { name: 'Sales' })).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText('Find a report'));

    await user.selectOptions(screen.getByLabelText('Period'), 'this-month');
    await user.click(nav.getByRole('button', { name: /Sales by day/ }));
    // the report opens on its own page, from the first of the month
    expect(await screen.findByRole('link', { name: /All reports/ })).toBeInTheDocument();
    expect(screen.getByLabelText('From')).toHaveValue(
      new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }).slice(0, 8) + '01',
    );
  });

  it('runs a report and formats money, quantities and totals', async () => {
    mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /locations': {
        items: [{ id: 'loc-cat', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' }],
      },
      'GET /reports': defs,
      'GET /reports/sales.daily': {
        key: 'sales.daily',
        title: 'Sales by day',
        from: '2026-10-24',
        to: '2026-11-22',
        columns: [
          { key: 'label', label: 'Day', type: 'text' },
          { key: 'sales', label: 'Sales', type: 'int' },
          { key: 'amount', label: 'Amount', type: 'money' },
        ],
        rows: [{ label: '2026-11-21', sales: 4, amount: '12500.50' }],
        totals: { label: 'Total', amount: '12500.50' },
      },
    });
    renderAt('/reports?key=sales.daily');
    const table = within(await screen.findByRole('table'));
    expect(await table.findByText('2026-11-21')).toBeInTheDocument();
    expect(table.getAllByText('₦12,500.50')).toHaveLength(2); // row and total
    expect(screen.getByRole('button', { name: /Download Excel/ })).toBeEnabled();
  });

  it('downloads the report as a PDF made by the server for this person', async () => {
    const open = vi.fn();
    vi.stubGlobal('open', open);
    const calls = mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /locations': { items: [] },
      'GET /reports': defs,
      'GET /reports/sales.daily': {
        key: 'sales.daily',
        title: 'Sales by day',
        columns: [{ key: 'label', label: 'Day', type: 'text' }],
        rows: [{ label: '2026-11-21' }],
      },
      'POST /reports/sales.daily/export.pdf': {
        id: 'd1',
        status: 'READY',
        url: 'https://files.example/report.pdf',
        error: null,
      },
    });
    renderAt('/reports?key=sales.daily');
    await screen.findByRole('table');
    await userEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    await waitFor(() =>
      expect(open).toHaveBeenCalledWith('https://files.example/report.pdf', '_blank', 'noopener'),
    );
    const post = calls.find((c) => c.path === '/reports/sales.daily/export.pdf')!;
    expect(post.method).toBe('POST');
    expect(post.body).toEqual({}); // no empty filters sent
  });

  it('asks for a customer before it runs a statement', async () => {
    const calls = mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /locations': { items: [] },
      'GET /reports': defs,
    });
    renderAt('/reports?key=sales.daily');
    await userEvent.selectOptions(await screen.findByLabelText('Report'), 'receivables.statement');
    expect(await screen.findByText('Choose a customer', { selector: 'p' })).toBeInTheDocument();
    expect(calls.some((c) => c.path.startsWith('/reports/receivables'))).toBe(false);
  });
});

describe('payment reminders', () => {
  const batch = {
    id: 'b1',
    status: 'DRAFT',
    createdAt: '2026-11-22T06:00:00.000Z',
    counts: { invoices: 2, email: 1, sms: 1, unreachable: 1 },
    items: [
      {
        invoiceId: 'i1',
        invoiceNumber: 'INV-000001',
        customerId: 'c1',
        customerName: 'Mrs Bello',
        kind: 'OVERDUE',
        balance: '20000.00',
        dueDate: '2026-11-01',
        channels: ['EMAIL', 'SMS'],
      },
      {
        invoiceId: 'i2',
        invoiceNumber: 'INV-000002',
        customerId: 'c2',
        customerName: 'Mr Ade',
        kind: 'DUE',
        balance: '5000.00',
        dueDate: '2026-11-25',
        channels: [],
      },
    ],
  };
  it('sends nothing until the Admin confirms, and says who cannot be reached', async () => {
    const calls = mockApi({
      'GET /auth/me': meOf('ADMIN'),
      'GET /approvals/pending-count': { count: 0 },
      'GET /reminders/drafts': { items: [batch] },
      'POST /reminders/batches/:id/approve': { ...batch, status: 'APPROVED' },
    });
    renderAt('/customers/reminders');
    expect(await screen.findByText('Nobody to contact')).toBeInTheDocument();
    expect(screen.getByText(/₦25,000.00 owed/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve and send' }));
    expect(calls.some((c) => c.path.endsWith('/approve'))).toBe(false); // the confirm dialog comes first
    const buttons = await screen.findAllByRole('button', { name: 'Approve and send' });
    await userEvent.click(buttons[buttons.length - 1]!);
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/reminders/batches/b1/approve')).toBe(true),
    );
  });

  it('hides approve from someone without the credit right', async () => {
    mockApi({
      'GET /auth/me': meOf('OPS_MANAGER', {
        abilityRules: [
          { action: 'read', subject: 'Invoice' },
          { action: 'read', subject: 'Customer' },
        ],
      }),
      'GET /approvals/pending-count': { count: 0 },
      'GET /reminders/drafts': { items: [batch] },
    });
    renderAt('/customers/reminders');
    expect(await screen.findByText('Nobody to contact')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve and send' })).not.toBeInTheDocument();
  });
});
