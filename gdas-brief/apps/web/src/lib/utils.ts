import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/**
 * True when the API sent at least one of these fields on any row. The server removes money fields for roles that may not see
 * them (docs/03 section 4), so the screen follows what arrived, never the role.
 */
export const sentAny = <T extends object>(rows: readonly T[], ...keys: (keyof T)[]): boolean =>
  rows.some((r) => keys.some((k) => r[k] !== undefined));

/** Names the browser tab "<page> · GDAS", so tabs, history and bookmarks say where each one goes. */
export function setPageTitle(page: string | undefined): void {
  document.title = page ? `${page} · GDAS` : 'GDAS Operations';
}
