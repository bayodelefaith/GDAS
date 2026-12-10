import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { summarise } from '@/features/settings/JobsPage';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const admin = { 'GET /auth/me': meOf('ADMIN'), 'GET /approvals/pending-count': { count: 0 } };
const page = (items: object[]) => ({ items, page: 1, pageSize: 25, total: items.length });
const balance = { balance: 9999, currency: 'LOG', threshold: 1000, low: false, error: null };

const msg = (over: object = {}) => ({
  id: 'm1',
  channel: 'EMAIL',
  templateKey: 'po.send',
  to: ['orders@agro.example'],
  cc: ['admin@gdas.example'],
  toName: 'Agro Supplies Ltd',
  subject: 'Purchase order PO-2026-000001 from GDAS',
  status: 'DELIVERED',
  attempts: 1,
  lastError: null,
  sentAt: '2026-11-21T09:00:00Z',
  deliveredAt: '2026-11-21T09:00:05Z',
  createdAt: '2026-11-21T09:00:00Z',
  customer: null,
  vendor: { id: 'v1', name: 'Agro Supplies Ltd' },
  entityType: 'PurchaseOrder',
  entityId: 'po1',
  ...over,
});

describe('the message log', () => {
  it('lists every message with who it went to, its status and the reason if it failed', async () => {
    mockApi({
      ...admin,
      'GET /messages/sms-balance': balance,
      'GET /messages': page([
        msg(),
        msg({
          id: 'm2',
          channel: 'SMS',
          to: ['+2348031234567', '+2348039999999'],
          toName: null,
          subject: null,
          templateKey: 'po.send_notice',
          status: 'FAILED',
          lastError: 'The network did not deliver the SMS (rejected)',
          vendor: null,
        }),
      ]),
    });
    renderAt('/settings/messages');
    expect(await screen.findByRole('heading', { name: 'Message log' })).toBeInTheDocument();
    const mail = within(await screen.findByRole('row', { name: /Purchase order PO-2026-000001/ }));
    expect(mail.getByText('Agro Supplies Ltd · orders@agro.example')).toBeInTheDocument();
    expect(mail.getByText('Delivered')).toBeInTheDocument();
    const sms = within(screen.getByRole('row', { name: /Po send notice/ }));
    expect(sms.getByText('+2348031234567 +1')).toBeInTheDocument();
    expect(sms.getByText('Failed')).toBeInTheDocument();
    expect(sms.getByText('The network did not deliver the SMS (rejected)')).toBeInTheDocument();
  });

  it('sends the chosen filters to the server', async () => {
    const calls = mockApi({
      ...admin,
      'GET /messages/sms-balance': balance,
      'GET /messages': page([]),
    });
    renderAt('/settings/messages');
    await screen.findByText('No messages found');
    await userEvent.selectOptions(screen.getByLabelText('How'), 'SMS');
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'FAILED');
    await userEvent.type(screen.getByLabelText('Search messages'), 'bello');
    await waitFor(() => {
      const last = calls.filter((c) => c.path === '/messages').at(-1)!;
      expect(last).toBeDefined();
    });
    await screen.findByText('No messages found');
    // The fetch URL carries the filters; read the last request's query from the stub's own record.
    const fetchMock = fetch as unknown as { mock: { calls: [RequestInfo | URL][] } };
    const urls = fetchMock.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.includes('/messages?'));
    const last = new URL(urls.at(-1)!, 'http://localhost').searchParams;
    expect([last.get('channel'), last.get('status'), last.get('q')]).toEqual([
      'SMS',
      'FAILED',
      'bello',
    ]);
  });

  it('shows the text balance, and warns when it is low or cannot be read', async () => {
    mockApi({
      ...admin,
      'GET /messages/sms-balance': { ...balance, balance: 400, low: true },
      'GET /messages': page([]),
    });
    const { unmount } = renderAt('/settings/messages');
    const card = await screen.findByText('Text message balance');
    expect(card.parentElement).toHaveTextContent('400 LOG');
    expect(card.parentElement).toHaveTextContent('Low');
    unmount();
    vi.unstubAllGlobals();
    mockApi({
      ...admin,
      'GET /messages/sms-balance': {
        balance: null,
        currency: null,
        threshold: 1000,
        low: false,
        error: 'Termii is down',
      },
      'GET /messages': page([]),
    });
    renderAt('/settings/messages');
    expect(await screen.findByText('Could not be checked')).toBeInTheDocument();
    expect(screen.getByText('Termii is down')).toBeInTheDocument();
  });

  it('only Admin can open it: an Operations Manager is turned away', async () => {
    mockApi({ 'GET /auth/me': meOf('OPS_MANAGER'), 'GET /approvals/pending-count': { count: 0 } });
    renderAt('/settings/messages');
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Message log' })).not.toBeInTheDocument(),
    );
  });
});

describe('one message', () => {
  const detail = (over: object = {}) => ({
    ...msg(),
    body: 'Hello Agro Supplies Ltd,\n\nPlease find the order attached.',
    templateVersion: 2,
    providerMessageId: 'ses-1',
    attachments: [{ id: 'f1', name: 'PO-2026-000001.pdf', sizeBytes: 5000 }],
    resends: [],
    ...over,
  });

  it('shows the full text, recipients, attachments, and any earlier re-send', async () => {
    mockApi({
      ...admin,
      'GET /messages/m1': detail({
        to: ['orders@agro.example', 'sales@agro.example'],
        resends: [
          {
            at: '2026-11-22T08:00:00Z',
            reason: 'Vendor fixed their mailbox',
            by: 'u1',
            messageId: 'm5',
          },
        ],
      }),
    });
    renderAt('/settings/messages/m1');
    expect(await screen.findByText(/Please find the order attached\./)).toBeInTheDocument();
    expect(screen.getByText('orders@agro.example, sales@agro.example')).toBeInTheDocument();
    expect(screen.getByText('Attached: PO-2026-000001.pdf')).toBeInTheDocument();
    expect(screen.getByText(/Vendor fixed their mailbox/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See the new message' })).toHaveAttribute(
      'href',
      '/settings/messages/m5',
    );
  });

  it('send again needs a reason, says what will happen, and opens the new message', async () => {
    const calls = mockApi({
      ...admin,
      'GET /messages/m1': detail({ status: 'BOUNCED', lastError: 'Bounced: 550 no such user' }),
      'POST /messages/m1/resend': { id: 'm9' },
      'GET /messages/m9': detail({ id: 'm9', status: 'QUEUED' }),
    });
    renderAt('/settings/messages/m1');
    expect(await screen.findByRole('alert')).toHaveTextContent('Bounced: 550 no such user');
    await userEvent.click(screen.getByRole('button', { name: 'Send again' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(
      dialog.getByText(
        /The email goes to Agro Supplies Ltd · orders@agro.example with the same wording and attachments/,
      ),
    ).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Send again' }));
    expect(calls.some((c) => c.path === '/messages/m1/resend')).toBe(false); // no reason, nothing sent
    await userEvent.type(dialog.getByLabelText('Why? (required)'), 'Vendor fixed their mailbox');
    await userEvent.click(dialog.getByRole('button', { name: 'Send again' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/messages/m1/resend')?.body).toEqual({
        reason: 'Vendor fixed their mailbox',
      }),
    );
    await waitFor(() => expect(calls.some((c) => c.path === '/messages/m9')).toBe(true));
  });

  it('a message still waiting to go out cannot be sent again', async () => {
    mockApi({
      ...admin,
      'GET /messages/m1': detail({ status: 'QUEUED', sentAt: null, deliveredAt: null }),
    });
    renderAt('/settings/messages/m1');
    await screen.findByText(/Please find the order attached\./);
    expect(screen.queryByRole('button', { name: 'Send again' })).not.toBeInTheDocument();
  });
});

describe('background jobs', () => {
  const run = (over: object = {}) => ({
    id: 'r1',
    trigger: 'SCHEDULE',
    status: 'SUCCEEDED',
    queuedAt: '2026-11-23T05:00:00Z',
    startedAt: '2026-11-23T05:00:00Z',
    finishedAt: '2026-11-23T05:00:02Z',
    result: { checked: 40, fired: 2, resolved: 0, announced: { lowStock: 2, expiry: 0 } },
    error: null,
    ...over,
  });
  const job = (over: object = {}) => ({
    name: 'alerts-low-stock-scan',
    label: 'Low stock scan',
    description: 'Re-checks every reorder level and raises any low-stock alert that was missed.',
    when: 'Every morning at 06:00',
    pattern: '0 6 * * *',
    canRunNow: true,
    nextRunAt: '2026-11-24T05:00:00Z',
    failuresLast7Days: 0,
    lastRun: run(),
    ...over,
  });
  const status = {
    queues: [{ name: 'alerts', counts: { waiting: 0, active: 1, delayed: 2, failed: 3 } }],
  };

  it('shows what each job does, when it runs, when it runs next, and how its last run went', async () => {
    mockApi({
      ...admin,
      'GET /jobs/status': status,
      'GET /jobs': {
        items: [
          job(),
          job({
            name: 'purchasing-vendor-due-scan',
            label: 'Vendor payments due',
            failuresLast7Days: 2,
            lastRun: run({ status: 'FAILED', error: 'the mail system is down', result: null }),
          }),
          job({
            name: 'alerts-dispatch',
            label: 'Send stock alerts',
            canRunNow: false,
            lastRun: null,
            when: 'Every minute',
          }),
        ],
      },
    });
    renderAt('/settings/jobs');
    expect(await screen.findByText('Low stock scan')).toBeInTheDocument();
    expect(screen.getAllByText('Every morning at 06:00')).toHaveLength(2); // the first two jobs
    expect(
      screen.getByText(
        'Checked 40 · Fired 2 · Resolved 0 · Announced low stock 2 · Announced expiry 0',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('2 failed this week')).toBeInTheDocument();
    expect(screen.getByText('the mail system is down')).toBeInTheDocument();
    // Jobs that run by themselves cannot be started by hand.
    const dispatch = within(
      screen.getByText('Send stock alerts').closest('div[class*="leaf-card"]') as HTMLElement,
    );
    expect(dispatch.queryByRole('button', { name: 'Run now' })).not.toBeInTheDocument();
    expect(dispatch.getByText('It has not run yet.')).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /alerts 0 1 2 3/ })).toBeInTheDocument();
  });

  it('Run now asks first, then queues the job', async () => {
    const calls = mockApi({
      ...admin,
      'GET /jobs/status': status,
      'GET /jobs': { items: [job()] },
      'POST /jobs/alerts-low-stock-scan/run': run({
        id: 'r2',
        status: 'QUEUED',
        trigger: 'MANUAL',
      }),
    });
    renderAt('/settings/jobs');
    await userEvent.click(await screen.findByRole('button', { name: 'Run now' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/safe to run again/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await userEvent.click(dialog.getByRole('button', { name: 'Run now' }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === 'POST' && c.path === '/jobs/alerts-low-stock-scan/run'),
      ).toBe(true),
    );
  });

  it('a job that is queued or running cannot be run again', async () => {
    mockApi({
      ...admin,
      'GET /jobs/status': status,
      'GET /jobs': {
        items: [job({ lastRun: run({ status: 'RUNNING', finishedAt: null, result: null }) })],
      },
    });
    renderAt('/settings/jobs');
    expect(await screen.findByRole('button', { name: 'Run now' })).toBeDisabled();
  });

  it('opens the history of one job', async () => {
    mockApi({
      ...admin,
      'GET /jobs/status': status,
      'GET /jobs': { items: [job()] },
      'GET /jobs/alerts-low-stock-scan/runs': {
        items: [
          run(),
          run({
            id: 'r0',
            trigger: 'MANUAL',
            status: 'FAILED',
            error: 'the batch table is locked',
            result: null,
          }),
        ],
        page: 1,
        pageSize: 10,
        total: 2,
      },
    });
    renderAt('/settings/jobs');
    await userEvent.click(await screen.findByRole('button', { name: 'History' }));
    expect(await screen.findByText('the batch table is locked')).toBeInTheDocument();
    expect(screen.getByText('Run by hand')).toBeInTheDocument();
    expect(screen.getAllByText('Scheduled').length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: 'Hide history' }));
    expect(screen.queryByText('the batch table is locked')).not.toBeInTheDocument();
  });

  it('summarises a run’s result in plain words', () => {
    expect(summarise({ fired: 2, resolved: 0 })).toBe('Fired 2 · Resolved 0');
    expect(summarise({ announced: { lowStock: 2 } })).toBe('Announced low stock 2');
    expect(summarise(null)).toBe('');
    expect(summarise({ error: 'x' })).toBe('');
  });
});

describe('the settings hub', () => {
  it('opens Settings on your own account and security', async () => {
    mockApi({ ...admin, 'GET /auth/sessions': { items: [] } });
    renderAt('/settings');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Account and security' }),
    ).toBeInTheDocument();
  });

  it('links to the message log and the background jobs', async () => {
    mockApi({ ...admin });
    renderAt('/settings/overview');
    const hub = within(await screen.findByRole('list', { name: 'Settings areas' }));
    expect(hub.getByRole('link', { name: /Message log/ })).toHaveAttribute(
      'href',
      '/settings/messages',
    );
    expect(hub.getByRole('link', { name: /Background jobs/ })).toHaveAttribute(
      'href',
      '/settings/jobs',
    );
  });
});
