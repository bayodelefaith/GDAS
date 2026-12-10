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

  /** True when no answer came back at all (offline, or the server could not be reached). */
  get isNetwork(): boolean {
    return this.status === 0;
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
  /** Set on the repeat after signing in again, so an expired session is only handled once per request. */
  sessionRetried?: boolean;
  /** Extra headers (the field-mode entry headers, D37). */
  headers?: Record<string, string>;
}

/**
 * Called when the session has ended in the middle of work. Resolves true once the person has signed in again (the
 * request is then sent again), false if they chose to leave. Registered by the app shell (SessionExpiredDialog).
 */
type SessionExpired = () => Promise<boolean>;
let onSessionExpired: SessionExpired | null = null;
export function setSessionExpiredHandler(handler: SessionExpired | null): void {
  onSessionExpired = handler;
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

/** What a refusal says when the server gave no particular reason beyond "not allowed". */
export const REFUSED = 'Your role does not include this.';
/** The server's catch-all refusal wordings, replaced with REFUSED so no screen shows them as they are. */
const GENERIC_REFUSAL = /^(forbidden\.?|you do not have permission to do that\.?|)$/i;

/** True when the server refused because of the person's role or places (HTTP 403). */
export const isRefusal = (e: unknown): e is ApiError =>
  e instanceof ApiError && (e.status === 403 || e.code === ErrorCode.FORBIDDEN);

/** The server's particular reason for a refusal ("This sale belongs to another cashier."), or undefined if it gave none. */
export const refusalReason = (e: ApiError): string | undefined => {
  const m = e.message.trim();
  return m === REFUSED || GENERIC_REFUSAL.test(m) ? undefined : m;
};

async function toApiError(res: Response): Promise<ApiError> {
  try {
    const parsed = apiErrorSchema.safeParse(await res.json());
    if (parsed.success) {
      const { code, message, details, requestId } = parsed.data.error;
      const refused = res.status === 403 && GENERIC_REFUSAL.test(message.trim());
      return new ApiError(res.status, code, refused ? REFUSED : message, details, requestId);
    }
  } catch {
    // Not JSON (for example a proxy error page): fall through.
  }
  if (res.status === 403) return new ApiError(403, ErrorCode.FORBIDDEN, REFUSED);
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
      ...options.headers,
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
    try {
      return await fetch(buildUrl(path, options.query), {
        method,
        headers,
        credentials: 'same-origin',
        signal: options.signal,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') throw e;
      // No answer at all: the connection dropped or the server is down. Nothing reached the server.
      throw new ApiError(
        0,
        ErrorCode.INTERNAL,
        'GDAS could not be reached. Check your internet connection, then try again.',
        { network: true },
      );
    }
  };

  let token = unsafe ? await ensureCsrfToken() : undefined;
  let res = await attempt(token);

  // The session ran out while the person was working: let them sign in again where they are, then send this again.
  if (
    res.status === 401 &&
    onSessionExpired &&
    !path.startsWith('/auth/') &&
    !options.sessionRetried
  ) {
    const error = await toApiError(res.clone());
    if (error.code === ErrorCode.UNAUTHENTICATED && (await onSessionExpired()))
      return apiFetch<T>(path, { ...options, sessionRetried: true });
  }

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
