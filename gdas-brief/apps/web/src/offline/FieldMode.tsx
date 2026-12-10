import { onlineManager, useQueryClient } from '@tanstack/react-query';
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { ME_KEY, type Me, useAuth } from '@/lib/auth';
import { loadOutbox, outboxEntries, useOutbox } from './outbox';
import {
  FIELD_CACHE_MS,
  type FieldProfile,
  checkPin,
  forgetPhone,
  isFieldRole,
  loadProfile,
  persistQueries,
  restoreQueries,
  setUpProfile,
  updateProfile,
} from './profile';
import { downloadForField } from './prefetch';
import { sendWaiting } from './sync';

interface FieldModeState {
  /** False until the phone's storage has been read. */
  ready: boolean;
  /** This phone's field set-up, if any (for whoever set it up last). */
  profile: FieldProfile | null;
  /** Opens GDAS without signal with the field PIN. */
  unlock: (pin: string) => Promise<'ok' | 'wrong' | 'locked'>;
  /** Sets this phone up for the signed-in person and downloads their pages. */
  setUp: (pin: string) => Promise<void>;
  download: () => Promise<{ done: number; failed: number }>;
  downloading: { done: number; total: number } | null;
  /** On sign-out: the saved pages and PIN go; unsent entries stay. */
  forget: () => Promise<void>;
  sendNow: () => Promise<void>;
}

const FieldModeContext = createContext<FieldModeState | null>(null);
const SEND_EVERY_MS = 30_000;

/**
 * Field mode (D37): keeps a farm manager's or supply officer's pages and unsent entries on the phone, sends the entries
 * whenever there is signal, and opens GDAS without signal with a PIN. Does nothing for other roles beyond sending any
 * entries they may have left on this phone.
 */
export function FieldModeProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { me } = useAuth();
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<FieldProfile | null>(null);
  const [downloading, setDownloading] = useState<{ done: number; total: number } | null>(null);
  const outbox = useOutbox();
  const field = !!me && isFieldRole(me.role);

  useEffect(() => {
    // The query library assumes it is online until told otherwise: tell it now, so a cold start without signal shows the
    // saved pages instead of trying (and failing) to fetch each one.
    if (typeof navigator !== 'undefined') onlineManager.setOnline(navigator.onLine !== false);
    let live = true;
    void Promise.all([loadProfile().catch(() => undefined), loadOutbox().catch(() => [])]).then(
      ([p]) => {
        if (!live) return;
        setProfile(p ?? null);
        setReady(true);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  // Pages loaded with signal are kept on the phone for two weeks, so the same pages open without it.
  useEffect(() => {
    if (!field) return;
    const defaults = qc.getDefaultOptions();
    qc.setDefaultOptions({ ...defaults, queries: { ...defaults.queries, gcTime: FIELD_CACHE_MS } });
  }, [field, qc]);
  useEffect(() => {
    if (!me || !field || profile?.userId !== me.id) return;
    return persistQueries(qc, me.id);
  }, [me, field, profile?.userId, qc]);
  // Keep the saved "who am I" current, so the PIN opens GDAS with today's permissions.
  useEffect(() => {
    if (!me || profile?.userId !== me.id || profile.me === me) return;
    void updateProfile({ me });
  }, [me, profile]);

  const sendNow = useCallback(async () => {
    if (me) await sendWaiting(qc, me.id);
  }, [me, qc]);
  const waiting = outbox.some((e) => e.userId === me?.id && e.state === 'waiting');
  useEffect(() => {
    if (!me) return;
    void sendNow();
    const onOnline = () => void sendNow();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [me, sendNow]);
  useEffect(() => {
    if (!me || !waiting) return;
    const timer = setInterval(() => {
      if (navigator.onLine) void sendNow();
    }, SEND_EVERY_MS);
    return () => clearInterval(timer);
  }, [me, waiting, sendNow]);

  const unlock = useCallback(
    async (pin: string) => {
      const p = await loadProfile();
      if (!p) return 'locked' as const;
      const result = await checkPin(pin);
      setProfile((await loadProfile()) ?? null);
      if (result !== 'ok') return result;
      const defaults = qc.getDefaultOptions();
      qc.setDefaultOptions({
        ...defaults,
        queries: { ...defaults.queries, gcTime: FIELD_CACHE_MS },
      });
      await restoreQueries(qc, p.userId);
      qc.setQueryData<Me | null>(ME_KEY, p.me);
      return 'ok' as const;
    },
    [qc],
  );

  const download = useCallback(async () => {
    if (!me) return { done: 0, failed: 0 };
    setDownloading({ done: 0, total: 1 });
    try {
      const r = await downloadForField(qc, me, (done, total) => setDownloading({ done, total }));
      if (r.done > 0) {
        await updateProfile({ downloadedAt: new Date().toISOString() });
        setProfile((await loadProfile()) ?? null);
      }
      return r;
    } finally {
      setDownloading(null);
    }
  }, [me, qc]);

  const setUp = useCallback(
    async (pin: string) => {
      if (!me) return;
      setProfile(await setUpProfile(me, pin));
      await download();
    },
    [me, download],
  );

  const forget = useCallback(async () => {
    await forgetPhone();
    setProfile(null);
  }, []);

  const value = useMemo<FieldModeState>(
    () => ({ ready, profile, unlock, setUp, download, downloading, forget, sendNow }),
    [ready, profile, unlock, setUp, download, downloading, forget, sendNow],
  );
  return <FieldModeContext.Provider value={value}>{children}</FieldModeContext.Provider>;
}

export function useFieldMode(): FieldModeState {
  const ctx = useContext(FieldModeContext);
  if (!ctx) throw new Error('useFieldMode must be used inside FieldModeProvider');
  return ctx;
}

/** Entries on this phone recorded by someone other than the person signed in now. */
export function othersWaiting(userId: string | undefined) {
  const byName = new Map<string, number>();
  for (const e of outboxEntries())
    if (e.userId !== userId) byName.set(e.userName, (byName.get(e.userName) ?? 0) + 1);
  return [...byName.entries()].map(([name, count]) => ({ name, count }));
}
