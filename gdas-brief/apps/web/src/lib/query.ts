import {
  type QueryKey,
  useMutation,
  useQuery,
  keepPreviousData,
  useQueryClient,
} from '@tanstack/react-query';
import { ApiError, apiFetch, type RequestOptions } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { type Success, celebrate } from '@/lib/success';
import { newEntryId, type OutboxFile } from '@/offline/outbox';
import { isFieldRole } from '@/offline/profile';
import { type Queued, attachFiles, isQueued, queueEntry } from '@/offline/queue';

export type Query = Record<string, string | number | boolean | undefined>;

/** A GET with a stable cache key built from the path and its query. */
export function useGet<T>(
  path: string,
  query?: Query,
  opts: {
    enabled?: boolean;
    key?: QueryKey;
    /** Keep showing the last answer while a new query loads (a period or place switch), instead of emptying the screen. */
    keepPrevious?: boolean;
  } = {},
) {
  const clean = query
    ? Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== ''))
    : undefined;
  return useQuery({
    queryKey: opts.key ?? [path, clean],
    queryFn: () => apiFetch<T>(path, { query: clean as Query | undefined }),
    enabled: opts.enabled ?? true,
    ...(opts.keepPrevious ? { placeholderData: keepPreviousData } : {}),
  });
}

/**
 * A write. After it succeeds, every cached read whose path starts with one of `invalidate` is refetched, so lists and
 * detail pages never show stale numbers (stock, approvals).
 */
type Celebration = Omit<Success, 'id'>;

/**
 * A save. `success` (a message, or a function of the answer) shows a confirmation with what to do next once it worked;
 * use it where people need to know it went through, not for every small edit.
 */
/**
 * Lets a save be kept on the phone when there is no signal (D37, farm managers and supply officers only), for routes the
 * server marks `@OfflineCapable()`. `label` names it in the "waiting to send" list; `files` are photos picked without
 * signal, uploaded before the save (or later, from the phone); `onQueued` tidies the form as `onSuccess` would.
 */
export interface OfflineSave<TVars> {
  label: (vars: TVars) => string;
  files?: (vars: TVars) => OutboxFile[];
  onQueued?: (vars: TVars) => void;
}

const offlineNow = () => typeof navigator !== 'undefined' && navigator.onLine === false;

export function useAction<TRes = unknown, TVars = void>(
  request: (vars: TVars) => { path: string } & RequestOptions,
  opts: {
    invalidate?: string[];
    onSuccess?: (res: TRes, vars: TVars) => void;
    success?: Celebration | ((res: TRes, vars: TVars) => Celebration | null);
    offline?: OfflineSave<TVars>;
  } = {},
) {
  const qc = useQueryClient();
  const { me } = useAuth();
  return useMutation<TRes | Queued, Error, TVars>({
    // A save that can be kept on the phone must run without signal too (the library would otherwise hold it back).
    ...(opts.offline ? { networkMode: 'always' as const } : {}),
    mutationFn: async (vars: TVars) => {
      const { path, ...rest } = request(vars);
      const method = rest.method ?? 'POST';
      const field =
        opts.offline && me && isFieldRole(me.role) && method !== 'DELETE' && method !== 'GET';
      if (!field) return apiFetch<TRes>(path, { method: 'POST', ...rest });

      // Field mode: the live attempt carries the id the phone would resend with, so it is never saved twice.
      const id = newEntryId();
      let files = opts.offline!.files?.(vars) ?? [];
      const keep = () =>
        queueEntry(me, {
          id,
          label: opts.offline!.label(vars),
          method: method as 'POST' | 'PUT' | 'PATCH',
          path,
          ...(rest.body !== undefined ? { body: rest.body as Record<string, unknown> } : {}),
          files,
          invalidate: opts.invalidate ?? [],
        });
      if (offlineNow()) return keep();
      try {
        const body = await attachFiles(
          rest.body as Record<string, unknown> | undefined,
          files,
          (f) => {
            files = f;
          },
        );
        return await apiFetch<TRes>(path, {
          ...rest,
          method,
          ...(body !== undefined ? { body } : {}),
          headers: { ...rest.headers, 'X-Offline-Entry': id, 'X-Offline-Live': '1' },
        });
      } catch (e) {
        // No answer at all (or the photo could not be uploaded): keep it on the phone.
        if ((e instanceof ApiError && e.isNetwork) || (!(e instanceof ApiError) && offlineNow()))
          return keep();
        if (!(e instanceof ApiError) && files.some((f) => !f.uploadedId)) return keep();
        throw e;
      }
    },
    onSuccess: async (res, vars) => {
      if (isQueued(res)) {
        opts.offline?.onQueued?.(vars);
        celebrate({
          title: 'Saved on this phone',
          body:
            res.waiting === 1
              ? 'It will be sent by itself when there is signal.'
              : `It will be sent by itself when there is signal, with the other ${res.waiting - 1} waiting.`,
        });
        return;
      }
      await Promise.all(
        (opts.invalidate ?? []).map((p) =>
          qc.invalidateQueries({
            predicate: (q) =>
              typeof q.queryKey[0] === 'string' && (q.queryKey[0] as string).startsWith(p),
          }),
        ),
      );
      opts.onSuccess?.(res, vars);
      const c = typeof opts.success === 'function' ? opts.success(res, vars) : opts.success;
      if (c) celebrate(c);
    },
  }) as unknown as ReturnType<typeof useMutation<TRes, Error, TVars>>;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}
