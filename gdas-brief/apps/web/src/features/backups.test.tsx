import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => vi.unstubAllGlobals());

const point = {
  id: 'b1',
  kind: 'MANUAL',
  label: 'Before go-live',
  status: 'READY',
  sizeBytes: 204800,
  rowCount: 1520,
  createdAt: '2026-12-03T09:15:00.000Z',
  createdByName: 'Ada Admin',
  error: null,
  restorable: true,
};
const base = {
  'GET /auth/me': meOf('ADMIN'),
  'GET /approvals/pending-count': { count: 0 },
  'GET /system/backups': { items: [point] },
  'GET /system/operations': { items: [] },
  'GET /system/exports': { items: [] },
  'GET /units': {
    items: [
      { id: 'u-oda', name: 'Oda store', type: 'STORE' },
      { id: 'u-ho', name: 'Head office', type: 'HEAD_OFFICE' },
    ],
  },
};
const preview = (inTransit: { id: string; number: string }[] = []) => ({
  unit: { id: 'u-oda', name: 'Oda store', type: 'STORE' },
  locations: [{ id: 'l1', name: 'Oda store', type: 'STORE', products: 3, value: '125000.00' }],
  inTransit,
  willCancel: { transfers: 1, counts: 0, adjustments: 0 },
});

describe('download everything (Admin)', () => {
  const made = {
    id: 'x1',
    status: 'READY',
    sizeBytes: 5_242_880,
    rowCount: 12_345,
    fileCount: 87,
    missingFiles: 0,
    error: null,
    requestedByName: 'Ada Admin',
    createdAt: '2027-01-02T09:00:00.000Z',
    expiresAt: '2027-01-03T09:01:00.000Z',
    available: true,
  };

  it('warns what is in the Zip before it is made', async () => {
    const calls = mockApi({ ...base, 'POST /system/exports': { id: 'x1', status: 'PENDING' } });
    renderAt('/settings/backups');
    await userEvent.click(await screen.findByRole('button', { name: 'Make the Zip' }));
    const ask = within(screen.getByRole('dialog', { name: 'Make a Zip of everything?' }));
    expect(ask.getByText(/salaries/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await userEvent.click(ask.getByRole('button', { name: 'Make the Zip' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/system/exports')).toBe(true),
    );
  });

  it('says what is in a finished Zip and when it goes, and fetches it', async () => {
    const calls = mockApi({
      ...base,
      'GET /system/exports': { items: [made] },
      'POST /system/exports/x1/download': { url: '#zip', expiresInSeconds: 300 },
    });
    renderAt('/settings/backups');
    expect(await screen.findByText(/12,345 records, 87 files, 5.0 MB/)).toBeInTheDocument();
    expect(screen.getByText(/It is deleted from the system 3 Jan 2027/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Download the Zip' }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/system/exports/x1/download')).toBe(true),
    );
  });

  it('a Zip that could not be made says why, and can be asked for again', async () => {
    mockApi({
      ...base,
      'GET /system/exports': {
        items: [{ ...made, status: 'FAILED', available: false, error: 'Storage is not set up' }],
      },
    });
    renderAt('/settings/backups');
    expect(await screen.findByText(/Storage is not set up/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Make the Zip' })).toBeEnabled();
  });
});

describe('backups and reset (Admin)', () => {
  it('lists restore points with their date, and makes one by hand', async () => {
    const calls = mockApi({ ...base, 'POST /system/backups': { id: 'b2', status: 'PENDING' } });
    renderAt('/settings/backups');
    const row = (await screen.findByText('Before go-live')).closest('tr')!;
    expect(within(row).getByText(/3 Dec 2026/)).toBeInTheDocument();
    expect(within(row).getByText('Ready')).toBeInTheDocument();
    expect(within(row).getByText('1,520 records')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Name (optional)'), 'Month end');
    await userEvent.click(screen.getByRole('button', { name: 'Make a restore point now' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST' && c.path === '/system/backups')?.body).toEqual({
        label: 'Month end',
      }),
    );
  });

  it('asks for a reason, then restores after the 24-hour wait', async () => {
    const calls = mockApi({ ...base, 'POST /system/operations': { id: 'o1' } });
    renderAt('/settings/backups');
    await userEvent.click(await screen.findByRole('button', { name: 'Restore…' }));
    await userEvent.type(
      screen.getByLabelText('Why?', { selector: '#r-reason' }),
      'Undo the test week',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Restore in 24 hours' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.method === 'POST' && c.path === '/system/operations')?.body,
      ).toEqual({
        kind: 'RESTORE',
        backupId: 'b1',
        reason: 'Undo the test week',
      }),
    );
  });

  it('will not reset a place while stock is on its way, and offers only real places', async () => {
    mockApi({
      ...base,
      'GET /system/places/:id/reset': preview([{ id: 't1', number: 'TRF-2026-000009' }]),
    });
    renderAt('/settings/backups');
    const select = await screen.findByLabelText('Place');
    await waitFor(() => expect(within(select).getByText('Oda store')).toBeInTheDocument());
    expect(within(select).queryByText('Head office')).not.toBeInTheDocument();
    await userEvent.selectOptions(select, 'u-oda');
    expect(await screen.findByText(/worth ₦125,000.00 at cost/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'TRF-2026-000009' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Why?', { selector: '#p-reason' }), 'Start again');
    expect(screen.getByRole('button', { name: 'Reset Oda store' })).toBeDisabled();
  });

  it('resets a place to zero stock and says what it did', async () => {
    const calls = mockApi({
      ...base,
      'GET /system/places/:id/reset': preview(),
      'POST /system/places/:id/reset': {
        unit: { name: 'Oda store' },
        adjustments: [{ location: 'Oda store', number: 'ADJ-2026-000044', lines: 3 }],
        cancelled: { transfers: 1, counts: 0, adjustments: 0 },
      },
    });
    renderAt('/settings/backups');
    const select = await screen.findByLabelText('Place');
    await waitFor(() => expect(within(select).getByText('Oda store')).toBeInTheDocument());
    await userEvent.selectOptions(select, 'u-oda');
    await screen.findByText(/Will close 1 transfer/);
    await userEvent.type(screen.getByLabelText('Why?', { selector: '#p-reason' }), 'Start again');
    await userEvent.click(screen.getByRole('button', { name: 'Reset Oda store' }));
    await userEvent.click(screen.getByRole('button', { name: 'Reset now' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.method === 'POST' && c.path === '/system/places/u-oda/reset')?.body,
      ).toEqual({
        reason: 'Start again',
      }),
    );
    expect(await screen.findByText(/Oda store now has no stock/)).toBeInTheDocument();
    expect(screen.getByText(/ADJ-2026-000044/)).toBeInTheDocument();
  });

  it('schedules a reset of all data, then shows it waiting with Cancel', async () => {
    const calls = mockApi({ ...base, 'POST /system/operations': { id: 'o1' } });
    renderAt('/settings/backups');
    const go = await screen.findByRole('button', { name: 'Reset all data in 24 hours' });
    expect(go).toBeDisabled();
    await userEvent.type(
      screen.getByLabelText('Why?', { selector: '#a-reason' }),
      'Clear the test data',
    );
    await userEvent.click(go);
    await userEvent.click(screen.getByRole('button', { name: 'Yes, reset in 24 hours' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.method === 'POST' && c.path === '/system/operations')?.body,
      ).toEqual({
        kind: 'RESET_ALL',
        reason: 'Clear the test data',
      }),
    );
  });

  it('shows a waiting reset at the top, and any Admin can cancel it', async () => {
    const calls = mockApi({
      ...base,
      'GET /system/operations': {
        items: [
          {
            id: 'o1',
            kind: 'RESET_ALL',
            status: 'SCHEDULED',
            reason: 'Clear the test data',
            runAt: new Date(Date.now() + 23 * 3_600_000).toISOString(),
            requestedByName: 'Ada Admin',
            cancelledByName: null,
            finishedAt: null,
            error: null,
            backupPoint: null,
          },
        ],
      },
      'POST /system/operations/:id/cancel': { id: 'o1', status: 'CANCELLED' },
    });
    renderAt('/settings/backups');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/All data will be reset/);
    expect(alert).toHaveTextContent(/in 23 hours/);
    expect(screen.getByRole('button', { name: 'Reset all data in 24 hours' })).toBeDisabled();
    await userEvent.click(within(alert).getByRole('button', { name: 'Cancel it' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel it' }),
    );
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/system/operations/o1/cancel')).toBe(true),
    );
  });
});
