import type { QueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { ApiError, apiFetch } from '@/lib/api-client';
import {
  type OutboxEntry,
  loadOutbox,
  outboxEntries,
  removeFromOutbox,
  updateOutbox,
} from './outbox';
import { attachFiles } from './queue';

/** Why sending stopped, if it did: no signal, the sign-in ran out, or the server is having trouble. */
export type SyncBlock = 'offline' | 'signin' | 'server' | null;
export interface SyncStatus {
  sending: boolean;
  blocked: SyncBlock;
  lastSentAt: string | null;
}

let status: SyncStatus = { sending: false, blocked: null, lastSentAt: null };
const listeners = new Set<() => void>();
const set = (change: Partial<SyncStatus>) => {
  status = { ...status, ...change };
  listeners.forEach((l) => l());
};

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => status,
    () => status,
  );
}

/** For tests. */
export function resetSyncStatus(): void {
  status = { sending: false, blocked: null, lastSentAt: null };
  listeners.forEach((l) => l());
}

const refreshAfter = (qc: QueryClient, prefixes: string[]) =>
  Promise.all(
    prefixes.map((p) =>
      qc.invalidateQueries({
        predicate: (q) => typeof q.queryKey[0] === 'string' && q.queryKey[0].startsWith(p),
      }),
    ),
  );

type Outcome = 'saved' | 'refused' | 'skip' | Exclude<SyncBlock, null>;

async function sendOne(entry: OutboxEntry, qc: QueryClient): Promise<Outcome> {
  try {
    const body = await attachFiles(entry.body, entry.files, (files) =>
      updateOutbox(entry.id, { files }),
    );
    await apiFetch(entry.path, {
      method: entry.method,
      ...(body !== undefined ? { body } : {}),
      // Never opens the "signed out" dialog from the background: the list says to sign in instead.
      sessionRetried: true,
      // Routes that also want the one-day key get the same id.
      idempotencyKey: entry.id,
      headers: {
        'X-Offline-Entry': entry.id,
        'X-Offline-Recorded-At': entry.createdAt,
        'X-Offline-Label': encodeURIComponent(entry.label),
      },
    });
    await removeFromOutbox(entry.id);
    await refreshAfter(qc, entry.invalidate);
    return 'saved';
  } catch (e) {
    if (!(e instanceof ApiError)) {
      // The photo upload itself failed (storage could not be reached): try again later.
      return navigator.onLine ? 'server' : 'offline';
    }
    if (e.isNetwork) return 'offline';
    if (e.status === 401) return 'signin';
    if (e.status >= 500 || e.status === 429) return 'server';
    const offline = (e.details as { offline?: string } | undefined)?.offline;
    if (offline === 'IN_PROGRESS') return 'skip';
    if (offline === 'DISCARDED') {
      await removeFromOutbox(entry.id);
      return 'skip';
    }
    await updateOutbox(entry.id, {
      state: 'refused',
      error: e.message,
      attempts: entry.attempts + 1,
    });
    return 'refused';
  }
}

let running: Promise<void> | null = null;

/**
 * Sends what is waiting, oldest first, for the person signed in now (never someone else's entries). Stops at the first
 * sign that nothing will get through (no signal, signed out, server trouble) and keeps the rest for next time. A refused
 * entry is kept, marked, and skipped until the person tries it again or discards it.
 */
export function sendWaiting(qc: QueryClient, userId: string): Promise<void> {
  if (running) return running;
  running = (async () => {
    await loadOutbox();
    const mine = outboxEntries().filter((e) => e.userId === userId && e.state === 'waiting');
    if (mine.length === 0) {
      set({ blocked: null });
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      set({ blocked: 'offline' });
      return;
    }
    set({ sending: true, blocked: null });
    let blocked: SyncBlock = null;
    let sent = false;
    for (const entry of mine) {
      const outcome = await sendOne(entry, qc);
      if (outcome === 'saved') sent = true;
      if (outcome === 'offline' || outcome === 'signin' || outcome === 'server') {
        blocked = outcome;
        break;
      }
    }
    set({
      sending: false,
      blocked,
      ...(sent ? { lastSentAt: new Date().toISOString() } : {}),
    });
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Puts a refused entry back in line, after the person has fixed whatever was wrong (or to simply try again). */
export async function tryAgain(id: string): Promise<void> {
  await updateOutbox(id, { state: 'waiting', error: undefined });
}

/** Drops an entry from this phone, and tells the server so the office stops seeing it as outstanding. */
export async function discardEntry(id: string): Promise<void> {
  try {
    await apiFetch(`/offline-entries/${id}/discard`, { method: 'POST', sessionRetried: true });
  } catch (e) {
    // Without signal it is still dropped here; the office list catches up when the server next hears of it.
    if (!(e instanceof ApiError) || !(e.isNetwork || e.status === 401)) throw e;
  }
  await removeFromOutbox(id);
}
