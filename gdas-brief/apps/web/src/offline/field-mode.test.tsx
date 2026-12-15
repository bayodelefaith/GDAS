import { QueryClient, dehydrate, onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSuccesses } from '@/lib/success';
import { apiError, meOf, mockApi, renderAt } from '@/test/mockApi';
import { resetOutbox } from './outbox';
import { setUpProfile } from './profile';
import { fieldStore, resetFieldStore } from './store';
import { resetSyncStatus } from './sync';

const page = (items: object[]) => ({ items, page: 1, pageSize: 25, total: items.length });
const task = {
  id: 't1',
  title: 'Weed the north block',
  type: 'WEED',
  dueDate: '2026-12-04',
  status: 'OPEN',
  overdue: false,
  farmName: 'Akure farm',
  assignedToName: null,
  sourceType: null,
  recurrence: null,
};
const farmer = meOf('FARM_MANAGER', { name: 'Musa Bello', locationIds: ['loc-akr'] });
const farmRoutes = {
  'GET /auth/me': farmer,
  'GET /farms': { items: [{ id: 'f1', name: 'Akure farm', locationId: 'loc-akr' }] },
  'GET /farm-tasks': page([task]),
};
const noSignal = () => {
  throw new TypeError('Failed to fetch');
};

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
  onlineManager.setOnline(online);
  window.dispatchEvent(new Event(online ? 'online' : 'offline'));
}

beforeEach(() => {
  resetFieldStore();
  resetOutbox();
  resetSyncStatus();
  clearSuccesses();
  setOnline(true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  setOnline(true);
});

describe('field mode: recording without signal (D37)', () => {
  it('keeps a finished task on the phone, then sends it once when the signal returns', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...farmRoutes,
      'POST /farm-tasks/t1/complete': { ...task, status: 'DONE' },
    });
    renderAt('/farms/tasks');
    const card = (
      await screen.findAllByRole('heading', { name: 'Weed the north block' })
    )[0]!.closest('article')!;

    act(() => setOnline(false));
    await user.click(within(card).getByRole('button', { name: 'Mark Weed the north block done' }));
    expect(await screen.findByText('Saved on this phone')).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/farm-tasks/t1/complete')).toBe(false);
    // The task says it is waiting, and cannot be marked done a second time.
    expect(within(card).getByText('Done · waiting to send')).toBeInTheDocument();
    expect(
      within(card).queryByRole('button', { name: 'Mark Weed the north block done' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: '1 waiting to send. Open field mode' }),
    ).toBeInTheDocument();

    act(() => setOnline(true));
    await waitFor(() =>
      expect(calls.filter((c) => c.path === '/farm-tasks/t1/complete')).toHaveLength(1),
    );
    const sent = calls.find((c) => c.path === '/farm-tasks/t1/complete')!;
    expect(sent.headers['X-Offline-Entry']).toMatch(/^[0-9a-f-]{16,}$/);
    expect(Date.parse(sent.headers['X-Offline-Recorded-At']!)).not.toBeNaN();
    expect(decodeURIComponent(sent.headers['X-Offline-Label']!)).toBe(
      'Task done: Weed the north block',
    );
    expect(sent.headers['X-Offline-Live']).toBeUndefined();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Field mode: everything is sent' }),
      ).toBeInTheDocument(),
    );
    expect(await fieldStore().all('outbox')).toHaveLength(0);
  });

  it('a save whose answer never comes back is kept, under the same id the live attempt used', async () => {
    const user = userEvent.setup();
    let answer: 'drop' | 'ok' = 'drop';
    const calls = mockApi({
      ...farmRoutes,
      'POST /farm-tasks/t1/complete': () => {
        if (answer === 'drop') throw new TypeError('Failed to fetch');
        return { ...task, status: 'DONE' };
      },
    });
    renderAt('/farms/tasks');
    const card = (
      await screen.findAllByRole('heading', { name: 'Weed the north block' })
    )[0]!.closest('article')!;
    await user.click(within(card).getByRole('button', { name: 'Mark Weed the north block done' }));
    expect(await screen.findByText('Saved on this phone')).toBeInTheDocument();
    const live = calls.find((c) => c.path === '/farm-tasks/t1/complete')!;
    const firstId = live.headers['X-Offline-Entry']!;
    expect(live.headers['X-Offline-Live']).toBe('1');

    answer = 'ok';
    await user.click(screen.getByRole('button', { name: '1 waiting to send. Open field mode' }));
    await user.click(await screen.findByRole('button', { name: /Send now/ }));
    await waitFor(() =>
      expect(calls.filter((c) => c.path === '/farm-tasks/t1/complete')).toHaveLength(2),
    );
    expect(
      calls.filter((c) => c.path === '/farm-tasks/t1/complete')[1]!.headers['X-Offline-Entry'],
    ).toBe(firstId);
  });

  it('shows what the server refused, and lets the person discard it', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...farmRoutes,
      'POST /farm-tasks/t1/complete': apiError(
        409,
        'INVALID_STATE',
        'This task is already dealt with.',
      ),
      'POST /offline-entries/:id/discard': { ok: true },
    });
    renderAt('/farms/tasks');
    const card = (
      await screen.findAllByRole('heading', { name: 'Weed the north block' })
    )[0]!.closest('article')!;
    act(() => setOnline(false));
    await user.click(within(card).getByRole('button', { name: 'Mark Weed the north block done' }));
    await screen.findByText('Saved on this phone');
    act(() => setOnline(true));

    const pill = await screen.findByRole('button', { name: '1 not saved. Open field mode' });
    await user.click(pill);
    const sheet = await screen.findByRole('dialog', { name: 'Field mode' });
    expect(
      within(sheet).getByText(/Not saved: This task is already dealt with\./),
    ).toBeInTheDocument();
    await user.click(
      within(sheet).getByRole('button', { name: 'Discard: Task done: Weed the north block' }),
    );
    const confirm = await screen.findByRole('dialog', { name: 'Discard this entry?' });
    await user.click(within(confirm).getByRole('button', { name: 'Discard' }));
    await waitFor(() =>
      expect(calls.some((c) => /^\/offline-entries\/.+\/discard$/.test(c.path))).toBe(true),
    );
    await waitFor(() => expect(within(sheet).queryByText(/Not saved:/)).not.toBeInTheDocument());
  });

  it('when the sign-in has ended, keeps the entries and asks to sign in again', async () => {
    const user = userEvent.setup();
    mockApi({
      ...farmRoutes,
      'POST /farm-tasks/t1/complete': apiError(
        401,
        'UNAUTHENTICATED',
        'Please sign in to continue.',
      ),
    });
    renderAt('/farms/tasks');
    const card = (
      await screen.findAllByRole('heading', { name: 'Weed the north block' })
    )[0]!.closest('article')!;
    act(() => setOnline(false));
    await user.click(within(card).getByRole('button', { name: 'Mark Weed the north block done' }));
    await screen.findByText('Saved on this phone');
    act(() => setOnline(true));
    await user.click(
      await screen.findByRole('button', { name: '1 waiting to send. Open field mode' }),
    );
    const sheet = await screen.findByRole('dialog', { name: 'Field mode' });
    expect(
      await within(sheet).findByText(
        'Your sign-in has ended. Sign in again to send what is waiting.',
      ),
    ).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Sign in again' })).toBeInTheDocument();
    expect(await fieldStore().all('outbox')).toHaveLength(1);
  });

  it('opens without signal with the field PIN, showing the pages saved on this phone', async () => {
    const user = userEvent.setup();
    await setUpProfile(farmer, '2468');
    const saved = new QueryClient();
    saved.setQueryData(['/farm-tasks', { status: 'OPEN', pageSize: 200 }], page([task]));
    saved.setQueryData(['/farm-tasks', { status: 'DONE', pageSize: 20 }], page([]));
    saved.setQueryData(['/farms', undefined], farmRoutes['GET /farms']);
    await fieldStore().put('kv', `cache:${farmer.id}`, {
      savedAt: new Date().toISOString(),
      state: dehydrate(saved),
    });

    setOnline(false);
    mockApi({
      'GET /auth/me': noSignal,
      'GET /farm-tasks': noSignal,
      'GET /farms': noSignal,
      'GET /notifications/unread-count': noSignal,
    });
    renderAt('/farms/tasks');
    expect(await screen.findByRole('heading', { name: 'No signal' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Field PIN'), '1111');
    await user.click(screen.getByRole('button', { name: 'Open GDAS' }));
    expect(await screen.findByText(/That PIN is not right\. 4 tries left\./)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Field PIN'), '2468');
    await user.click(screen.getByRole('button', { name: 'Open GDAS' }));
    expect(
      (await screen.findAllByRole('heading', { name: 'Weed the north block' })).length,
    ).toBeGreaterThan(0);
  });

  it('without a set-up phone, says GDAS cannot be reached instead of showing the sign-in page', async () => {
    setOnline(false);
    mockApi({ 'GET /auth/me': noSignal });
    renderAt('/farms/tasks');
    expect(
      await screen.findByRole('heading', { name: 'GDAS cannot be reached' }),
    ).toBeInTheDocument();
  });

  it('a store attendant is not offered field mode: without signal the save fails as before', async () => {
    mockApi({ 'GET /auth/me': meOf('STORE_ATTENDANT'), 'GET /dashboards/me': {} });
    renderAt('/');
    await screen.findByRole('button', { name: 'Account menu' });
    expect(
      screen.queryByRole('button', { name: /Field mode|waiting to send/ }),
    ).not.toBeInTheDocument();
  });

  it('getting a phone ready saves the PIN and downloads the farm pages', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...farmRoutes,
      'GET /crop-cycles': page([{ id: 'cy1' }]),
      'GET /crop-cycles/:id': { id: 'cy1' },
      'GET /crop-cycles/:id/transplanting': { items: [] },
      'GET /equipment': page([]),
      'GET /dashboards/me': {},
      'GET /expenses': page([]),
      'GET /expenses/categories': { items: [] },
      'GET /farm-crops': { items: [] },
      'GET /harvests': page([]),
      'GET /treatments': page([]),
      'GET /farm-sales': page([]),
      'GET /nursery-batches': page([]),
      'GET /soil-records': page([]),
      'GET /seed-lots': { items: [] },
      'GET /farms/:id/plots': page([]),
      'GET /farms/:id/attendance': { workers: [] },
    });
    renderAt('/farms/tasks');
    await user.click(await screen.findByRole('button', { name: 'Field mode: everything is sent' }));
    const sheet = await screen.findByRole('dialog', { name: 'Field mode' });
    await user.type(within(sheet).getByLabelText('Field PIN'), '2468');
    await user.type(within(sheet).getByLabelText('The PIN again'), '2468');
    await user.click(within(sheet).getByRole('button', { name: 'Get this phone ready' }));
    expect(await within(sheet).findByText(/This phone is ready\./)).toBeInTheDocument();
    for (const path of [
      '/crop-cycles/cy1',
      '/farms/f1/plots',
      '/farms/f1/attendance',
      '/seed-lots',
    ])
      expect(calls.some((c) => c.path === path)).toBe(true);
    const profile = await fieldStore().get<{ userId: string; pinHash: string }>('kv', 'profile');
    expect(profile?.userId).toBe(farmer.id);
    expect(profile?.pinHash).not.toContain('2468');
  });
});
