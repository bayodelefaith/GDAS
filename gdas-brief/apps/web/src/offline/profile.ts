import { type QueryClient, dehydrate, hydrate } from '@tanstack/react-query';
import { Role } from '@gdas/shared';
import type { Me } from '@/lib/auth';
import { fieldStore } from './store';

/** The roles that work away from signal and may record without it (D37). Stores stay online. */
export const FIELD_ROLES: readonly Role[] = [Role.FARM_MANAGER, Role.SUPPLY_OFFICER];
export const isFieldRole = (role: Role | undefined): boolean =>
  !!role && FIELD_ROLES.includes(role);

/** How long data saved on the phone is kept for pages opened without signal. */
export const FIELD_CACHE_MS = 14 * 24 * 3600_000;
const ITERATIONS = 150_000;
export const MAX_PIN_TRIES = 5;

/**
 * This phone set up for one person's field work: who they are (as the server last said), and a hash of the PIN that
 * opens GDAS here without signal. The PIN never leaves the phone and is not their sign-in PIN or password.
 */
export interface FieldProfile {
  userId: string;
  me: Me;
  salt: string;
  pinHash: string;
  iterations: number;
  setUpAt: string;
  /** When the farm's or supply work's data was last downloaded in full. */
  downloadedAt: string | null;
  failedTries: number;
}

const PROFILE = 'profile';
const cacheKey = (userId: string) => `cache:${userId}`;

const b64 = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function hashPin(pin: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    key,
    256,
  );
  return b64(bits);
}

export const loadProfile = () => fieldStore().get<FieldProfile>('kv', PROFILE);

export async function setUpProfile(me: Me, pin: string): Promise<FieldProfile> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const previous = await loadProfile();
  const profile: FieldProfile = {
    userId: me.id,
    me,
    salt: b64(salt),
    pinHash: await hashPin(pin, salt, ITERATIONS),
    iterations: ITERATIONS,
    setUpAt: new Date().toISOString(),
    downloadedAt: previous?.userId === me.id ? previous.downloadedAt : null,
    failedTries: 0,
  };
  // One person's field data per phone: setting up someone else removes the last person's saved pages (never their
  // unsent entries, which stay until that person signs in here again).
  if (previous && previous.userId !== me.id)
    await fieldStore().delete('kv', cacheKey(previous.userId));
  await fieldStore().put('kv', PROFILE, profile);
  return profile;
}

export async function updateProfile(change: Partial<FieldProfile>): Promise<void> {
  const p = await loadProfile();
  if (p) await fieldStore().put('kv', PROFILE, { ...p, ...change });
}

/** Checks the PIN. Too many wrong tries and the phone stops offering it: signing in with signal is then the way back. */
export async function checkPin(pin: string): Promise<'ok' | 'wrong' | 'locked'> {
  const p = await loadProfile();
  if (!p || p.failedTries >= MAX_PIN_TRIES) return 'locked';
  const ok = (await hashPin(pin, unb64(p.salt), p.iterations)) === p.pinHash;
  await updateProfile({ failedTries: ok ? 0 : p.failedTries + 1 });
  if (ok) return 'ok';
  return p.failedTries + 1 >= MAX_PIN_TRIES ? 'locked' : 'wrong';
}

/** Signing out removes this person's saved pages and PIN from the phone. Unsent entries stay (see the outbox). */
export async function forgetPhone(): Promise<void> {
  const p = await loadProfile();
  if (p) await fieldStore().delete('kv', cacheKey(p.userId));
  await fieldStore().delete('kv', PROFILE);
}

// ------------------------------------------------------------------ the saved copy of the pages' data

interface SavedCache {
  savedAt: string;
  state: ReturnType<typeof dehydrate>;
}

/** Keeps a copy of what the person's pages have loaded, so the same pages open without signal. */
export function persistQueries(qc: QueryClient, userId: string): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const save = () => {
    timer = null;
    const state = dehydrate(qc, {
      shouldDehydrateQuery: (q) =>
        q.state.status === 'success' &&
        q.queryKey[0] !== 'me' &&
        !(typeof q.queryKey[0] === 'string' && q.queryKey[0].startsWith('/auth')),
    });
    void fieldStore()
      .put('kv', cacheKey(userId), {
        savedAt: new Date().toISOString(),
        state,
      } satisfies SavedCache)
      .catch(() => undefined);
  };
  const unsubscribe = qc.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    if (!timer) timer = setTimeout(save, 2000);
  });
  return () => {
    unsubscribe();
    if (timer) {
      clearTimeout(timer);
      save();
    }
  };
}

/** Puts the saved copy back into the app's cache. Returns when it was saved, or null if there is none. */
export async function restoreQueries(qc: QueryClient, userId: string): Promise<string | null> {
  const saved = await fieldStore().get<SavedCache>('kv', cacheKey(userId));
  if (!saved) return null;
  if (Date.now() - Date.parse(saved.savedAt) > FIELD_CACHE_MS) {
    await fieldStore().delete('kv', cacheKey(userId));
    return null;
  }
  hydrate(qc, saved.state);
  return saved.savedAt;
}
