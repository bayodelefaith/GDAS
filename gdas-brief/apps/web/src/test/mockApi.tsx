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
export function mockApi(given: Routes) {
  // Every screen shows the bell, so its poll is answered unless a test says otherwise.
  // The dashboard asks for the locations for its switch, so it is answered unless a test says otherwise.
  const routes: Routes = {
    'GET /notifications/unread-count': { unread: 0 },
    'GET /locations': { items: [] },
    ...given,
  };
  const calls: {
    method: string;
    path: string;
    /** The query string, `?status=PENDING&type=PO`. */
    search: string;
    body: unknown;
    headers: Record<string, string>;
  }[] = [];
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
        search: url.search,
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
    twoFactorOn: true,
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
    // D42, the same shape as apps/api/src/authz/abilities.ts.
    SALES_MANAGER: [
      { action: ['create', 'read', 'update'], subject: ['Product', 'Category'] },
      { action: ['read', 'update'], subject: ['Price', 'Batch'] },
      { action: 'read', subject: ['Stock', 'Dashboard', 'Report', 'Alert', 'Location', 'Credit'] },
      { action: ['create', 'read', 'update'], subject: ['Transfer', 'StockCount', 'Vendor'] },
      { action: ['create', 'read'], subject: 'StockAdjustment' },
      {
        action: ['create', 'read', 'update', 'approve'],
        subject: ['PurchaseOrder', 'GoodsReceipt'],
      },
      { action: ['create', 'read', 'update', 'void'], subject: 'Sale' },
      { action: ['create', 'read', 'update', 'approve'], subject: ['Shift', 'SaleReturn'] },
      {
        action: ['create', 'read', 'update'],
        subject: ['Customer', 'Consultation', 'KnowledgeBase'],
      },
      { action: ['create', 'read'], subject: 'CustomerPayment' },
      { action: ['create', 'read', 'approve'], subject: 'Approval' },
    ],
    STORE_ATTENDANT: [
      { action: ['read'], subject: ['Product', 'Category', 'Price'] },
      { action: 'read', subject: 'Stock' },
      { action: 'read', subject: 'Dashboard' },
      { action: ['create', 'read'], subject: 'Approval' },
      { action: ['create', 'read', 'update', 'void'], subject: 'Sale' },
      { action: ['create', 'read', 'update'], subject: 'Shift' },
      { action: ['create', 'read', 'update'], subject: 'Customer' },
      { action: ['create', 'read'], subject: 'SaleReturn' },
      { action: ['read', 'create'], subject: 'CustomerPayment' },
      { action: 'read', subject: 'Credit' },
      { action: 'read', subject: 'Report' },
      // Attendants draft orders (quantities only) and receive goods at their own store.
      { action: ['create', 'read', 'update'], subject: 'PurchaseOrder' },
      { action: ['create', 'read', 'update'], subject: 'GoodsReceipt' },
      { action: ['create', 'read'], subject: 'Expense' },
      { action: ['read', 'update'], subject: 'Requisition' },
      { action: ['create', 'read', 'update'], subject: 'PiggeryIssue' },
      // Attendants move stock to and from their own store (apps/api/src/authz/abilities.ts).
      { action: ['create', 'read', 'update'], subject: 'Transfer' },
      // An advisor (the default in these tests) advises, and reads the knowledge base.
      { action: ['create', 'read', 'update'], subject: 'Consultation' },
      { action: 'read', subject: 'KnowledgeBase' },
    ],
    SUPPLY_OFFICER: [
      { action: 'read', subject: 'Dashboard' },
      { action: 'read', subject: 'Report' },
      { action: ['create', 'read', 'update'], subject: 'SupplyOrder' },
      { action: ['create', 'read'], subject: 'Expense' },
    ],
    FARM_MANAGER: [
      { action: 'read', subject: 'Dashboard' },
      { action: 'read', subject: 'Report' },
      { action: ['create', 'read', 'update'], subject: 'GoodsReceipt' },
      { action: ['create', 'read', 'update'], subject: 'Farm' },
      { action: ['create', 'read'], subject: 'Expense' },
      { action: ['create', 'read', 'update'], subject: 'Requisition' },
    ],
  };
  // Everyone may read and mark their own notifications (the server grants this to every role).
  const own = { action: ['read', 'update'], subject: 'Notification' };
  // Everyone has a scorecard; the server decides whose they may see (D43).
  const scorecard = { action: ['read', 'create', 'update'], subject: 'Scorecard' };
  return { ...base, abilityRules: [...rules[role], own, scorecard], ...over };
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
