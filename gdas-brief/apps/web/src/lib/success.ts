import { useSyncExternalStore } from 'react';

/** A link to the obvious next thing to do after something worked. */
export interface NextStep {
  label: string;
  to: string;
}
export interface Success {
  id: number;
  title: string;
  body?: string;
  next?: NextStep[];
}

let items: Success[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/**
 * Says that something worked: a short, warm confirmation with what to do next (shown by SuccessToaster in the app
 * shell). Use it for things worth noticing (a sale, an order sent, a payroll approved), not for every small save.
 */
export function celebrate(s: Omit<Success, 'id'>): number {
  const id = ++seq;
  items = [...items.slice(-2), { ...s, id }];
  emit();
  return id;
}

export function dismiss(id: number): void {
  items = items.filter((i) => i.id !== id);
  emit();
}

export function useSuccesses(): Success[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => items,
    () => items,
  );
}

/** For tests: start with no confirmations showing. */
export function clearSuccesses(): void {
  items = [];
  emit();
}
