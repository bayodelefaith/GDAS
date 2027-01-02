import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const company = (provider: string, name: string, over: object = {}) => ({
  provider,
  name,
  senderId: null,
  keyEnding: null,
  baseUrl: null,
  updatedAt: null,
  updatedByName: null,
  ...over,
});
const none = {
  active: null,
  companies: [company('BULKSMS_NIGERIA', 'BulkSMSNigeria'), company('TERMII', 'Termii')],
  callbackUrl: 'https://app.example.test/api/v1/webhooks/sms?token=t',
};
const on = {
  ...none,
  active: 'BULKSMS_NIGERIA',
  companies: [
    company('BULKSMS_NIGERIA', 'BulkSMSNigeria', {
      senderId: 'GDAS',
      keyEnding: 'WXYZ',
      updatedAt: '2027-01-02T09:00:00Z',
      updatedByName: 'Ada',
    }),
    none.companies[1],
  ],
};
const admin = { 'GET /auth/me': meOf('ADMIN'), 'GET /approvals/pending-count': { count: 0 } };
const balance = { balance: 5200, currency: 'NGN', threshold: 1000, low: false, error: null };

describe('text message settings', () => {
  it('starts off, needs a key the first time, and saves the company, key and sender ID', async () => {
    let saved = false;
    const calls = mockApi({
      ...admin,
      'GET /sms-settings': () => (saved ? on : none),
      'PUT /sms-settings': () => {
        saved = true;
        return on;
      },
      'GET /messages/sms-balance': balance,
    });
    renderAt('/settings/sms');
    expect(await screen.findByText('No texts are going out.')).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Save and use' });
    expect(screen.getByLabelText('Company')).toHaveValue('BULKSMS_NIGERIA');
    expect(screen.getByLabelText('Sender ID')).toHaveValue('GDAS');
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText('API key'), '123|abcdefgh');
    await userEvent.click(save);
    expect(
      await screen.findByText('Texts go out through BulkSMSNigeria as “GDAS”.'),
    ).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
      provider: 'BULKSMS_NIGERIA',
      senderId: 'GDAS',
      apiKey: '123|abcdefgh',
    });
    // The key does not stay on the screen; the page only says how the saved one ends.
    await waitFor(() => expect(screen.getByLabelText('API key')).toHaveValue(''));
    expect(screen.getByText(/Saved, ending in WXYZ/)).toBeInTheDocument();
    expect(await screen.findByText('5200 NGN')).toBeInTheDocument();
  });

  it('a test text shows the reason when the company refuses it', async () => {
    const calls = mockApi({
      ...admin,
      'GET /sms-settings': on,
      'GET /messages/sms-balance': balance,
      'POST /sms-settings/test': { ok: false, error: 'BulkSMSNigeria 401: Invalid token' },
    });
    renderAt('/settings/sms');
    await userEvent.type(await screen.findByLabelText('Phone number'), '08031234567');
    await userEvent.click(screen.getByRole('button', { name: 'Send test' }));
    expect(await screen.findByText(/Invalid token/)).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/sms-settings/test')?.body).toEqual({
      phone: '08031234567',
    });
  });

  it('asks before turning texts off', async () => {
    const calls = mockApi({
      ...admin,
      'GET /sms-settings': on,
      'GET /messages/sms-balance': balance,
      'DELETE /sms-settings/active': none,
    });
    renderAt('/settings/sms');
    await userEvent.click(await screen.findByRole('button', { name: 'Turn texts off' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true));
  });

  it('is not open to the Operations Manager', async () => {
    const calls = mockApi({
      'GET /auth/me': meOf('OPS_MANAGER'),
      'GET /approvals/pending-count': { count: 0 },
      'GET /dashboards/ops': {},
    });
    renderAt('/settings/sms');
    await waitFor(() => expect(calls.some((c) => c.path === '/auth/me')).toBe(true));
    expect(screen.queryByLabelText('API key')).not.toBeInTheDocument();
    expect(calls.some((c) => c.path === '/sms-settings')).toBe(false);
  });
});
