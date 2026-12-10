import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Empty, ErrorNote, Loading } from '@/components/common/common';
import { ApiError } from '@/lib/api-client';
import { restoreDraft, saveDraft } from '@/lib/drafts';
import { apiError, meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  sessionStorage.clear();
});

/** A piece of the page on its own, with the data client and router the app always gives it. */
const inApp = (el: ReactElement) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{el}</MemoryRouter>
    </QueryClientProvider>,
  );

const shell = {
  'GET /auth/me': meOf('ADMIN'),
  'GET /approvals/pending-count': { count: 0 },
};

describe('1. a search that finds nothing', () => {
  it('suggests the spelling that was meant, and searching for it finds the product', async () => {
    mockApi({
      ...shell,
      'GET /products/lookup': ({ url }: { url: URL }) => ({
        items:
          url.searchParams.get('q') === 'Maize seed (25 kg bag)'
            ? [
                {
                  id: 'p1',
                  sku: 'MZ-25',
                  name: 'Maize seed (25 kg bag)',
                  baseUom: 'BAG',
                  qtyOnHand: '12',
                  sellingPrice: '18000.00',
                },
              ]
            : [],
      }),
      'GET /customers': { items: [], page: 1, pageSize: 10, total: 0 },
      'GET /search/suggest/products': { suggestion: 'Maize seed (25 kg bag)' },
      'GET /search/suggest/customers': { suggestion: null },
    });
    renderAt('/search?q=maze%20seed');
    expect(await screen.findByText('No products match “maze seed”')).toBeInTheDocument();
    expect(screen.getByText('No customers match “maze seed”')).toBeInTheDocument();
    const fix = await screen.findByRole('button', { name: 'Maize seed (25 kg bag)' });
    expect(screen.getAllByText(/Check the spelling/).length).toBeGreaterThan(0);
    await userEvent.click(fix);
    expect(await screen.findByRole('link', { name: 'Maize seed (25 kg bag)' })).toBeInTheDocument();
  });
});

describe('2. form mistakes are flagged where they happen', () => {
  const form = {
    ...shell,
    'GET /customers': { items: [], page: 1, pageSize: 20, total: 0 },
  };

  it('checks a field as soon as the person leaves it, and clears once it is right', async () => {
    mockApi(form);
    renderAt('/customers/new');
    const phone = await screen.findByLabelText('Phone number');
    await userEvent.type(phone, '123');
    await userEvent.tab();
    expect(await screen.findByText(/This is not a Nigerian phone number/)).toBeInTheDocument();
    expect(phone).toHaveAttribute('aria-invalid', 'true');
    await userEvent.clear(phone);
    await userEvent.type(phone, '08031234567');
    await waitFor(() => expect(phone).not.toHaveAttribute('aria-invalid'));
    // A required field left empty says what to enter.
    const name = screen.getByLabelText('Name');
    await userEvent.click(name);
    await userEvent.tab();
    expect(await screen.findByText('Enter name.')).toBeInTheDocument();
  });

  it('puts what the server refused under the field it is about, and moves the focus there', async () => {
    mockApi({
      ...form,
      'POST /customers': () =>
        apiError(400, 'VALIDATION_FAILED', 'Some details need fixing.', {
          issues: [{ path: 'phone', message: 'A customer with this phone number already exists.' }],
        }),
    });
    renderAt('/customers/new');
    await userEvent.type(await screen.findByLabelText('Name'), 'Ade Farmer');
    await userEvent.type(screen.getByLabelText('Phone number'), '08031234567');
    await userEvent.click(screen.getByRole('button', { name: 'Save customer' }));
    const msg = await screen.findByText('A customer with this phone number already exists.');
    const phone = screen.getByLabelText('Phone number');
    expect(msg.id).toBe('nc-phone-error');
    expect(phone).toHaveAttribute('aria-describedby', 'nc-phone-error');
    await waitFor(() => expect(phone).toHaveFocus());
    // The summary says to fix the marked field instead of repeating the message.
    expect(screen.getByText('Fix the marked fields, then try again.')).toBeInTheDocument();
    expect(screen.getAllByText('A customer with this phone number already exists.')).toHaveLength(
      1,
    );
  });
});

describe('3. empty states', () => {
  it('says what a filtered list is hiding and offers to clear the filters', async () => {
    const clear = vi.fn();
    render(
      <Empty title="No sales match" hint="Nothing on these dates." filtered onClear={clear} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Clear the filters' }));
    expect(clear).toHaveBeenCalled();
  });
});

describe('4. a slow connection', () => {
  it('shows progress, then says it is still working, then offers to try again', () => {
    vi.useFakeTimers();
    const retry = vi.fn();
    render(<Loading onRetry={retry} />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    act(() => void vi.advanceTimersByTime(6500));
    expect(screen.getByRole('status')).toHaveTextContent('Still working…');
    act(() => void vi.advanceTimersByTime(14000));
    expect(screen.getByRole('status')).toHaveTextContent('This is taking longer than usual.');
    screen.getByRole('button', { name: 'Try again' }).click();
    expect(retry).toHaveBeenCalled();
  });
});

describe('5 and 8. refusals and errors say what happened and what to do', () => {
  it('a lost connection says so and offers Try again', async () => {
    const retry = vi.fn();
    inApp(
      <ErrorNote error={new ApiError(0, 'INTERNAL', 'x', { network: true })} onRetry={retry} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('GDAS could not be reached.');
    expect(screen.getByRole('alert')).toHaveTextContent('Check your internet connection');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });

  it('a server fault gives the reference to quote', () => {
    inApp(
      <ErrorNote
        error={new ApiError(500, 'INTERNAL', 'boom', undefined, 'req-42')}
        onRetry={() => {}}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong on our side.');
    expect(screen.getByRole('alert')).toHaveTextContent('quote reference req-42');
  });

  it('someone else changing the record offers Reload', () => {
    inApp(
      <ErrorNote
        error={new ApiError(409, 'VERSION_CONFLICT', 'Someone else changed this order.')}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Someone else changed this order.');
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('an action the role may not do is explained, not shown as a fault', () => {
    inApp(<ErrorNote error={new ApiError(403, 'FORBIDDEN', 'Forbidden')} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Your role cannot do this.');
    expect(screen.getByRole('alert')).toHaveTextContent('ask an Admin');
  });

  it('a refusal with a particular reason says that reason instead', () => {
    inApp(
      <ErrorNote error={new ApiError(403, 'FORBIDDEN', 'This sale belongs to another cashier.')} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('This sale belongs to another cashier.');
    expect(screen.getByRole('alert')).not.toHaveTextContent('Your role cannot do this.');
  });

  it('the server’s bare “no permission” wording never reaches the screen', async () => {
    mockApi({
      ...shell,
      'GET /customers': { items: [], page: 1, pageSize: 20, total: 0 },
      'POST /customers': () => apiError(403, 'FORBIDDEN', 'You do not have permission to do that.'),
    });
    renderAt('/customers/new');
    await userEvent.type(await screen.findByLabelText('Name'), 'Ade Farmer');
    await userEvent.type(screen.getByLabelText('Phone number'), '08031234567');
    await userEvent.click(screen.getByRole('button', { name: 'Save customer' }));
    expect(await screen.findByText('Your role cannot do this.')).toBeInTheDocument();
    expect(screen.queryByText(/You do not have permission/)).not.toBeInTheDocument();
  });
});

describe('6. success', () => {
  it('confirms a new customer and says what to do next', async () => {
    mockApi({
      ...shell,
      'GET /customers': { items: [], page: 1, pageSize: 20, total: 0 },
      'POST /customers': { id: 'c1' },
      'GET /customers/c1': {
        id: 'c1',
        name: 'Ade Farmer',
        phone: '+2348031234567',
        type: 'INDIVIDUAL',
        creditStatus: 'CASH_ONLY',
        outstanding: '0.00',
        isActive: true,
      },
      'GET /customers/c1/payments': [],
      'GET /invoices': { items: [], page: 1, pageSize: 100, total: 0 },
    });
    renderAt('/customers/new');
    await userEvent.type(await screen.findByLabelText('Name'), 'Ade Farmer');
    await userEvent.type(screen.getByLabelText('Phone number'), '08031234567');
    await userEvent.click(screen.getByRole('button', { name: 'Save customer' }));
    const toast = await screen.findByText('Ade Farmer is a customer now');
    const box = toast.closest('[role="status"]') as HTMLElement;
    expect(within(box).getByRole('link', { name: 'Start a sale' })).toHaveAttribute(
      'href',
      '/counter',
    );
    expect(within(box).getByRole('link', { name: 'Add another customer' })).toBeInTheDocument();
  });
});

describe('7. a session that runs out', () => {
  it('keeps the typing, signs in again over the page, and finishes the save', async () => {
    let signedIn = false;
    const calls = mockApi({
      ...shell,
      'GET /customers': { items: [], page: 1, pageSize: 20, total: 0 },
      'POST /customers': () =>
        signedIn ? { id: 'c9' } : apiError(401, 'UNAUTHENTICATED', 'Please sign in to continue.'),
      'POST /auth/login': () => {
        signedIn = true;
        return { requires2fa: false, requires2faEnrolment: false, mustChangePassword: false };
      },
      'GET /customers/c9': {
        id: 'c9',
        name: 'Bisi',
        phone: '+2348031234567',
        type: 'INDIVIDUAL',
        creditStatus: 'CASH_ONLY',
        outstanding: '0.00',
        isActive: true,
      },
      'GET /customers/c9/payments': [],
      'GET /invoices': { items: [], page: 1, pageSize: 100, total: 0 },
    });
    renderAt('/customers/new');
    await userEvent.type(await screen.findByLabelText('Name'), 'Bisi');
    await userEvent.type(screen.getByLabelText('Phone number'), '08031234567');
    await userEvent.click(screen.getByRole('button', { name: 'Save customer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Your session has ended' });
    expect(dialog).toHaveTextContent('What you typed on this page is kept');
    expect(screen.getByLabelText('Name')).toHaveValue('Bisi'); // still on the page underneath
    await userEvent.type(within(dialog).getByLabelText('Password'), 'Demo-Pass-2026!');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sign in and carry on' }));
    // The save that failed went through after signing in, with what was typed.
    await waitFor(() =>
      expect(
        calls.filter((c) => c.method === 'POST' && c.path === '/customers').at(-1)?.body,
      ).toMatchObject({ name: 'Bisi' }),
    );
    expect(await screen.findByText('Bisi is a customer now')).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/auth/login')?.body).toMatchObject({
      identifier: expect.any(String),
      password: 'Demo-Pass-2026!',
    });
  });

  it('a kept draft is put back into the same fields later, never passwords', () => {
    document.body.innerHTML = `
      <input id="a" value="Ada" /><textarea id="b">note</textarea>
      <input id="c" type="password" value="secret" /><input id="d" type="checkbox" checked />`;
    expect(saveDraft('/x')).toBe(3);
    document.body.innerHTML = `
      <input id="a" /><textarea id="b"></textarea><input id="c" type="password" /><input id="d" type="checkbox" />`;
    expect(restoreDraft('/x')).toBe(3);
    expect((document.getElementById('a') as HTMLInputElement).value).toBe('Ada');
    expect((document.getElementById('b') as HTMLTextAreaElement).value).toBe('note');
    expect((document.getElementById('c') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('d') as HTMLInputElement).checked).toBe(true);
    expect(restoreDraft('/x')).toBe(0); // used once
    document.body.innerHTML = '';
  });
});
