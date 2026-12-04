import { type QueryKey, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, type RequestOptions } from '@/lib/api-client';
import { type Success, celebrate } from '@/lib/success';

export type Query = Record<string, string | number | boolean | undefined>;

/** A GET with a stable cache key built from the path and its query. */
export function useGet<T>(
  path: string,
  query?: Query,
  opts: { enabled?: boolean; key?: QueryKey } = {},
) {
  const clean = query
    ? Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== ''))
    : undefined;
  return useQuery({
    queryKey: opts.key ?? [path, clean],
    queryFn: () => apiFetch<T>(path, { query: clean as Query | undefined }),
    enabled: opts.enabled ?? true,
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
export function useAction<TRes = unknown, TVars = void>(
  request: (vars: TVars) => { path: string } & RequestOptions,
  opts: {
    invalidate?: string[];
    onSuccess?: (res: TRes, vars: TVars) => void;
    success?: Celebration | ((res: TRes, vars: TVars) => Celebration | null);
  } = {},
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: TVars) => {
      const { path, ...rest } = request(vars);
      return apiFetch<TRes>(path, { method: 'POST', ...rest });
    },
    onSuccess: async (res, vars) => {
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
  });
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}
