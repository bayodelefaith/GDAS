import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api-client';
import { apiError, mockApi } from '@/test/mockApi';
import { ClosedMonthPrompt, monthName } from './ClosedMonthPrompt';

afterEach(() => vi.unstubAllGlobals());

/** A stand-in for any form: one button that saves, and what came back. */
function SaveButton() {
  const [said, setSaid] = useState('');
  return (
    <>
      <button
        type="button"
        onClick={() =>
          apiFetch<{ ok: boolean }>('/farm-sales/s1/price', {
            method: 'POST',
            body: { unitPrice: '400' },
          }).then(
            () => setSaid('Saved'),
            (e: Error) => setSaid(e.message),
          )
        }
      >
        Save
      </button>
      <p role="status">{said}</p>
    </>
  );
}

const closed = (canOverride: boolean) =>
  apiError(
    409,
    'INVALID_STATE',
    canOverride
      ? 'October 2026 is closed. Only the Admin can change it, with a reason.'
      : 'October 2026 is closed. Ask the Admin to change anything dated in it.',
    { closedMonth: '2026-10', canOverride },
  );

describe('changing something in a closed month', () => {
  it('asks the Admin why, then sends the same request again with the reason', async () => {
    const user = userEvent.setup();
    let tries = 0;
    const calls = mockApi({
      'POST /farm-sales/:id/price': () => (++tries === 1 ? closed(true) : { ok: true }),
    });
    render(
      <>
        <ClosedMonthPrompt />
        <SaveButton />
      </>,
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const ask = within(await screen.findByRole('dialog', { name: 'October 2026 is closed' }));
    const go = ask.getByRole('button', { name: 'Change it anyway' });
    expect(go).toBeDisabled(); // a reason first
    await user.type(ask.getByLabelText('Why is this change needed?'), 'Late receipt, ₦4,000');
    await user.click(go);
    expect(await screen.findByRole('status')).toHaveTextContent('Saved');
    const posts = calls.filter((c) => c.method === 'POST' && c.path === '/farm-sales/s1/price');
    expect(posts).toHaveLength(2);
    expect(posts[0]!.headers['X-Closed-Month-Reason']).toBeUndefined();
    expect(decodeURIComponent(posts[1]!.headers['X-Closed-Month-Reason']!)).toBe(
      'Late receipt, ₦4,000',
    );
    expect(posts[1]!.body).toEqual({ unitPrice: '400' });
  });

  it('cancelling the prompt leaves the "is closed" message on the form', async () => {
    const user = userEvent.setup();
    mockApi({ 'POST /farm-sales/:id/price': () => closed(true) });
    render(
      <>
        <ClosedMonthPrompt />
        <SaveButton />
      </>,
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/is closed/));
  });

  it('never asks anyone who may not change it; they just see the message', async () => {
    const user = userEvent.setup();
    const calls = mockApi({ 'POST /farm-sales/:id/price': () => closed(false) });
    render(
      <>
        <ClosedMonthPrompt />
        <SaveButton />
      </>,
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'October 2026 is closed. Ask the Admin to change anything dated in it.',
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST' && c.path !== '/csrf')).toHaveLength(1);
  });

  it('names months in words', () => {
    expect(monthName('2026-11')).toBe('November 2026');
  });
});
