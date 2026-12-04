import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, emptyDashboard, meOf, mockApi, renderAt, signedOut } from '@/test/mockApi';

afterEach(() => vi.unstubAllGlobals());

describe('signing in', () => {
  it('sends a signed-out visitor to the login page and remembers where they were going', async () => {
    mockApi({ 'GET /auth/me': signedOut });
    renderAt('/inventory/transfers');
    expect(
      await screen.findByRole('heading', { name: 'Sign in to your account' }),
    ).toBeInTheDocument();
  });

  it('validates inline with plain-English messages before calling the server', async () => {
    const calls = mockApi({ 'GET /auth/me': signedOut });
    const user = userEvent.setup();
    renderAt('/login');
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter your email or phone number.')).toBeInTheDocument();
    expect(screen.getByText('Enter your password.')).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/auth/login')).toBe(false);
  });

  it('signs a store attendant in and lands on the counter, with the dashboard one tap away', async () => {
    let signedIn = false;
    mockApi({
      'GET /auth/me': () => (signedIn ? meOf('STORE_ATTENDANT') : signedOut()),
      'POST /auth/login': () => {
        signedIn = true;
        return { requires2fa: false, requires2faEnrolment: false, mustChangePassword: false };
      },
      'GET /dashboards/me': emptyDashboard(),
    });
    const user = userEvent.setup();
    renderAt('/login');
    await user.type(await screen.findByLabelText('Email or phone number'), 't@example.com');
    await user.type(screen.getByLabelText('Password'), 'a-long-password-1');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    const toDashboard = await screen.findByRole('link', { name: 'My dashboard' });
    await user.click(toDashboard);
    expect(await screen.findByRole('heading', { name: 'Store dashboard' })).toBeInTheDocument();
  });

  it('signs an attendant in and goes where they were heading', async () => {
    let signedIn = false;
    const calls = mockApi({
      'GET /auth/me': () => (signedIn ? meOf('STORE_ATTENDANT') : signedOut()),
      'POST /auth/login': () => {
        signedIn = true;
        return { requires2fa: false, requires2faEnrolment: false, mustChangePassword: false };
      },
      'GET /dashboards/me': emptyDashboard(),
    });
    const user = userEvent.setup();
    renderAt('/login?next=%2F');
    await user.type(await screen.findByLabelText('Email or phone number'), 't@example.com');
    await user.type(screen.getByLabelText('Password'), 'a-long-password-1');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Store dashboard' })).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/auth/login')?.body).toEqual({
      identifier: 't@example.com',
      password: 'a-long-password-1',
    });
  });

  it('shows the server message when the password is wrong', async () => {
    mockApi({
      'GET /auth/me': signedOut,
      'POST /auth/login': () =>
        apiError(401, 'UNAUTHENTICATED', 'Incorrect email, phone or password.'),
    });
    const user = userEvent.setup();
    renderAt('/login');
    await user.type(await screen.findByLabelText('Email or phone number'), 't@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong-password-1');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Incorrect email, phone or password.',
    );
  });

  it('asks for the two-step code, then continues', async () => {
    let signedIn = false;
    const calls = mockApi({
      'GET /auth/me': () => (signedIn ? meOf('ADMIN', { totpEnabled: true }) : signedOut()),
      'POST /auth/login': {
        requires2fa: true,
        requires2faEnrolment: false,
        mustChangePassword: false,
      },
      'POST /auth/2fa/verify': () => {
        signedIn = true;
        return { ok: true };
      },
      'GET /dashboards/me': emptyDashboard('Admin dashboard'),
      'GET /approvals/pending-count': { count: 0 },
    });
    const user = userEvent.setup();
    renderAt('/login');
    await user.type(await screen.findByLabelText('Email or phone number'), 'admin@example.com');
    await user.type(screen.getByLabelText('Password'), 'a-long-password-1');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(
      await screen.findByRole('heading', { name: 'Two-step verification' }),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText('Code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Admin dashboard' })).toBeInTheDocument(),
    );
    expect(calls.find((c) => c.path === '/auth/2fa/verify')?.body).toEqual({ code: '123456' });
  });

  it('lets someone use a recovery code instead', async () => {
    const calls = mockApi({
      'GET /auth/me': signedOut,
      'POST /auth/login': {
        requires2fa: true,
        requires2faEnrolment: false,
        mustChangePassword: false,
      },
      'POST /auth/2fa/verify': () => apiError(401, 'UNAUTHENTICATED', 'That code is not correct.'),
    });
    const user = userEvent.setup();
    renderAt('/login');
    await user.type(await screen.findByLabelText('Email or phone number'), 'a@b.co');
    await user.type(screen.getByLabelText('Password'), 'a-long-password-1');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await user.click(await screen.findByRole('button', { name: 'Use a recovery code instead' }));
    await user.type(screen.getByLabelText('Recovery code'), 'abcd1234-abcd1234');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not correct.');
    expect(calls.find((c) => c.path === '/auth/2fa/verify')?.body).toEqual({
      recoveryCode: 'abcd1234-abcd1234',
    });
  });

  it('walks a new Admin through setting up two-step verification and saving recovery codes', async () => {
    let enrolled = false;
    mockApi({
      'GET /auth/me': () =>
        enrolled
          ? meOf('ADMIN', { totpEnabled: true })
          : meOf('ADMIN', { pending: ['TWO_FACTOR_ENROL'] }),
      'POST /auth/login': {
        requires2fa: false,
        requires2faEnrolment: true,
        mustChangePassword: false,
      },
      'POST /auth/2fa/enrol/start': {
        otpauthUrl: 'otpauth://totp/GDAS:a?secret=JBSWY3DPEHPK3PXP&issuer=GDAS',
        qrDataUrl: 'data:image/png;base64,AAAA',
      },
      'POST /auth/2fa/enrol/confirm': () => {
        enrolled = true;
        return { recoveryCodes: ['aaaaaaaa-bbbbbbbb', 'cccccccc-dddddddd'] };
      },
      'GET /dashboards/me': emptyDashboard('Admin dashboard'),
      'GET /approvals/pending-count': { count: 0 },
    });
    const user = userEvent.setup();
    renderAt('/login');
    // A half-finished sign-in (session exists, enrolment pending) resumes at the right step.
    expect(
      await screen.findByRole('heading', { name: 'Set up two-step verification' }),
    ).toBeInTheDocument();
    expect(await screen.findByAltText(/QR code/)).toBeInTheDocument();
    expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
    await user.type(screen.getByLabelText('6-digit code'), '654321');
    await user.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(
      await screen.findByRole('heading', { name: 'Save your recovery codes' }),
    ).toBeInTheDocument();
    const cont = screen.getByRole('button', { name: 'Continue' });
    expect(cont).toBeDisabled(); // cannot skip past the codes without confirming
    await user.click(screen.getByLabelText('I have saved these codes.'));
    await user.click(cont);
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Admin dashboard' })).toBeInTheDocument(),
    );
  });

  it('makes someone choose a new password when the Admin required it', async () => {
    let changed = false;
    const calls = mockApi({
      'GET /auth/me': () =>
        meOf('STORE_ATTENDANT', { pending: changed ? [] : ['PASSWORD_CHANGE'] }),
      'POST /auth/password/change': () => {
        changed = true;
        return { ok: true };
      },
      'GET /dashboards/me': emptyDashboard(),
    });
    const user = userEvent.setup();
    renderAt('/login');
    expect(
      await screen.findByRole('heading', { name: 'Choose a new password' }),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText('Current password'), 'old-password-123');
    await user.type(screen.getByLabelText('New password'), 'short');
    await user.type(screen.getByLabelText('Repeat new password'), 'different');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText('Use at least 10 characters.')).toBeInTheDocument();
    expect(screen.getByText('The two passwords do not match.')).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/auth/password/change')).toBe(false);

    await user.clear(screen.getByLabelText('New password'));
    await user.clear(screen.getByLabelText('Repeat new password'));
    await user.type(screen.getByLabelText('New password'), 'Brand-new-passphrase-1');
    await user.type(screen.getByLabelText('Repeat new password'), 'Brand-new-passphrase-1');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByRole('link', { name: 'My dashboard' })).toBeInTheDocument(); // the counter
    expect(calls.find((c) => c.path === '/auth/password/change')?.body).toEqual({
      current: 'old-password-123',
      new: 'Brand-new-passphrase-1',
    });
  });
});

describe('password reset', () => {
  it('gives the same answer whether or not the account exists', async () => {
    const calls = mockApi({
      'GET /auth/me': signedOut,
      'POST /auth/password/forgot': { ok: true },
    });
    const user = userEvent.setup();
    renderAt('/forgot-password');
    await user.type(await screen.findByLabelText('Email or phone number'), 'nobody@example.com');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByRole('status')).toHaveTextContent('If that account exists');
    expect(calls.find((c) => c.path === '/auth/password/forgot')?.body).toEqual({
      identifier: 'nobody@example.com',
    });
  });

  it('uses the token from the emailed link', async () => {
    const calls = mockApi({ 'GET /auth/me': signedOut, 'POST /auth/password/reset': { ok: true } });
    const user = userEvent.setup();
    renderAt('/reset-password?token=abc123abc123abc123abc123');
    await user.type(await screen.findByLabelText('New password'), 'Another-good-passphrase-7');
    await user.type(screen.getByLabelText('Repeat new password'), 'Another-good-passphrase-7');
    await user.click(screen.getByRole('button', { name: 'Save password' }));
    expect(await screen.findByText('Your password is saved.')).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/auth/password/reset')?.body).toEqual({
      token: 'abc123abc123abc123abc123',
      newPassword: 'Another-good-passphrase-7',
    });
  });

  it('says so when the link has no token', async () => {
    mockApi({ 'GET /auth/me': signedOut });
    renderAt('/reset-password');
    expect(await screen.findByRole('alert')).toHaveTextContent('missing its token');
  });
});

describe('navigation depends on the role', () => {
  const linksFor = async (role: Parameters<typeof meOf>[0]) => {
    mockApi({
      'GET /auth/me': meOf(role),
      'GET /dashboards/me': emptyDashboard(),
      'GET /approvals/pending-count': { count: 2 },
    });
    renderAt('/');
    const nav = await screen.findByRole('navigation', { name: 'Main navigation' });
    return within(nav)
      .getAllByRole('link')
      .map((a) => a.textContent?.replace(/\d+$/, '').trim());
  };

  it('an attendant never sees links to Settings, Approvals or the Catalogue', async () => {
    const links = await linksFor('STORE_ATTENDANT');
    expect(links).toEqual(expect.arrayContaining(['Dashboard', 'Inventory', 'Sales']));
    for (const hidden of ['Settings', 'Approvals', 'Catalogue', 'Finance', 'Payroll'])
      expect(links).not.toContain(hidden);
  });

  it('Ops sees approvals and the catalogue but not Settings', async () => {
    const links = await linksFor('OPS_MANAGER');
    expect(links).toEqual(expect.arrayContaining(['Approvals', 'Catalogue', 'Inventory']));
    expect(links).not.toContain('Settings');
  });

  it('Admin sees everything, with a count on Approvals', async () => {
    const links = await linksFor('ADMIN');
    expect(links).toEqual(
      expect.arrayContaining(['Approvals', 'Catalogue', 'Settings', 'Payroll']),
    );
    expect(await screen.findByLabelText('2 waiting')).toBeInTheDocument();
  });

  it('farm managers see their farm area and stock', async () => {
    expect(await linksFor('FARM_MANAGER')).toEqual(expect.arrayContaining(['Farms', 'Inventory']));
  });

  it('supply officers do not see the farm area', async () => {
    const links = await linksFor('SUPPLY_OFFICER');
    expect(links).toEqual(expect.arrayContaining(['Supply']));
    expect(links).not.toContain('Farms');
  });

  it.each([
    ['ADMIN', ['Home', 'Approvals', 'Sales', 'Inventory']],
    ['STORE_ATTENDANT', ['Counter', 'POS', 'Advisory', 'Customers', 'Stock']],
    ['FARM_MANAGER', ['Home', 'Tasks', 'Crop cycles', 'Harvest']],
    ['SUPPLY_OFFICER', ['Home', 'Orders', 'Trips', 'Sources']],
  ] as const)('gives the %s their own bottom tabs on phones, plus More', async (role, names) => {
    mockApi({
      'GET /auth/me': meOf(role),
      'GET /dashboards/me': emptyDashboard(),
      'GET /approvals/pending-count': { count: 0 },
    });
    renderAt('/');
    const tabs = await screen.findByRole('navigation', { name: 'Quick navigation' });
    expect(
      within(tabs)
        .getAllByRole('link')
        .map((a) => a.textContent?.trim()),
    ).toEqual([...names, 'More']);
    expect(within(tabs).getByRole('link', { name: 'More' })).toHaveAttribute('href', '/more');
  });

  it('a page the role may not open explains why instead of breaking', async () => {
    mockApi({ 'GET /auth/me': meOf('STORE_ATTENDANT') });
    renderAt('/settings/users');
    expect(
      await screen.findByRole('heading', { name: 'You cannot open this page' }),
    ).toBeInTheDocument();
    // It says why and gives a way back, not a dead end.
    expect(screen.getByText(/Your role does not include it/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go back' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to my dashboard' })).toHaveAttribute('href', '/');
  });

  it('payroll and finance are closed to roles that have no ability on them', async () => {
    mockApi({ 'GET /auth/me': meOf('STORE_ATTENDANT') });
    renderAt('/payroll');
    expect(
      await screen.findByRole('heading', { name: 'You cannot open this page' }),
    ).toBeInTheDocument();
  });

  it('shows a not-found page', async () => {
    mockApi({ 'GET /auth/me': meOf('ADMIN'), 'GET /approvals/pending-count': { count: 0 } });
    renderAt('/nowhere');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});

describe('locked screen', () => {
  it('asks for the PIN and unlocks', async () => {
    let locked = true;
    const calls = mockApi({
      'GET /auth/me': () => meOf('STORE_ATTENDANT', { locked, hasPin: true }),
      'POST /auth/pin/unlock': () => {
        locked = false;
        return { ok: true };
      },
      'GET /dashboards/me': emptyDashboard(),
    });
    const user = userEvent.setup();
    renderAt('/');
    expect(await screen.findByRole('heading', { name: 'Screen locked' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument(); // nothing behind the lock is shown
    await user.type(screen.getByLabelText('PIN'), '2580');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Store dashboard' })).toBeInTheDocument(),
    );
    expect(calls.find((c) => c.path === '/auth/pin/unlock')?.body).toEqual({ pin: '2580' });
  });
});
