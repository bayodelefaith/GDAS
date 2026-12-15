import { type Dispatch, type SetStateAction, useCallback } from 'react';
import { useSearchParams } from 'react-router';

type UrlValue = string | number | boolean;

/**
 * Changes made in the same moment (a new filter and "back to page 1") are put together here before the address is
 * changed, so the second does not undo the first. Cleared once the moment has passed.
 */
let queued: URLSearchParams | null = null;

/**
 * `useState` for a list's search, filters and page number, kept in the page address (`?status=OPEN&page=3`). Opening a
 * record and pressing Back brings the list back exactly as it was; a refresh or a shared link shows the same list.
 * A value equal to its starting value is left out of the address, so plain lists keep plain addresses.
 */
export function useUrlState(
  key: string,
  initial: number,
): [number, Dispatch<SetStateAction<number>>];
export function useUrlState(
  key: string,
  initial: boolean,
): [boolean, Dispatch<SetStateAction<boolean>>];
export function useUrlState<T extends string = string>(
  key: string,
  initial: NoInfer<T>,
): [T, Dispatch<SetStateAction<T>>];
export function useUrlState<T extends UrlValue>(
  key: string,
  initial: T,
): [T, Dispatch<SetStateAction<T>>] {
  const [params, setParams] = useSearchParams();
  const raw = params.get(key);
  const value = (
    raw === null
      ? initial
      : typeof initial === 'number'
        ? Number.isFinite(Number(raw))
          ? Number(raw)
          : initial
        : typeof initial === 'boolean'
          ? raw === '1' || raw === 'true'
          : raw
  ) as T;

  const set = useCallback<Dispatch<SetStateAction<T>>>(
    (next) => {
      const base = new URLSearchParams(queued ?? params);
      const current = (() => {
        const r = base.get(key);
        if (r === null) return initial;
        if (typeof initial === 'number') return (Number(r) || initial) as T;
        if (typeof initial === 'boolean') return (r === '1' || r === 'true') as T;
        return r as T;
      })();
      const v = typeof next === 'function' ? (next as (prev: T) => T)(current) : next;
      // An empty choice ("All") is kept as `key=` when the list starts filtered, so it does not snap back to the default.
      if (v === initial) base.delete(key);
      else base.set(key, typeof v === 'boolean' ? (v ? '1' : '0') : String(v));
      if (!queued) queueMicrotask(() => (queued = null));
      queued = base;
      // Replace, not push: filtering is not a new page, so Back still leaves the list in one step.
      setParams(base, { replace: true, preventScrollReset: true });
    },
    [key, initial, params, setParams],
  );

  return [value, set];
}
