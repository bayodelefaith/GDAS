import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  CloudUpload,
  Loader2,
  RotateCw,
  Smartphone,
  WifiOff,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { ConfirmDialog } from '@/components/common/common';
import { Sheet } from '@/components/common/Sheet';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ME_KEY, useAuth } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { othersWaiting, useFieldMode } from './FieldMode';
import { type OutboxEntry, useOutbox } from './outbox';
import { MAX_PIN_TRIES, isFieldRole } from './profile';
import { discardEntry, tryAgain, useSyncStatus } from './sync';

function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return online;
}

const PIN_RE = /^\d{4,6}$/;

/**
 * The top-bar pill for field work (D37): how many entries are waiting on this phone, whether they are being sent, and
 * anything the server refused. Opens the field sheet. Shown to farm managers and supply officers, and to anyone who has
 * entries waiting here.
 */
export function FieldStatusButton() {
  const { me } = useAuth();
  const outbox = useOutbox();
  const sync = useSyncStatus();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  if (!me) return null;
  const mine = outbox.filter((e) => e.userId === me.id);
  if (!isFieldRole(me.role) && mine.length === 0) return null;
  const waiting = mine.filter((e) => e.state === 'waiting').length;
  const refused = mine.filter((e) => e.state === 'refused').length;

  let icon = <CheckCircle2 className="size-4" aria-hidden />;
  let text = '';
  let name = 'Field mode: everything is sent';
  if (refused > 0) {
    icon = <AlertTriangle className="size-4" aria-hidden />;
    text = String(refused);
    name = `${refused} not saved. Open field mode`;
  } else if (sync.sending) {
    icon = <Loader2 className="size-4 animate-spin" aria-hidden />;
    text = String(waiting);
    name = `Sending ${waiting}`;
  } else if (waiting > 0) {
    icon = <CloudUpload className="size-4" aria-hidden />;
    text = String(waiting);
    name = `${waiting} waiting to send. Open field mode`;
  } else if (!online) {
    icon = <CloudOff className="size-4" aria-hidden />;
    name = 'No signal. Open field mode';
  }
  return (
    <>
      <button
        type="button"
        className={cn(
          'pill relative min-w-11 justify-center gap-1.5 px-3',
          refused > 0 && 'ring-2 ring-[var(--bad-fg)]',
        )}
        aria-label={name}
        onClick={() => setOpen(true)}
      >
        {icon}
        {text && <span className="tabular-nums">{text}</span>}
      </button>
      <FieldSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function EntryRow({ e, onDiscard }: { e: OutboxEntry; onDiscard?: () => void }) {
  return (
    <li className="grid gap-1.5 rounded-[13px] border border-line bg-surface p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13.5px] font-medium">{e.label}</p>
          <p className="text-[11.5px] text-ink-3">
            Recorded {dateTime(e.createdAt)}
            {e.files.length > 0 &&
              ` · ${e.files.length} photo${e.files.length === 1 ? '' : 's'} kept on this phone`}
          </p>
        </div>
      </div>
      {e.state === 'refused' && (
        <>
          <p role="alert" className="text-[12.5px] text-bad-fg">
            Not saved: {e.error}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button
              size="sm"
              variant="outline"
              className="w-full"
              onClick={() => void tryAgain(e.id)}
              aria-label={`Try again: ${e.label}`}
            >
              <RotateCw aria-hidden /> Try again
            </Button>
            <Button
              size="sm"
              variant="destructive-outline"
              className="w-full"
              onClick={onDiscard}
              aria-label={`Discard: ${e.label}`}
            >
              Discard
            </Button>
          </div>
        </>
      )}
    </li>
  );
}

/** What is waiting, what the server refused, and getting this phone ready to work without signal. */
export function FieldSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { me } = useAuth();
  const qc = useQueryClient();
  const field = useFieldMode();
  const outbox = useOutbox();
  const sync = useSyncStatus();
  const online = useOnline();
  const [discarding, setDiscarding] = useState<OutboxEntry | null>(null);
  const [discardError, setDiscardError] = useState<string | null>(null);
  if (!me) return null;
  const mine = outbox.filter((e) => e.userId === me.id);
  const waiting = mine.filter((e) => e.state === 'waiting');
  const refused = mine.filter((e) => e.state === 'refused');
  const others = othersWaiting(me.id);
  const ready = field.profile?.userId === me.id;

  const status = !online
    ? 'No signal. What you record is kept on this phone and sent by itself when there is signal.'
    : sync.blocked === 'signin'
      ? 'Your sign-in has ended. Sign in again to send what is waiting.'
      : sync.blocked === 'server'
        ? 'GDAS is not answering just now. Sending will be tried again shortly.'
        : sync.sending
          ? 'Sending…'
          : waiting.length > 0
            ? 'Waiting to be sent.'
            : 'Everything recorded on this phone has been sent.';

  return (
    <Sheet open={open} title="Field mode" onClose={onClose}>
      <p
        role="status"
        className={cn(
          'flex items-start gap-2 rounded-[13px] px-3 py-2.5 text-[13px]',
          online && !sync.blocked ? 'bg-surface-2' : 'bg-warn-bg text-warn-fg',
        )}
      >
        {online ? (
          <CloudUpload className="mt-0.5 size-4 shrink-0" aria-hidden />
        ) : (
          <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden />
        )}
        {status}
      </p>
      {sync.blocked === 'signin' && (
        <Button onClick={() => qc.setQueryData(ME_KEY, null)}>Sign in again</Button>
      )}

      {refused.length > 0 && (
        <section className="grid gap-2" aria-label="Not saved">
          <h3 className="text-[13px] font-semibold">Not saved ({refused.length})</h3>
          <p className="text-[12px] text-ink-3">
            GDAS refused these. Fix what it says (with signal, on the page itself), then discard the
            entry here; or try it again if the problem has been sorted out. The Admin and Operations
            Manager have been told.
          </p>
          <ul className="grid gap-2">
            {refused.map((e) => (
              <EntryRow key={e.id} e={e} onDiscard={() => setDiscarding(e)} />
            ))}
          </ul>
        </section>
      )}

      <section className="grid gap-2" aria-label="Waiting to send">
        <h3 className="text-[13px] font-semibold">Waiting to send ({waiting.length})</h3>
        {waiting.length === 0 ? (
          <p className="text-[12.5px] text-ink-3">Nothing is waiting.</p>
        ) : (
          <ul className="grid max-h-[40dvh] gap-2 overflow-y-auto">
            {waiting.map((e) => (
              <EntryRow key={e.id} e={e} />
            ))}
          </ul>
        )}
        {waiting.length > 0 && (
          <Button
            variant="outline"
            disabled={!online || sync.sending}
            onClick={() => void field.sendNow()}
          >
            <CloudUpload aria-hidden /> {sync.sending ? 'Sending…' : 'Send now'}
          </Button>
        )}
        {others.map((o) => (
          <p key={o.name} className="text-[12px] text-ink-3">
            {o.count} {o.count === 1 ? 'entry' : 'entries'} recorded by {o.name} wait for them to
            sign in on this phone.
          </p>
        ))}
      </section>

      {isFieldRole(me.role) && (
        <section className="grid gap-2 border-t border-line pt-4" aria-label="Work without signal">
          <h3 className="flex items-center gap-2 text-[13px] font-semibold">
            <Smartphone className="size-4" aria-hidden /> Work without signal
          </h3>
          {ready ? (
            <>
              <p className="text-[12.5px] text-ink-3">
                This phone is ready. Without signal, open GDAS and enter your field PIN.
                {field.profile?.downloadedAt
                  ? ` Your pages were last downloaded ${dateTime(field.profile.downloadedAt)}.`
                  : ''}{' '}
                Pages you open with signal are kept up to date by themselves.
              </p>
              <Button
                variant="outline"
                disabled={!online || !!field.downloading}
                onClick={() => void field.download()}
              >
                {field.downloading
                  ? `Downloading… ${field.downloading.done} of ${field.downloading.total}`
                  : 'Download my pages again'}
              </Button>
              <PinSetup label="Change the field PIN" submit="Save the new PIN" />
            </>
          ) : (
            <>
              <p className="text-[12.5px] text-ink-3">
                Choose a PIN of 4 to 6 numbers to open GDAS on this phone when there is no signal.
                It stays on this phone only. Your farm&apos;s pages are then downloaded so they open
                without signal.
              </p>
              <PinSetup submit="Get this phone ready" />
            </>
          )}
        </section>
      )}

      <Button variant="ghost" onClick={onClose}>
        Close
      </Button>

      <ConfirmDialog
        open={discarding !== null}
        title="Discard this entry?"
        body={
          discarding && (
            <>
              <p>
                <strong>{discarding.label}</strong> will be removed from this phone and will not be
                saved in GDAS.
              </p>
              {discardError && (
                <p role="alert" className="mt-2 text-bad-fg">
                  {discardError}
                </p>
              )}
            </>
          )
        }
        confirmLabel="Discard"
        destructive
        onConfirm={() => {
          if (!discarding) return;
          discardEntry(discarding.id)
            .then(() => {
              setDiscarding(null);
              setDiscardError(null);
            })
            .catch((e: unknown) =>
              setDiscardError(e instanceof Error ? e.message : 'It could not be discarded.'),
            );
        }}
        onCancel={() => {
          setDiscarding(null);
          setDiscardError(null);
        }}
      />
    </Sheet>
  );
}

function PinSetup({ label, submit }: { label?: string; submit: string }) {
  const field = useFieldMode();
  const online = useOnline();
  const [open, setOpen] = useState(!label);
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  if (!open)
    return (
      <Button variant="ghost" onClick={() => setOpen(true)}>
        {label}
      </Button>
    );
  const mismatch = again.length > 0 && again !== pin;
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!PIN_RE.test(pin) || pin !== again) return;
        setBusy(true);
        setError(null);
        field
          .setUp(pin)
          .then(() => {
            setDone(true);
            setPin('');
            setAgain('');
            if (label) setOpen(false);
          })
          .catch(() => setError('This phone could not save the PIN. Check it has free space.'))
          .finally(() => setBusy(false));
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <Field label="Field PIN" htmlFor="field-pin">
          <Input
            id="field-pin"
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={6}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
        <Field
          label="The PIN again"
          htmlFor="field-pin-again"
          error={mismatch ? 'The two PINs are not the same' : undefined}
        >
          <Input
            id="field-pin-again"
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={6}
            value={again}
            onChange={(e) => setAgain(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
      </div>
      {error && (
        <p role="alert" className="text-sm text-bad-fg">
          {error}
        </p>
      )}
      {done && !label && (
        <p role="status" className="text-[12.5px] text-ok-fg">
          This phone is ready for the field.
        </p>
      )}
      <Button type="submit" disabled={busy || !online || !PIN_RE.test(pin) || pin !== again}>
        {busy
          ? field.downloading
            ? `Downloading your pages… ${field.downloading.done} of ${field.downloading.total}`
            : 'Saving…'
          : submit}
      </Button>
      {!online && (
        <p className="text-[12px] text-ink-3">This needs signal, to download your pages.</p>
      )}
    </form>
  );
}

/**
 * Opening GDAS without signal (D37): the field PIN set on this phone, instead of a sign-in the server would have to
 * check. Too many wrong PINs and only signing in with signal will do.
 */
export function OfflineUnlock({ onRetry }: { onRetry: () => void }) {
  const field = useFieldMode();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<'wrong' | 'locked' | null>(
    field.profile && field.profile.failedTries >= MAX_PIN_TRIES ? 'locked' : null,
  );
  const name = field.profile?.me.name;
  const left = MAX_PIN_TRIES - (field.profile?.failedTries ?? 0);
  return (
    <div className="flex min-h-dvh items-center justify-center bg-surface-2 px-4">
      <div className="leaf-card grid w-full max-w-sm gap-4 p-6">
        <div className="flex items-center gap-2.5 text-base font-semibold">
          <img src="/gdas-logo.png" alt="" width={36} height={36} className="size-9" />
          GDAS Operations
        </div>
        <div>
          <h1 className="text-xl font-semibold tracking-[-0.02em]">No signal</h1>
          <p className="mt-1 text-[13.5px] text-ink-3">
            {name ? `${name}, enter` : 'Enter'} your field PIN to work on this phone. What you
            record is sent by itself when there is signal.
          </p>
        </div>
        {result === 'locked' ? (
          <p role="alert" className="banner warn">
            Too many wrong PINs. Sign in with your password when there is signal. Nothing you
            recorded has been lost.
          </p>
        ) : (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              setBusy(true);
              void field
                .unlock(pin)
                .then((r) => {
                  if (r !== 'ok') {
                    setResult(r);
                    setPin('');
                  }
                })
                .finally(() => setBusy(false));
            }}
          >
            <Field
              label="Field PIN"
              htmlFor="offline-pin"
              error={
                result === 'wrong'
                  ? `That PIN is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.`
                  : undefined
              }
            >
              <Input
                id="offline-pin"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                autoFocus
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
              />
            </Field>
            <Button type="submit" size="lg" disabled={busy || !PIN_RE.test(pin)}>
              Open GDAS
            </Button>
          </form>
        )}
        <Button variant="ghost" onClick={onRetry}>
          <RotateCw aria-hidden /> Try to connect again
        </Button>
      </div>
    </div>
  );
}

/** GDAS cannot be reached and this phone is not set up to work without signal. */
export function NoSignal({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-surface-2 px-4">
      <div className="leaf-card grid w-full max-w-sm gap-4 p-6 text-center">
        <WifiOff className="mx-auto size-8 text-ink-3" aria-hidden />
        <div>
          <h1 className="text-xl font-semibold tracking-[-0.02em]">GDAS cannot be reached</h1>
          <p className="mt-1 text-[13.5px] text-ink-3">
            Check the internet connection, then try again. Farm managers and supply officers can set
            a phone up to work without signal from Field mode, at the top of the screen.
          </p>
        </div>
        <Button onClick={onRetry}>
          <RotateCw aria-hidden /> Try again
        </Button>
      </div>
    </div>
  );
}

/** Entries for one place (a crop cycle's harvests, a supply order) still waiting on this phone, shown where they belong. */
export function WaitingHere({ path, startsWith = false }: { path: string; startsWith?: boolean }) {
  const outbox = useOutbox();
  const here = outbox.filter((e) => (startsWith ? e.path.startsWith(path) : e.path === path));
  if (here.length === 0) return null;
  return (
    <ul className="grid gap-1.5" aria-label="Waiting to send from this phone">
      {here.map((e) => (
        <li
          key={e.id}
          className="flex items-center justify-between gap-2 rounded-[11px] border border-dashed border-line-2 px-3 py-2 text-[12.5px]"
        >
          <span className="min-w-0 truncate">{e.label}</span>
          <span
            className={cn(
              'shrink-0 text-[11.5px] font-medium',
              e.state === 'refused' ? 'text-bad-fg' : 'text-ink-3',
            )}
          >
            {e.state === 'refused' ? 'Not saved' : 'Waiting to send'}
          </span>
        </li>
      ))}
    </ul>
  );
}
