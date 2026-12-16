import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { businessDate } from '@gdas/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const as = (role: Parameters<typeof meOf>[0]) => ({
  'GET /auth/me': meOf(role),
  'GET /approvals/pending-count': { count: 0 },
});

const sales = {
  sales: 3,
  revenue: '9000.00',
  discounts: '0.00',
  returns: '0.00',
  netRevenue: '9000.00',
  byMethod: { CASH: '9000.00', TRANSFER: '0.00', CARD: '0.00', CREDIT: '0.00' },
  previousNetRevenue: '0.00',
  changePct: null,
};

const dashboard = (over: Record<string, unknown> = {}) => ({
  role: 'OPS_MANAGER',
  title: 'Operations dashboard',
  placeholder: false,
  tiles: [],
  attention: [],
  range: { from: '2026-12-16', to: '2026-12-16', prevFrom: '2026-12-15', prevTo: '2026-12-15' },
  preference: { hidden: [], order: [] },
  updatedAt: '2026-12-16T09:00:00Z',
  sections: { sales, ...over },
});

describe('choosing your own dates (Admin and Operations Manager)', () => {
  it('asks the server for the dates chosen', async () => {
    const user = userEvent.setup();
    const asked: URLSearchParams[] = [];
    mockApi({
      ...as('OPS_MANAGER'),
      'GET /dashboards/me': ({ url }: { url: URL }) => {
        asked.push(url.searchParams);
        return dashboard();
      },
    });
    renderAt('/');
    await user.click(await screen.findByRole('button', { name: 'Dates' }));
    const from = screen.getByLabelText('From');
    await user.clear(from);
    await user.type(from, '2026-12-01');
    const to = screen.getByLabelText('To');
    await user.clear(to);
    await user.type(to, '2026-12-10');
    await user.click(screen.getByRole('button', { name: 'Show these dates' }));
    await waitFor(() => expect(asked.some((q) => q.get('period') === 'custom')).toBe(true));
    const q = asked.find((x) => x.get('period') === 'custom')!;
    expect(q.get('from')).toBe('2026-12-01');
    expect(q.get('to')).toBe('2026-12-10');
    // The period switch now names the dates instead of "Dates".
    expect(
      await screen.findByRole('button', { name: /Your dates: 1 Dec – 10 Dec/ }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('says what is wrong with the dates, in words', async () => {
    const user = userEvent.setup();
    mockApi({ ...as('ADMIN'), 'GET /dashboards/me': dashboard() });
    renderAt('/');
    await user.click(await screen.findByRole('button', { name: 'Dates' }));
    const from = screen.getByLabelText('From');
    await user.clear(from);
    await user.type(from, businessDate());
    const to = screen.getByLabelText('To');
    await user.clear(to);
    await user.type(to, '2020-01-01');
    await user.click(screen.getByRole('button', { name: 'Show these dates' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The end date cannot be before the start date.',
    );
  });

  it('is not offered to a store attendant, and neither is the export', async () => {
    mockApi({ ...as('STORE_ATTENDANT'), 'GET /dashboards/me': dashboard() });
    renderAt('/');
    expect(await screen.findByRole('button', { name: 'Today' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dates' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Export/ })).not.toBeInTheDocument();
  });
});

describe('exporting the dashboard', () => {
  it('downloads the workbook for the same period and place', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }),
    );
    const calls = mockApi({
      ...as('ADMIN'),
      'GET /dashboards/me': dashboard(),
      'GET /dashboards/me/export.xlsx': {},
    });
    renderAt('/');
    await user.click(await screen.findByRole('button', { name: 'This week' }));
    await user.click(screen.getByRole('button', { name: /Export/ }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/dashboards/me/export.xlsx')).toBe(true),
    );
    const call = calls.find((c) => c.path === '/dashboards/me/export.xlsx')!;
    expect(call.search).toContain('period=week');
  });
});

describe('back to the usual layout', () => {
  it('shows every card again in the usual order, and keeps it on Save', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...as('ADMIN'),
      'GET /dashboards/me': {
        ...dashboard({
          shifts: { open: 2, waitingForApproval: 0 },
          advisory: { followUpsDueThisWeek: 0, followUpsOverdue: 0 },
        }),
        preference: { hidden: ['advisory'], order: ['myShift', 'sales'] },
      },
      'PUT /dashboards/preferences': { hidden: [], order: [] },
    });
    renderAt('/');
    await user.click(await screen.findByRole('button', { name: 'Customise' }));
    await user.click(screen.getByRole('button', { name: /Back to the usual layout/ }));
    expect(screen.getByRole('checkbox', { name: 'Advisory' })).toBeChecked();
    expect(screen.getByRole('button', { name: /Back to the usual layout/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'PUT' && c.path === '/dashboards/preferences')).toBe(
        true,
      ),
    );
    const put = calls.find((c) => c.method === 'PUT' && c.path === '/dashboards/preferences');
    expect(put?.body).toEqual({ hidden: [], order: ['sales', 'advisory', 'myShift'] });
  });
});

describe('short cards do not stretch', () => {
  it("puts a manager's one-line Tills under Advisory, in the same column", async () => {
    mockApi({
      ...as('ADMIN'),
      'GET /dashboards/me': dashboard({
        shifts: { open: 2, waitingForApproval: 0 },
        advisory: { followUpsDueThisWeek: 0, followUpsOverdue: 0 },
      }),
    });
    renderAt('/');
    const tills = await screen.findByRole('heading', { name: 'Tills' });
    const advisory = screen.getByRole('heading', { name: 'Advisory' });
    const column = (el: HTMLElement) => el.closest('section')?.parentElement;
    expect(column(tills)).toBe(column(advisory));
    expect(column(tills)?.className).toContain('content-start');
  });
});
