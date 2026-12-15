import { expect, test, type Page } from '@playwright/test';

/**
 * Browser smoke tests for the shell, run against the Vite dev server only. The API is faked at the network layer, so
 * these prove routing, sign-in gating, role-based navigation and responsive layout without needing the full stack.
 * Full-stack journeys (docs/09 section 3) start the API, worker and containers as well, and are added per phase.
 */

const rules = {
  ADMIN: [{ action: 'manage', subject: 'all' }],
  STORE_ATTENDANT: [
    { action: 'read', subject: ['Product', 'Category', 'Price', 'Stock', 'Dashboard'] },
    { action: ['create', 'read'], subject: 'Approval' },
  ],
};

async function fakeApi(page: Page, role: keyof typeof rules | null) {
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/api/v1', '');
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/csrf') return json({ csrfToken: 'e2e-token' });
    if (path === '/auth/me') {
      if (!role)
        return json(
          {
            error: {
              code: 'UNAUTHENTICATED',
              message: 'Please sign in to continue.',
              requestId: 'e2e',
            },
          },
          401,
        );
      return json({
        id: 'u1',
        name: 'Test Person',
        email: 't@example.com',
        phone: null,
        role,
        isAdvisor: true,
        discountLimitPct: null,
        locationIds: ['loc-cat'],
        unitIds: [],
        totpEnabled: false,
        hasPin: false,
        locked: false,
        pending: [],
        requiresTwoFactor: role === 'ADMIN',
        abilityRules: rules[role],
      });
    }
    if (path === '/dashboards/me')
      return json({
        role,
        title: role === 'ADMIN' ? 'Admin dashboard' : 'Store dashboard',
        placeholder: true,
        tiles: [
          {
            key: 'lowStock',
            label: 'Items at or below reorder level',
            value: 3,
            link: '/inventory',
          },
        ],
      });
    if (path === '/approvals/pending-count') return json({ count: 2 });
    return json(
      { error: { code: 'NOT_FOUND', message: 'Not faked in this test.', requestId: 'e2e' } },
      404,
    );
  });
}

test.describe('shell smoke', () => {
  test('a signed-out visitor is sent to sign in', async ({ page }) => {
    await fakeApi(page, null);
    await page.goto('/inventory');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    // Every sign-in lands on the dashboard, so the address does not keep the page asked for.
    await expect(page).toHaveURL(/\/login$/);
  });

  test('sign-in validates inline before calling the server', async ({ page }) => {
    await fakeApi(page, null);
    await page.goto('/login');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Enter your email or phone number.')).toBeVisible();
    await expect(page.getByText('Enter your password.')).toBeVisible();
  });

  test('forgot password asks for an email or phone number', async ({ page }) => {
    await fakeApi(page, null);
    await page.goto('/forgot-password');
    await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
    await expect(page.getByLabel('Email or phone number')).toBeVisible();
  });

  test('an Admin sees the dashboard with the sidebar or the phone tab bar', async ({
    page,
    isMobile,
  }) => {
    await fakeApi(page, 'ADMIN');
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Admin dashboard' })).toBeVisible();
    const nav = page.getByRole('navigation', {
      name: isMobile ? 'Quick navigation' : 'Main navigation',
    });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('link', { name: isMobile ? 'More' : 'Settings' })).toBeVisible();
  });

  test('an attendant is never offered Settings, and a direct visit explains why', async ({
    page,
    isMobile,
  }) => {
    await fakeApi(page, 'STORE_ATTENDANT');
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Store dashboard' })).toBeVisible();
    if (!isMobile)
      await expect(
        page
          .getByRole('navigation', { name: 'Main navigation' })
          .getByRole('link', { name: 'Settings' }),
      ).toHaveCount(0);
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'You cannot open this page' })).toBeVisible();
  });

  test('the More page lists the destinations for the role', async ({ page }) => {
    await fakeApi(page, 'ADMIN');
    await page.goto('/more');
    await expect(page.getByRole('heading', { name: 'More' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Payroll' }).first()).toBeVisible();
  });

  test('unknown pages show a friendly not-found screen', async ({ page }) => {
    await fakeApi(page, 'ADMIN');
    await page.goto('/does-not-exist');
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  });

  test('the page does not scroll sideways on a phone', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone project only');
    await fakeApi(page, 'ADMIN');
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Admin dashboard' })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
