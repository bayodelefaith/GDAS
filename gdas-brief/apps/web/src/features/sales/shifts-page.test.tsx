import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => vi.unstubAllGlobals());

const shift = (over: Record<string, unknown> = {}) => ({
  id: 'sh1',
  locationId: 'loc-cat',
  userId: 'u2',
  status: 'PENDING_VARIANCE',
  openedAt: '2026-11-22T08:00:00.000Z',
  closedAt: '2026-11-22T17:00:00.000Z',
  openingFloat: '5000.00',
  countedCash: '14500.00',
  expectedCash: '15000.00',
  variance: '-500.00',
  varianceNote: null,
  ...over,
});
const base = {
  'GET /auth/me': meOf('OPS_MANAGER'),
  'GET /approvals/pending-count': { count: 0 },
  'GET /locations': {
    items: [{ id: 'loc-cat', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' }],
  },
};

describe('tills and day close', () => {
  it('says short or over in words and asks for a note before approving', async () => {
    const calls = mockApi({
      ...base,
      'GET /shifts': {
        items: [
          shift(),
          shift({
            id: 'sh2',
            status: 'OPEN',
            variance: null,
            countedCash: null,
            expectedCash: null,
          }),
        ],
      },
      'POST /shifts/:id/approve-variance': shift({ status: 'APPROVED' }),
    });
    renderAt('/sales/shifts');
    expect(await screen.findByText('Short ₦500.00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve count' }));
    await userEvent.type(await screen.findByLabelText('Note (required)'), 'Change given in error');
    const buttons = screen.getAllByRole('button', { name: 'Approve count' });
    await userEvent.click(buttons[buttons.length - 1]!);
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/shifts/sh1/approve-variance')?.body).toEqual({
        note: 'Change given in error',
      }),
    );
  });

  it('offers no approve or close buttons to an attendant', async () => {
    mockApi({
      ...base,
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /shifts': { items: [shift()] },
    });
    renderAt('/sales/shifts');
    expect(await screen.findByText('Short ₦500.00')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve count' })).not.toBeInTheDocument();
  });
});
