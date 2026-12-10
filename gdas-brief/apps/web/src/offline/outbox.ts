import { useSyncExternalStore } from 'react';
import { fieldStore } from './store';

/** A photo or document kept on the phone until the entry is sent; uploaded first, then its id goes into `field`. */
export interface OutboxFile {
  /** The body field that takes the uploaded file's id: a list (`photoFileIds`) or a single id (`signatureFileId`). */
  field: string;
  multiple: boolean;
  purpose: string;
  name: string;
  type: string;
  blob: Blob;
  /** Set once uploaded, so a retry never uploads it twice. */
  uploadedId?: string;
}

export type OutboxState = 'waiting' | 'refused';

/** Something recorded without signal (D37), waiting on this phone to be sent. */
export interface OutboxEntry {
  /** Made on the phone; the server saves an entry with the same id only once. */
  id: string;
  userId: string;
  userName: string;
  /** When it was recorded, as the phone's clock saw it. */
  createdAt: string;
  /** What it is, in a few words, for the list ("Harvest: 120 kg, Plot A2"). */
  label: string;
  method: 'POST' | 'PUT' | 'PATCH';
  path: string;
  body?: Record<string, unknown>;
  files: OutboxFile[];
  /** Cached pages to refresh once it is saved. */
  invalidate: string[];
  state: OutboxState;
  /** Why the server refused it. */
  error?: string;
  attempts: number;
}

let entries: OutboxEntry[] = [];
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => {
  entries = [...entries].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  listeners.forEach((l) => l());
};

/** Reads what is waiting from the phone's storage. Safe to call more than once. */
export async function loadOutbox(): Promise<OutboxEntry[]> {
  if (!loaded) {
    const saved = await fieldStore().all<OutboxEntry>('outbox');
    const known = new Set(entries.map((e) => e.id));
    entries = [...entries, ...saved.filter((e) => !known.has(e.id))];
    loaded = true;
    emit();
  }
  return entries;
}

export function outboxEntries(): OutboxEntry[] {
  return entries;
}

export async function addToOutbox(entry: OutboxEntry): Promise<void> {
  // Written to the phone first: if that fails, the person is told and nothing is pretended to be saved.
  await fieldStore().put('outbox', entry.id, entry);
  entries = [...entries.filter((e) => e.id !== entry.id), entry];
  emit();
}

export async function updateOutbox(id: string, change: Partial<OutboxEntry>): Promise<void> {
  const current = entries.find((e) => e.id === id);
  if (!current) return;
  const next = { ...current, ...change };
  await fieldStore().put('outbox', id, next);
  entries = entries.map((e) => (e.id === id ? next : e));
  emit();
}

export async function removeFromOutbox(id: string): Promise<void> {
  await fieldStore().delete('outbox', id);
  entries = entries.filter((e) => e.id !== id);
  emit();
}

/** For tests. */
export function resetOutbox(): void {
  entries = [];
  loaded = false;
  emit();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Everything waiting on this phone, oldest first. */
export function useOutbox(): OutboxEntry[] {
  return useSyncExternalStore(
    subscribe,
    () => entries,
    () => entries,
  );
}

/** A fresh id for an entry: random, so two phones never make the same one. */
export function newEntryId(): string {
  // randomUUID needs a secure page (https); getRandomValues works everywhere.
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** The paths with something still waiting on this phone, so a page can show "waiting to send" instead of offering it again. */
export function useWaitingPaths(): Set<string> {
  const all = useOutbox();
  return new Set(all.map((e) => e.path));
}
