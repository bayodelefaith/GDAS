import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => vi.unstubAllGlobals());

const sessions = {
  items: [
    {
      ref: 'aaaaaaaaaaaaaaaa',
      current: true,
      device: 'Chrome · Windows',
      ip: '102.89.1.4',
      signedInAt: '2026-12-10T06:00:00.000Z',
      lastSeenAt: new Date().toISOString(),
    },
    {
      ref: 'bbbbbbbbbbbbbbbb',
      current: false,
      device: 'Safari · iPhone',
      ip: '102.89.7.7',
      signedInAt: '2026-12-08T06:00:00.000Z',
      lastSeenAt: '2026-12-09T17:12:00.000Z',
    },
  ],
};

describe('account and security', () => {
  it('shows each setting as a row, and signs out another device', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT', { twoFactorOn: false }),
      'GET /auth/sessions': sessions,
      'POST /auth/sessions/bbbbbbbbbbbbbbbb/sign-out': { ok: true },
    });
    renderAt('/profile');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Account and security' }),
    ).toBeInTheDocument();
    for (const name of ['Email address', 'Password', 'Two-step verification', 'POS PIN'])
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    // two-step is switched off for everyone (D38), and it says so
    expect(screen.getByText(/Switched off for everyone/)).toBeInTheDocument();

    const devices = within(await screen.findByRole('list', { name: 'Signed-in devices' }));
    expect(devices.getByText('This device')).toBeInTheDocument();
    expect(devices.getByText('Safari · iPhone')).toBeInTheDocument();
    // this device has no sign-out button of its own
    expect(devices.getAllByRole('button')).toHaveLength(1);
    await user.click(devices.getByRole('button', { name: /Sign out Safari · iPhone/ }));
    expect(
      calls.some(
        (c) => c.method === 'POST' && c.path === '/auth/sessions/bbbbbbbbbbbbbbbb/sign-out',
      ),
    ).toBe(true);
  });

  it('asks before signing out every other device', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /auth/sessions': sessions,
      'POST /auth/sessions/sign-out-others': { signedOut: 1 },
    });
    renderAt('/profile');
    await user.click(await screen.findByRole('button', { name: 'Sign out other devices' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/1 device will need your password again/)).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/auth/sessions/sign-out-others')).toBe(false);
    await user.click(dialog.getByRole('button', { name: 'Sign out other devices' }));
    expect(await screen.findByText('Signed out 1 other device.')).toBeInTheDocument();
  });

  it('opens the password form in place, and shows sign-ins and alerts on their tabs', async () => {
    const user = userEvent.setup();
    mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /auth/sessions': { items: [] },
      'GET /auth/login-history': {
        items: [
          {
            id: 'e1',
            at: '2026-12-09T08:00:00.000Z',
            ip: '102.89.1.4',
            userAgent: null,
            success: false,
            reason: 'BAD_PASSWORD',
          },
        ],
      },
      'GET /notifications/preferences': {
        items: [
          {
            type: 'stock.low',
            label: 'Low stock',
            channels: ['IN_APP', 'EMAIL'],
            email: false,
            inApp: true,
            digest: false,
            mandatory: false,
          },
        ],
      },
    });
    renderAt('/profile');
    const change = await screen.findByRole('button', { name: /Change password/ });
    expect(change).toHaveAttribute('aria-expanded', 'false');
    await user.click(change);
    expect(change).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText(/Current password/)).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Security' }));
    expect(await screen.findByText('Refused: Bad password')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Notifications' }));
    expect(await screen.findByLabelText('Low stock: by email')).not.toBeChecked();
  });
});
