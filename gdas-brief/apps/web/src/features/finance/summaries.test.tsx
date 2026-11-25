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

describe('summaries', () => {
  it('lists what was sent, and says what "send now" did, including what was left for a till still open', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...admin,
      'GET /summaries/weekly': [
        {
          id: 'w1',
          from: '2026-11-18',
          to: '2026-11-24',
          dates: 6,
          sentAt: '2026-11-21T17:00:00Z',
        },
      ],
      'GET /summaries/month-end': [
        {
          id: 'p1',
          month: '2026-10',
          generatedAt: '2026-10-31T19:00:00Z',
          sentAt: '2026-10-31T19:00:00Z',
        },
      ],
      'POST /summaries/weekly/send-now': { status: 'SENT', deferred: ['2026-11-23'] },
    });
    renderAt('/finance/summaries');
    expect(await screen.findByText(/6 days/)).toBeInTheDocument();
    expect(screen.getByText('2026-10')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Excel' })).toHaveAttribute(
      'href',
      '/api/v1/summaries/month-end/2026-10/workbook',
    );
    await user.click(screen.getByRole('button', { name: 'Send it now' }));
    expect(await screen.findByText(/made and emailed to the Admin/)).toBeInTheDocument();
    expect(screen.getByText(/a till is still open: 23 Nov 2026/)).toBeInTheDocument();
    expect(
      calls.filter((c) => c.method === 'POST' && c.path === '/summaries/weekly/send-now'),
    ).toHaveLength(1);
  });

  it('makes the month-end pack for the chosen month', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...admin,
      'GET /summaries/weekly': [],
      'GET /summaries/month-end': [],
      'POST /summaries/month-end': { id: 'p2', month: '2026-11', emailed: 1 },
    });
    renderAt('/finance/summaries');
    await user.click(await screen.findByRole('button', { name: /Make and send the pack for/ }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/summaries/month-end')).toBe(
        true,
      ),
    );
    expect(
      calls.find((c) => c.method === 'POST' && c.path === '/summaries/month-end')?.body,
    ).toMatchObject({ month: expect.stringMatching(/^\d{4}-\d{2}$/) });
  });

  it('the Operations Manager has no Summaries tab', async () => {
    mockApi({
      ...ops,
      'GET /finance/revenue': {
        month: '2026-11',
        units: [],
        grid: { weeks: [], unitTotals: {}, grandTotal: '0.00' },
        cashCollected: { byUnit: {}, unattributed: '0.00', total: '0.00' },
      },
    });
    renderAt('/finance');
    await screen.findByRole('link', { name: 'Profit and loss' });
    expect(screen.queryByRole('link', { name: 'Summaries' })).not.toBeInTheDocument();
  });
});
