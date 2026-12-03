import type { Page } from '@playwright/test';

/**
 * A faked API for e2e journeys, answered at the network layer. Each journey passes its own routes ("METHOD /path",
 * `:id` matches one segment); the shell's own calls (sign-in check, bell, approvals badge, locations) are answered
 * here. Every request is recorded with its body and headers so a journey can check what was really sent.
 */
export type Role = 'ADMIN' | 'OPS_MANAGER';
export type Answer = unknown | ((req: { body: unknown; headers: Record<string, string> }) => Reply);
export interface Reply {
  status: number;
  body: unknown;
}
export interface Call {
  method: string;
  path: string;
  body: unknown;
  headers: Record<string, string>;
}

const RULES: Record<Role, unknown[]> = {
  ADMIN: [{ action: 'manage', subject: 'all' }],
  OPS_MANAGER: [
    { action: 'manage', subject: 'all' },
    {
      action: 'manage',
      inverted: true,
      subject: ['User', 'Setting', 'AuditLog', 'Delegation', 'Template', 'Sequence'],
    },
  ],
};

export const reply = (status: number, body: unknown): Reply => ({ status, body });
export const apiError = (
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
): Reply => reply(status, { error: { code, message, details, requestId: 'e2e' } });

function match(pattern: string, path: string): boolean {
  const a = pattern.split('/');
  const b = path.split('/');
  return a.length === b.length && a.every((s, i) => s.startsWith(':') || s === b[i]);
}

export async function fakeApi(page: Page, role: Role, routes: Record<string, Answer>) {
  const calls: Call[] = [];
  const all: Record<string, Answer> = {
    'GET /csrf': { csrfToken: 'e2e-token' },
    'GET /auth/me': {
      id: 'u1',
      name: role === 'ADMIN' ? 'Test Admin' : 'Test Ops',
      email: 't@example.com',
      phone: null,
      role,
      isAdvisor: true,
      discountLimitPct: null,
      locationIds: ['loc-cat'],
      unitIds: [],
      totpEnabled: true,
      hasPin: false,
      locked: false,
      pending: [],
      requiresTwoFactor: true,
      abilityRules: RULES[role],
    },
    'GET /locations': {
      items: [{ id: 'loc-cat', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' }],
    },
    'GET /notifications/unread-count': { unread: 0 },
    'GET /approvals/pending-count': { count: 0 },
    ...routes,
  };
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1', '');
    const method = req.method();
    const raw = req.postData();
    let body: unknown;
    try {
      body = raw ? JSON.parse(raw) : undefined;
    } catch {
      body = raw;
    }
    const headers = req.headers();
    calls.push({ method, path, body, headers });
    const key = Object.keys(all).find((k) => {
      const [m, p] = k.split(' ');
      return m === method && match(p!, path);
    });
    let out: Reply;
    if (!key) out = apiError(404, 'NOT_FOUND', `Not faked: ${method} ${path}`);
    else {
      const a = all[key];
      out =
        typeof a === 'function' ? (a as (r: unknown) => Reply)({ body, headers }) : reply(200, a);
    }
    return route.fulfill({
      status: out.status,
      contentType: 'application/json',
      body: JSON.stringify(out.body),
    });
  });
  return calls;
}

/** True when the page is wider than the screen (sideways scroll), which phones must never have. */
export const scrollsSideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
