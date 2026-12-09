import { ErrorCode, apiErrorSchema } from '@gdas/shared';

export const API_BASE = '/api/v1';
export const CSRF_COOKIE = 'gdas_csrf';
export const CSRF_HEADER = 'X-CSRF-Token';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Error thrown for every non-2xx response; mirrors the API error body (docs/06 §1). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** Field-level problems from a VALIDATION_FAILED response, keyed by field path. */
  get fieldErrors(): Record<string, string> {
    const issues = (this.details?.issues ?? []) as { path: string; message: string }[];
    return Object.fromEntries(issues.map((i) => [i.path, i.message]));
  }
}

export function readCookie(name: string): string | undefined {
  const match = document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);
  return match ? decodeURIComponent(match) : undefined;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  signal?: AbortSignal;
  /** Required by the API on sale complete, payments, GRN post, PO send, etc. (docs/06 §1). */
  idempotencyKey?: string;
  /** `text` for endpoints that return HTML (till-roll receipts), `blob` for file downloads (Excel exports). */
  parse?: 'json' | 'text' | 'blob';
  /** The Admin's reason for changing something dated in a closed month (docs/13 #13). Usually filled in by the prompt. */
  closedMonthReason?: string;
}

/**
 * Asks the Admin why they are changing something in a closed month; resolves to the reason, or null if they cancel.
 * Registered once by the app shell (ClosedMonthPrompt), so every form gets the prompt without code of its own.
 */
type ClosedMonthAsk = (info: { month: string; message: string }) => Promise<string | null>;
let askClosedMonthReason: ClosedMonthAsk | null = null;
export function setClosedMonthPrompt(ask: ClosedMonthAsk | null): void {
  askClosedMonthReason = ask;
}

function buildUrl(path: string, query?: RequestOptions['query']): string {
  const url = `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined) params.set(k, String(v));
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

/** Makes sure a CSRF cookie exists (the API issues it on any request) and returns its value. */
async function ensureCsrfToken(forceRefresh = false): Promise<string> {
  const existing = readCookie(CSRF_COOKIE);
  if (existing && !forceRefresh) return existing;
  const res = await fetch(`${API_BASE}/csrf`, { credentials: 'same-origin' });
  if (!res.ok)
    throw new ApiError(res.status, ErrorCode.INTERNAL, 'Could not start a secure session.');
  return readCookie(CSRF_COOKIE) ?? ((await res.json()) as { csrfToken: string }).csrfToken;
}

async function toApiError(res: Response): Promise<ApiError> {
  try {
    const parsed = apiErrorSchema.safeParse(await res.json());
    if (parsed.success) {
      const { code, message, details, requestId } = parsed.data.error;
      return new ApiError(res.status, code, message, details, requestId);
    }
  } catch {
    // Not JSON (for example a proxy error page): fall through.
  }
  return new ApiError(res.status, ErrorCode.INTERNAL, 'Something went wrong. Please try again.');
}

/**
 * Typed fetch wrapper: same-origin cookies, JSON in/out, CSRF header on state-changing calls,
 * decimals stay strings (format with `formatNaira` from @gdas/shared at the edge).
 */
export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const unsafe = UNSAFE_METHODS.has(method);

  const attempt = async (csrfToken?: string): Promise<Response> => {
    const headers: Record<string, string> = {
      Accept:
        options.parse === 'text'
          ? 'text/html'
          : options.parse === 'blob'
            ? '*/*'
            : 'application/json',
    };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (csrfToken) headers[CSRF_HEADER] = csrfToken;
    if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
    // URL-encoded, because a header can only carry plain ASCII.
    if (options.closedMonthReason)
      headers['X-Closed-Month-Reason'] = encodeURIComponent(options.closedMonthReason);
    return fetch(buildUrl(path, options.query), {
      method,
      headers,
      credentials: 'same-origin',
      signal: options.signal,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  };

  let token = unsafe ? await ensureCsrfToken() : undefined;
  let res = await attempt(token);

  // The cookie can rotate (expired or tampered). Retry once, but only if we really got a new token.
  if (unsafe && res.status === 403) {
    const refreshed = await ensureCsrfToken(true);
    if (refreshed !== token) {
      token = refreshed;
      res = await attempt(token);
    }
  }

  if (!res.ok) {
    const error = await toApiError(res);
    // A closed month the Admin may still change: ask why, then send the same request again with the reason.
    const month = error.details?.closedMonth;
    if (
      unsafe &&
      typeof month === 'string' &&
      error.details?.canOverride === true &&
      !options.closedMonthReason &&
      askClosedMonthReason
    ) {
      const reason = await askClosedMonthReason({ month, message: error.message });
      if (reason) return apiFetch<T>(path, { ...options, closedMonthReason: reason });
    }
    throw error;
  }
  if (res.status === 204) return undefined as T;
  if (options.parse === 'text') return (await res.text()) as T;
  if (options.parse === 'blob') return (await res.blob()) as T;
  return (await res.json()) as T;
}
