import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentButton } from '@/features/common/DocumentButton';
import { apiError, meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const locations = {
  'GET /locations': {
    items: [
      { id: 'loc-cat', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' },
      { id: 'loc-akr', code: 'LOC-AKR', name: 'Akure farm', type: 'FARM' },
    ],
  },
};
const admin = {
  'GET /auth/me': meOf('ADMIN'),
  'GET /approvals/pending-count': { count: 0 },
  ...locations,
};

describe('edit a user', () => {
  const row = {
    id: 'u9',
    name: 'Ngozi Eze',
    email: 'ngozi@example.com',
    phone: null,
    role: 'STORE_ATTENDANT',
    status: 'ACTIVE',
    totpEnabled: false,
    lastLoginAt: null,
    locationIds: ['loc-cat'],
    version: 3,
  };
  const full = { ...row, isAdvisor: false, discountLimitPct: null };
  const routes = {
    ...admin,
    'GET /users': { items: [row], page: 1, pageSize: 25, total: 1 },
    'GET /users/u9': full,
  };

  it('needs a reason before a role change, then sends the version and the new stores', async () => {
    const calls = mockApi({
      ...routes,
      'PATCH /users/u9': full,
      'PUT /users/u9/locations': full,
    });
    renderAt('/settings/users');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const form = within(await screen.findByRole('region', { name: 'Edit Ngozi Eze' }));
    await userEvent.selectOptions(form.getByLabelText('Role'), 'FARM_MANAGER');
    expect(form.getByText(/signs this person out everywhere/)).toBeInTheDocument();
    await userEvent.click(form.getByLabelText('Akure farm'));
    const save = form.getByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled(); // a role change needs a reason
    await userEvent.type(form.getByLabelText('Reason for the change'), 'Moved to the farm');
    await userEvent.click(save);
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
        version: 3,
        role: 'FARM_MANAGER',
        reason: 'Moved to the farm',
      }),
    );
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ locationIds: ['loc-akr'] }),
    );
  });

  it('a plain name change needs no reason and does not warn about signing out', async () => {
    mockApi({ ...routes, 'PATCH /users/u9': full, 'PUT /users/u9/locations': full });
    renderAt('/settings/users');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const form = within(await screen.findByRole('region', { name: 'Edit Ngozi Eze' }));
    expect(form.getByText(/does not sign anyone out/)).toBeInTheDocument();
    await userEvent.type(form.getByLabelText('Full name'), ' Jr');
    expect(form.getByRole('button', { name: 'Save changes' })).toBeEnabled();
  });

  it('shows the server’s refusal, for example a stale version', async () => {
    mockApi({
      ...routes,
      'PATCH /users/u9': apiError(409, 'VERSION_CONFLICT', 'Someone else changed this user.'),
    });
    renderAt('/settings/users');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const form = within(await screen.findByRole('region', { name: 'Edit Ngozi Eze' }));
    await userEvent.type(form.getByLabelText('Full name'), 'x');
    await userEvent.click(form.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Someone else changed this user.')).toBeInTheDocument();
  });
});

describe('sign-in history', () => {
  const events = [
    {
      id: 'e1',
      at: '2026-11-22T09:00:00.000Z',
      ip: '10.0.0.4',
      userAgent: 'Chrome',
      success: true,
      reason: null,
      identifier: 'x',
    },
    {
      id: 'e2',
      at: '2026-11-22T08:00:00.000Z',
      ip: '10.0.0.9',
      userAgent: 'Firefox',
      success: false,
      reason: 'BAD_PASSWORD',
      identifier: 'x',
    },
  ];
  it('shows failed attempts in words, for your own account', async () => {
    mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /auth/login-history': { items: events },
    });
    renderAt('/profile/history');
    expect(await screen.findByText('Signed in')).toBeInTheDocument();
    expect(screen.getByText('Failed')).toBeInTheDocument();
    expect(screen.getByText('Bad password')).toBeInTheDocument();
  });
  it('lets the Admin read someone else’s', async () => {
    const calls = mockApi({ ...admin, 'GET /auth/login-history': { items: events } });
    renderAt('/settings/users/u9/history');
    await screen.findByText('Signed in');
    expect(calls.find((c) => c.path === '/auth/login-history')).toBeDefined();
  });
});

describe('categories', () => {
  const cats = {
    items: [
      { id: 'c1', name: 'Seeds', kind: 'SEED', isActive: true },
      { id: 'c2', name: 'Old stuff', kind: 'OTHER', isActive: false },
    ],
  };
  it('adds, renames and switches a category off or on', async () => {
    const calls = mockApi({
      ...admin,
      'GET /categories': cats,
      'POST /categories': cats.items[0],
      'PATCH /categories/:id': cats.items[0],
    });
    renderAt('/settings/categories');
    await userEvent.type(await screen.findByLabelText('New category'), 'Tools');
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'EQUIPMENT');
    await userEvent.click(screen.getByRole('button', { name: 'Add category' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST' && c.path === '/categories')?.body).toEqual({
        name: 'Tools',
        kind: 'EQUIPMENT',
      }),
    );
    await userEvent.click(screen.getAllByRole('button', { name: 'Rename' })[0]!);
    const box = screen.getByLabelText('New name for Seeds');
    await userEvent.clear(box);
    await userEvent.type(box, 'Seeds and seedlings');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/categories/c1')?.body).toEqual({
        name: 'Seeds and seedlings',
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Switch on' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/categories/c2')?.body).toEqual({ isActive: true }),
    );
  });
});

describe('message templates', () => {
  const tpl = {
    key: 'sale.receipt',
    channel: 'EMAIL',
    subject: 'Receipt {{number}}',
    body: 'Thank you {{customerName}}.',
    version: 2,
    versions: 2,
    updatedAt: '2026-11-20T10:00:00.000Z',
  };
  it('previews, refuses wording the server rejects, and saves against the version it started from', async () => {
    let refuse = true;
    const calls = mockApi({
      ...admin,
      'GET /notification-templates': { items: [tpl] },
      'POST /notification-templates/:key/preview': () =>
        refuse
          ? apiError(400, 'VALIDATION_FAILED', 'This message cannot show "unitCost". Remove it.')
          : { subject: 'Receipt RC-000123', body: 'Thank you Mrs Bello.' },
      'PUT /notification-templates/:key': { key: 'sale.receipt', channel: 'EMAIL', version: 3 },
    });
    renderAt('/settings/templates');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit sale.receipt' }));
    const editor = within(await screen.findByRole('region', { name: 'Edit sale.receipt' }));
    const body = editor.getByLabelText('Message');
    await userEvent.clear(body);
    await userEvent.type(body, 'Cost {{{{unitCost}}');
    await userEvent.click(editor.getByRole('button', { name: 'Preview with an example' }));
    expect(await editor.findByText(/cannot show "unitCost"/)).toBeInTheDocument();

    refuse = false;
    await userEvent.clear(body);
    await userEvent.type(body, 'Thank you {{{{customerName}}, come again.');
    await userEvent.click(editor.getByRole('button', { name: 'Preview with an example' }));
    expect(await editor.findByLabelText('Preview')).toHaveTextContent('Thank you Mrs Bello.');
    const save = editor.getByRole('button', { name: 'Save as a new version' });
    expect(save).toBeDisabled(); // a reason is needed
    await userEvent.type(editor.getByLabelText('Why you are changing it'), 'Friendlier');
    await userEvent.click(save);
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({
        channel: 'EMAIL',
        basedOnVersion: 2,
        reason: 'Friendlier',
        body: 'Thank you {{customerName}}, come again.',
      }),
    );
  });
});

describe('till quick picks (settings)', () => {
  const item = (id: string, name: string) => ({ id, name, sellingPrice: '700.00' });
  it('adds, orders and saves the grid for a store, and caps it', async () => {
    const calls = mockApi({
      ...admin,
      'GET /pos/favourites': { items: [item('p1', 'Maize'), item('p2', 'Rice')] },
      'GET /products/lookup': { items: [item('p3', 'Beans'), item('p1', 'Maize')] },
      'PUT /pos/favourites': { items: [] },
    });
    renderAt('/settings/favourites');
    await screen.findByRole('option', { name: 'Cathedral store' }); // the store list loads first
    await userEvent.selectOptions(screen.getByLabelText('Store'), 'loc-cat');
    expect(await screen.findByText('On the till (2 of 24)')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Find a product to add'), 'bea');
    expect(await screen.findByRole('button', { name: 'Add Beans' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Add Maize' })).toBeDisabled(); // already chosen
    await userEvent.click(screen.getByRole('button', { name: 'Add Beans' }));
    await userEvent.click(screen.getByRole('button', { name: 'Move Beans up' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove Rice' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save quick picks' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
        locationId: 'loc-cat',
        productIds: ['p1', 'p3'],
      }),
    );
  });
});

describe('PDF button', () => {
  it('asks for the PDF, waits until it is ready, then opens it', async () => {
    let polls = 0;
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    mockApi({
      'POST /documents': { id: 'd1', status: 'QUEUED', url: null, error: null },
      'GET /documents/d1': () => {
        polls += 1;
        return polls < 2
          ? { id: 'd1', status: 'RENDERING', url: null, error: null }
          : { id: 'd1', status: 'READY', url: 'https://files.example/inv.pdf', error: null };
      },
    });
    render(
      <DocumentButton kind="INVOICE" entityId="i1" pollMs={1}>
        Invoice PDF
      </DocumentButton>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Invoice PDF' }));
    await waitFor(() =>
      expect(open).toHaveBeenCalledWith('https://files.example/inv.pdf', '_blank', 'noopener'),
    );
    expect(polls).toBeGreaterThanOrEqual(2);
  });

  it('says so when the PDF could not be made', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    mockApi({
      'POST /documents': {
        id: 'd2',
        status: 'FAILED',
        url: null,
        error: 'The document could not be made. Try again, or tell the Admin.',
      },
    });
    render(<DocumentButton kind="STATEMENT" entityId="c1" pollMs={1} />);
    await userEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be made');
    expect(open).not.toHaveBeenCalled();
  });

  it('offers invoice and statement PDFs to a manager', async () => {
    mockApi({
      'GET /auth/me': meOf('OPS_MANAGER'),
      'GET /approvals/pending-count': { count: 0 },
      'GET /customers/c1/statement': {
        customer: { id: 'c1', name: 'Mrs Bello' },
        openingBalance: '0.00',
        lines: [],
        closingBalance: '0.00',
      },
    });
    renderAt('/customers/c1/statement');
    expect(await screen.findByRole('button', { name: /Download PDF/ })).toBeInTheDocument();
  });
});
