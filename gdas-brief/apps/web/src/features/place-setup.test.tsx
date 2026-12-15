import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => vi.unstubAllGlobals());

const base = {
  'GET /auth/me': meOf('ADMIN'),
  'GET /approvals/pending-count': { count: 0 },
  'GET /units': {
    items: [{ id: 'u-cat', code: 'CATHEDRAL', name: 'Cathedral store', type: 'STORE' }],
  },
  'GET /locations': {
    items: [
      {
        id: 'loc-cat',
        code: 'LOC-CAT',
        name: 'Cathedral store',
        type: 'STORE',
        isActive: true,
        unitId: 'u-cat',
        address: '1 Cathedral Road',
        phone: null,
      },
    ],
  },
};
const people = (role: string) => ({
  items: [
    { id: 'p1', name: role === 'FARM_MANAGER' ? 'Musa Bello' : 'Ada Obi', role, status: 'ACTIVE' },
    { id: 'p2', name: 'Gone Person', role, status: 'DEACTIVATED' },
  ],
  page: 1,
  pageSize: 200,
  total: 2,
});

describe('adding a store or farm (GDAS fix 7)', () => {
  it('adds a store with its attendant and copied reorder levels, then says what to do next', async () => {
    const calls = mockApi({
      ...base,
      'GET /users': people('STORE_ATTENDANT'),
      'POST /locations/setup': {
        location: { id: 'loc-ike', code: 'LOC-IKE', name: 'Ikeja store' },
        farm: null,
        staffAssigned: 1,
        reorderCopied: 12,
        receiptPrefix: 'IKE-R',
      },
    });
    renderAt('/settings/locations');
    expect(await screen.findByText('1 Cathedral Road')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Store name'), 'Ikeja store');
    await userEvent.type(screen.getByLabelText('Address'), '5 Allen Avenue');
    await userEvent.click(await screen.findByLabelText('Ada Obi'));
    expect(screen.queryByLabelText('Gone Person')).not.toBeInTheDocument(); // leavers are not offered
    await userEvent.selectOptions(screen.getByLabelText('Reorder levels'), 'loc-cat');
    expect(screen.queryByLabelText('Size (hectares)')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add store' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/locations/setup')?.body).toEqual({
        kind: 'STORE',
        name: 'Ikeja store',
        address: '5 Allen Avenue',
        staffUserIds: ['p1'],
        copyReorderFromLocationId: 'loc-cat',
      }),
    );
    expect(await screen.findByText(/Ikeja store is ready/)).toBeInTheDocument();
    expect(screen.getByText(/IKE-R-2026-000001/)).toBeInTheDocument();
    expect(screen.getByText('12 reorder levels copied.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'transfer' })).toHaveAttribute(
      'href',
      '/inventory/transfers/new',
    );
  });

  it('asks a farm for its size, water source and manager', async () => {
    const calls = mockApi({
      ...base,
      'GET /users': people('FARM_MANAGER'),
      'POST /locations/setup': {
        location: { id: 'loc-oyo', code: 'LOC-OYO', name: 'Oyo farm store' },
        farm: { id: 'f1' },
        staffAssigned: 1,
        reorderCopied: 0,
        receiptPrefix: null,
      },
    });
    renderAt('/settings/locations');
    await userEvent.click(await screen.findByRole('button', { name: 'A farm' }));
    await userEvent.type(screen.getByLabelText('Farm name'), 'Oyo farm');
    await userEvent.type(screen.getByLabelText('Size (hectares)'), '12.5');
    await userEvent.selectOptions(await screen.findByLabelText('Farm manager'), 'p1');
    expect(screen.queryByLabelText('Reorder levels')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add farm' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/locations/setup')?.body).toEqual({
        kind: 'FARM',
        name: 'Oyo farm',
        staffUserIds: [],
        sizeHa: '12.5',
        managerUserId: 'p1',
      }),
    );
    expect(await screen.findByRole('link', { name: 'add its plots' })).toHaveAttribute(
      'href',
      '/farms/plots',
    );
  });

  it('edits a place’s address for its receipts', async () => {
    const calls = mockApi({
      ...base,
      'GET /users': people('STORE_ATTENDANT'),
      'PATCH /locations/:id': {},
    });
    renderAt('/settings/locations');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const address = screen.getByLabelText('Address', { selector: '#e-address' });
    await userEvent.clear(address);
    await userEvent.type(address, '2 New Road');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
        name: 'Cathedral store',
        address: '2 New Road',
        phone: null,
      }),
    );
  });
});
