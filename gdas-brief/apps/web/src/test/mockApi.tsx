import { render } from '@testing-library/react';
import { RouterProvider } from 'react-router/dom';
import { vi } from 'vitest';
import { Providers } from '@/app/providers';
import { createTestRouter } from '@/app/router';
import type { Me } from '@/lib/auth';

type Handler = unknown | ((req: { body: unknown; url: URL }) => unknown | Response);
export type Routes = Record<string, Handler>;

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
export const apiError = (
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
) => json({ error: { code, message, details, requestId: 'test-request' } }, status);

/**
 * Stubs `fetch` with route handlers keyed `"GET /auth/me"`. Anything not listed fails the test loudly, so a screen
 * that calls an endpoint nobody planned for is caught. Returns the recorded calls.
 */
export function mockApi(routes: Routes) {
  const calls: { method: string; path: string; body: unknown; headers: Record<string, string> }[] =
    [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      const path = url.pathname.replace(/^\/api\/v1/, '');
      const body = typeof init?.body === 'string' ? safeJson(init.body) : undefined; // file uploads are not JSON
      calls.push({
        method,
        path,
        body,
        headers: Object.fromEntries(
          Object.entries((init?.headers ?? {}) as Record<string, string>),
        ),
      });
      if (path === '/csrf') return json({ csrfToken: 'test-token' });
      const handler =
        routes[`${method} ${path}`] ??
        Object.entries(routes).find(
          ([k]) =>
            k.startsWith(`${method} `) &&
            new RegExp(`^${k.slice(method.length + 1).replace(/:[^/]+/g, '[^/]+')}$`).test(path),
        )?.[1];
      if (handler === undefined) throw new Error(`Unexpected request: ${method} ${path}`);
      const out =
        typeof handler === 'function'
          ? (handler as (r: { body: unknown; url: URL }) => unknown)({ body, url })
          : handler;
      return out instanceof Response ? out : json(out);
    }),
  );
  return calls;
}

export const signedOut = () => apiError(401, 'UNAUTHENTICATED', 'Please sign in to continue.');

export function meOf(role: Me['role'], over: Partial<Me> = {}): Me {
  const base: Me = {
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
    requiresTwoFactor: role === 'ADMIN' || role === 'OPS_MANAGER',
    abilityRules: [],
  };
  // Rules in the same shape the server sends; they decide which pages and buttons appear.
  const rules: Record<Me['role'], Me['abilityRules']> = {
    ADMIN: [{ action: 'manage', subject: 'all' }],
    OPS_MANAGER: [
      { action: 'manage', subject: 'all' },
      {
        action: 'manage',
        inverted: true,
        subject: ['User', 'Setting', 'AuditLog', 'Delegation', 'Template', 'Sequence'],
      },
    ],
    STORE_ATTENDANT: [
      { action: ['read'], subject: ['Product', 'Category', 'Price'] },
      { action: 'read', subject: 'Stock' },
      { action: 'read', subject: 'Dashboard' },
      { action: ['create', 'read'], subject: 'Approval' },
    ],
    SUPPLY_OFFICER: [{ action: 'read', subject: 'Dashboard' }],
    FARM_MANAGER: [{ action: 'read', subject: 'Dashboard' }],
  };
  return { ...base, abilityRules: rules[role], ...over };
}

export const emptyDashboard = (title = 'Store dashboard') => ({
  role: 'STORE_ATTENDANT',
  title,
  placeholder: true,
  tiles: [
    {
      key: 'lowStock',
      label: 'Items at or below reorder level',
      value: 3,
      link: '/stock?lowOnly=true',
    },
  ],
});

export function renderAt(path: string) {
  return render(
    <Providers>
      <RouterProvider router={createTestRouter([path])} />
    </Providers>,
  );
}
