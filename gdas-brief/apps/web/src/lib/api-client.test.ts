import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, CSRF_COOKIE, CSRF_HEADER, apiFetch } from './api-client';

type FetchMock = ReturnType<typeof vi.fn>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function setCsrfCookie(value: string | null) {
  document.cookie = `${CSRF_COOKIE}=${value ?? ''}; path=/; ${value === null ? 'max-age=0' : ''}`;
}

describe('apiFetch', () => {
  let fetchMock: FetchMock;

  beforeEach(() => {
    setCsrfCookie(null);
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setCsrfCookie(null);
  });

  it('GET sends no CSRF header and builds the query string', async () => {
    fetchMock.mockResolvedValueOnce(json({ items: [] }));
    await apiFetch('/products', { query: { page: 2, q: 'maize', skip: undefined } });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/products?page=2&q=maize');
    expect((init.headers as Record<string, string>)[CSRF_HEADER]).toBeUndefined();
    expect(init.credentials).toBe('same-origin');
  });

  it('POST fetches a CSRF token first when the cookie is missing, then sends it', async () => {
    fetchMock.mockImplementationOnce(async () => {
      setCsrfCookie('tok.sig');
      return json({ csrfToken: 'tok.sig' });
    });
    fetchMock.mockResolvedValueOnce(json({ id: 'p1' }, 201));

    const result = await apiFetch<{ id: string }>('/products', {
      method: 'POST',
      body: { name: 'Maize' },
    });

    expect(result).toEqual({ id: 'p1' });
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/v1/csrf');
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('/api/v1/products');
    const headers = init.headers as Record<string, string>;
    expect(headers[CSRF_HEADER]).toBe('tok.sig');
    expect(headers['Content-Type']).toBe('application/json');
    expect(init.body).toBe(JSON.stringify({ name: 'Maize' }));
  });

  it('reuses an existing cookie and passes the idempotency key', async () => {
    setCsrfCookie('existing.tok');
    fetchMock.mockResolvedValueOnce(json({ ok: true }));
    await apiFetch('/sales/s1/complete', { method: 'POST', body: {}, idempotencyKey: 'abc-123' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const headers = (fetchMock.mock.calls[0] as [string, RequestInit])[1].headers as Record<
      string,
      string
    >;
    expect(headers[CSRF_HEADER]).toBe('existing.tok');
    expect(headers['Idempotency-Key']).toBe('abc-123');
  });

  it('retries once when a 403 was caused by a rotated CSRF token', async () => {
    setCsrfCookie('old.tok');
    fetchMock.mockResolvedValueOnce(
      json({ error: { code: 'FORBIDDEN', message: 'Token expired', requestId: 'r1' } }, 403),
    );
    fetchMock.mockImplementationOnce(async () => {
      setCsrfCookie('new.tok');
      return json({ csrfToken: 'new.tok' });
    });
    fetchMock.mockResolvedValueOnce(json({ ok: true }));

    await expect(apiFetch('/x', { method: 'POST', body: {} })).resolves.toEqual({ ok: true });
    const lastHeaders = (fetchMock.mock.calls[2] as [string, RequestInit])[1].headers as Record<
      string,
      string
    >;
    expect(lastHeaders[CSRF_HEADER]).toBe('new.tok');
  });

  it('does not retry a genuine 403 (token unchanged)', async () => {
    setCsrfCookie('same.tok');
    fetchMock.mockResolvedValueOnce(
      json(
        {
          error: {
            code: 'FORBIDDEN',
            message: 'You do not have permission to do that.',
            requestId: 'r2',
          },
        },
        403,
      ),
    );
    fetchMock.mockResolvedValueOnce(json({ csrfToken: 'same.tok' }));

    await expect(apiFetch('/x', { method: 'POST', body: {} })).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2); // original + csrf refresh, no third attempt
  });

  it('turns the standard error body into an ApiError with field errors', async () => {
    setCsrfCookie('t.t');
    fetchMock.mockResolvedValueOnce(
      json(
        {
          error: {
            code: 'VALIDATION_FAILED',
            message: 'Some fields are missing or not valid.',
            details: { issues: [{ path: 'name', message: 'Required' }] },
            requestId: 'req-1',
          },
        },
        400,
      ),
    );
    const err = await apiFetch('/products', { method: 'POST', body: {} }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const apiErr = err as ApiError;
    expect(apiErr.status).toBe(400);
    expect(apiErr.code).toBe('VALIDATION_FAILED');
    expect(apiErr.requestId).toBe('req-1');
    expect(apiErr.fieldErrors).toEqual({ name: 'Required' });
  });

  it('falls back to a plain message for non-JSON failures (e.g. proxy pages)', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>Bad gateway</html>', { status: 502 }));
    await expect(apiFetch('/health')).rejects.toMatchObject({ status: 502, code: 'INTERNAL' });
  });

  it('returns undefined for 204', async () => {
    setCsrfCookie('t.t');
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(apiFetch('/x', { method: 'DELETE' })).resolves.toBeUndefined();
  });
});
