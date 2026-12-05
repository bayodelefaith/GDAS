import { useIsFetching, useIsMutating } from '@tanstack/react-query';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { CheckCircle2, Clock, WifiOff, X } from 'lucide-react';
import { ErrorNote } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ApiError, apiFetch, setSessionExpiredHandler } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { dropDraft, restoreDraft, saveDraft } from '@/lib/drafts';
import { celebrate, dismiss, useSuccesses } from '@/lib/success';
import { isFieldRole } from '@/offline/profile';

/**
 * A thin bar along the top while anything loads or saves, so a slow connection shows progress instead of a still
 * screen. It waits 400 ms, so quick answers do not flicker.
 */
export function GlobalProgress() {
  const busy = useIsFetching() + useIsMutating() > 0;
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(() => setDelayed(true), 400);
    return () => {
      clearTimeout(t);
      setDelayed(false);
    };
  }, [busy]);
  if (!busy || !delayed) return null;
  return <div className="top-progress" role="progressbar" aria-label="Loading" aria-busy="true" />;
}

/** Says plainly when the device has lost its connection, and when it is back. */
export function OfflineBanner() {
  const { me } = useAuth();
  // Farm managers and supply officers save to the phone without signal (field mode, D37); everyone else waits.
  const field = isFieldRole(me?.role);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [back, setBack] = useState(false);
  useEffect(() => {
    const up = () => {
      setOnline(true);
      setBack(true);
      setTimeout(() => setBack(false), 4000);
    };
    const down = () => {
      setOnline(false);
      setBack(false);
    };
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  if (online && !back) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed inset-x-0 bottom-0 z-50 flex items-center justify-center gap-2 px-4 py-2.5 text-[13px] font-medium ${online ? 'bg-ok-bg text-ok-fg' : 'bg-warn-bg text-warn-fg'}`}
    >
      {online ? (
        <>
          <CheckCircle2 className="size-4" aria-hidden /> Back online.
        </>
      ) : (
        <>
          <WifiOff className="size-4" aria-hidden />{' '}
          {field
            ? 'No signal. What you save is kept on this phone and sent when the signal is back.'
            : 'You are offline. What you have typed stays on this page; save it when the connection is back.'}
        </>
      )}
    </div>
  );
}

/** The confirmations from `celebrate`: a tick that pops, what happened, and links to what to do next. */
export function SuccessToaster() {
  const items = useSuccesses();
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-3 bottom-3 z-50 grid gap-2 sm:inset-x-auto sm:right-4 sm:w-96"
    >
      {items.map((s) => (
        <Toast key={s.id} id={s.id} title={s.title} body={s.body} next={s.next} />
      ))}
    </div>
  );
}

function Toast({
  id,
  title,
  body,
  next,
}: {
  id: number;
  title: string;
  body?: string;
  next?: { label: string; to: string }[];
}) {
  const [hold, setHold] = useState(false);
  useEffect(() => {
    if (hold) return;
    // Long enough to read and choose a next step; it stays while the pointer or focus is on it.
    const t = setTimeout(() => dismiss(id), next?.length ? 10000 : 6000);
    return () => clearTimeout(t);
  }, [hold, id, next]);
  return (
    <div
      role="status"
      className="toast-in pointer-events-auto rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-lg)]"
      onMouseEnter={() => setHold(true)}
      onMouseLeave={() => setHold(false)}
      onFocus={() => setHold(true)}
      onBlur={() => setHold(false)}
    >
      <div className="flex items-start gap-3">
        <span className="celebrate-pop flex size-9 shrink-0 items-center justify-center rounded-full bg-ok-bg text-ok-fg">
          <CheckCircle2 className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{title}</p>
          {body && <p className="mt-0.5 text-[13px] text-ink-2">{body}</p>}
          {next && next.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {next.map((n) => (
                <Button key={n.to} asChild size="sm" variant="outline">
                  <Link to={n.to} onClick={() => dismiss(id)}>
                    {n.label}
                  </Link>
                </Button>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          className="-m-2 flex size-10 shrink-0 items-center justify-center rounded-full text-ink-3 hover:bg-surface-2"
          aria-label="Close"
          onClick={() => dismiss(id)}
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}

/**
 * When the session ends in the middle of work, everything typed on the page is kept and the person signs in again
 * right here, in a dialog over the page; then what they were doing carries on (the request that failed is sent again).
 * If they choose to leave instead, their typing is kept and put back when they return to the page after signing in.
 */
export function SessionExpiredDialog() {
  const { me, refresh } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState(0);
  const waiting = useRef<((ok: boolean) => void)[]>([]);
  const path = location.pathname + location.search;
  const pathRef = useRef(path);
  useEffect(() => {
    pathRef.current = path;
  }, [path]);

  const handler = useCallback(() => {
    setKept(saveDraft(pathRef.current));
    setOpen(true);
    return new Promise<boolean>((resolve) => waiting.current.push(resolve));
  }, []);
  useEffect(() => {
    if (!me) return;
    setSessionExpiredHandler(handler);
    return () => setSessionExpiredHandler(null);
  }, [me, handler]);

  // Back on a page after signing in: put back what was typed there, once its fields have appeared.
  useEffect(() => {
    const timers = [300, 1200, 3000].map((ms) =>
      setTimeout(() => {
        const n = restoreDraft(path);
        if (n > 0) {
          timers.forEach(clearTimeout);
          celebrate({
            title: 'Your work is back',
            body: `We kept what you had typed (${n} ${n === 1 ? 'field' : 'fields'}) when your session ended. Check it, then save.`,
          });
        }
      }, ms),
    );
    return () => timers.forEach(clearTimeout);
  }, [path]);

  const finish = (ok: boolean) => {
    setOpen(false);
    const all = waiting.current;
    waiting.current = [];
    all.forEach((r) => r(ok));
  };

  if (!open || !me) return null;
  return (
    <ReSignIn
      identifier={me.email ?? me.phone ?? ''}
      name={me.name}
      kept={kept}
      onSignedIn={async () => {
        // Signed in where they were: the page still holds their typing, so the kept copy is not needed.
        dropDraft(pathRef.current);
        await refresh();
        finish(true);
      }}
      onLeave={() => {
        finish(false);
        navigate(`/login?resume=1&next=${encodeURIComponent(pathRef.current)}`);
      }}
    />
  );
}

function ReSignIn({
  identifier,
  name,
  kept,
  onSignedIn,
  onLeave,
}: {
  identifier: string;
  name: string;
  kept: number;
  onSignedIn: () => void | Promise<void>;
  onLeave: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [step, setStep] = useState<'password' | 'code'>('password');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) {
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
    }
  }, []);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (step === 'password') {
        const r = await apiFetch<{ requires2fa: boolean }>('/auth/login', {
          method: 'POST',
          body: { identifier, password },
        });
        if (r.requires2fa) {
          setStep('code');
          return;
        }
      } else {
        await apiFetch('/auth/2fa/verify', { method: 'POST', body: { code: code.trim() } });
      }
      await onSignedIn();
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 401 && step === 'password'
          ? new ApiError(400, e.code, 'That password is not right. Try again.')
          : e,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      data-no-draft
      onCancel={(e) => e.preventDefault()}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-[20px] border-0 bg-surface p-0 text-ink shadow-[var(--shadow-lg)] backdrop:bg-[rgba(13,16,12,.45)] backdrop:backdrop-blur-[2px]"
    >
      <form
        className="grid gap-4 p-[22px]"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-warn-bg text-warn-fg">
            <Clock className="size-5" aria-hidden />
          </span>
          <div>
            <h2 id={titleId} className="text-lg font-semibold tracking-[-0.01em]">
              Your session has ended
            </h2>
            <p className="mt-1 text-[13px] text-ink-2">
              For safety, GDAS signs you out after a while.{' '}
              {kept > 0
                ? `What you typed on this page is kept. Sign in again, ${name}, and carry on where you were.`
                : `Sign in again, ${name}, and carry on where you were.`}
            </p>
          </div>
        </div>
        {step === 'password' ? (
          <Field label="Password" htmlFor="reauth-password">
            <Input
              id="reauth-password"
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        ) : (
          <Field
            label="Code from your authenticator app"
            htmlFor="reauth-code"
            hint="The six digits it shows now."
          >
            <Input
              id="reauth-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </Field>
        )}
        <ErrorNote error={error} />
        <div className="flex flex-wrap justify-end gap-2 [&>*]:flex-auto sm:[&>*]:flex-none">
          <Button type="button" variant="outline" onClick={onLeave} disabled={busy}>
            Sign out instead
          </Button>
          <Button
            type="submit"
            disabled={busy || (step === 'password' ? !password : code.trim().length < 6)}
          >
            {busy ? 'Signing in…' : step === 'password' ? 'Sign in and carry on' : 'Confirm'}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
