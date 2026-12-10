import { Link, useSearchParams } from 'react-router';
import { useState } from 'react';
import { KeyRound, LogOut, Monitor, Smartphone, Tablet } from 'lucide-react';
import { ConfirmDialog, ErrorNote, Loading } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { NotificationPreferencesList } from '@/features/notifications/NotificationPages';
import { useAuth } from '@/lib/auth';
import { ago, dateTime, label } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { ChangePasswordForm } from './LoginPage';

interface SessionRow {
  ref: string;
  current: boolean;
  device: string;
  ip: string | null;
  signedInAt: string;
  lastSeenAt: string;
}
interface LoginEvent {
  id: string;
  at: string;
  ip: string | null;
  userAgent: string | null;
  success: boolean;
  reason: string | null;
}

const TABS = [
  ['general', 'General'],
  ['security', 'Security'],
  ['notifications', 'Notifications'],
] as const;
type Tab = (typeof TABS)[number][0];

/** Account and security (templates/settings.html): your sign-in details, PIN, devices and alerts. */
export function ProfilePage() {
  const { me } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.some(([k]) => k === params.get('tab'))
    ? (params.get('tab') as Tab)
    : 'general';
  if (!me) return null;
  return (
    <section className="leaf-card p-[18px] sm:p-6" aria-labelledby="acct-title">
      <h1 id="acct-title" className="text-[20px] font-semibold tracking-[-0.01em]">
        Account and security
      </h1>
      <p className="text-[12.5px] text-ink-3">Your sign-in details and devices</p>
      <div role="tablist" aria-label="Account sections" className="tabs mb-1 mt-4">
        {TABS.map(([k, text]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setParams(k === 'general' ? {} : { tab: k })}
          >
            {text}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={TABS.find(([k]) => k === tab)![1]}>
        {tab === 'general' && <General />}
        {tab === 'security' && <Security />}
        {tab === 'notifications' && (
          <div className="pt-4">
            <NotificationPreferencesList />
          </div>
        )}
      </div>
    </section>
  );
}

/** One setting: what it is on the left, its value and action on the right. */
function Row({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="grid gap-3 border-b border-line-2 py-4 last:border-0 sm:grid-cols-[1fr_auto] sm:items-start">
      <div className="min-w-0">
        <h2 className="text-[14px] font-medium">{title}</h2>
        {hint && <div className="mt-0.5 max-w-xl text-[12.5px] text-ink-3">{hint}</div>}
      </div>
      {children && (
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">{children}</div>
      )}
    </div>
  );
}

function General() {
  const { me, refresh } = useAuth();
  const [open, setOpen] = useState<'password' | 'pin' | null>(null);
  const [done, setDone] = useState<string | null>(null);
  if (!me) return null;
  return (
    <div>
      {done && (
        <p role="status" className="mt-3 rounded-md bg-ok-bg px-3 py-2 text-[13px] text-ok-fg">
          {done}
        </p>
      )}
      <Row
        title="Email address"
        hint={
          me.role === 'ADMIN'
            ? 'Used to sign in and to receive approvals and summaries. Change it under Users.'
            : 'Used to sign in and to receive approvals and summaries. Ask the Admin to change it.'
        }
      >
        <span className="text-[13px]">{me.email ?? '—'}</span>
        {me.role === 'ADMIN' && (
          <Button variant="outline" size="sm" asChild>
            <Link to="/settings/users">Edit</Link>
          </Button>
        )}
      </Row>
      {me.phone && (
        <Row title="Phone number" hint="You can also sign in with it.">
          <span className="text-[13px]">{me.phone}</span>
        </Row>
      )}
      <Row title="Role" hint="What you can see and do. The Admin sets it.">
        <span className="text-[13px]">{label(me.role)}</span>
        {me.isAdvisor && <Badge tone="info">Advisor</Badge>}
      </Row>
      <Row
        title="Password"
        hint="At least 10 characters. Changing it signs you out on other devices."
      >
        <Button
          variant="outline"
          size="sm"
          aria-expanded={open === 'password'}
          onClick={() => setOpen(open === 'password' ? null : 'password')}
        >
          <KeyRound aria-hidden /> Change password
        </Button>
      </Row>
      {open === 'password' && (
        <div className="max-w-md pb-4">
          <ChangePasswordForm
            onDone={() => {
              setOpen(null);
              setDone('Your password is changed. Your other devices are signed out.');
            }}
          />
        </div>
      )}
      <Row
        title="Two-step verification"
        hint={
          me.twoFactorOn
            ? 'A 6-digit code from an authenticator app at every sign-in. Required for Admin and Operations manager accounts.'
            : 'Switched off for everyone by GDAS. Your account is still locked after 5 wrong passwords, and new devices are reported.'
        }
      >
        <Badge tone={me.twoFactorOn && me.totpEnabled ? 'good' : 'neutral'}>
          {me.twoFactorOn && me.totpEnabled ? 'On' : 'Off'}
        </Badge>
      </Row>
      <Row
        title="POS PIN"
        hint="A 4 to 6 digit PIN to switch cashier on a shared store tablet, and to approve at the till."
      >
        <Badge tone={me.hasPin ? 'good' : 'neutral'}>{me.hasPin ? 'Set' : 'Not set'}</Badge>
        <Button
          variant="outline"
          size="sm"
          aria-expanded={open === 'pin'}
          onClick={() => setOpen(open === 'pin' ? null : 'pin')}
        >
          {me.hasPin ? 'Reset PIN' : 'Set PIN'}
        </Button>
      </Row>
      {open === 'pin' && (
        <PinForm
          hasPin={me.hasPin}
          onDone={() => {
            setOpen(null);
            setDone('Your PIN is saved.');
            void refresh();
          }}
        />
      )}
      <Devices />
    </div>
  );
}

function PinForm({ hasPin, onDone }: { hasPin: boolean; onDone: () => void }) {
  const [pin, setPin] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const save = useAction<unknown, void>(
    () => ({ path: '/auth/pin/set', body: { pin, ...(hasPin ? { currentPassword } : {}) } }),
    { onSuccess: onDone },
  );
  return (
    <form
      className="grid max-w-md gap-3 pb-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {hasPin && (
        <Field
          label="Your password"
          htmlFor="pin-password"
          hint="Needed to change an existing PIN."
        >
          <Input
            id="pin-password"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
        </Field>
      )}
      <Field label={hasPin ? 'New PIN' : 'PIN'} htmlFor="pin-new">
        <Input
          id="pin-new"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          value={pin}
          onChange={(e) => setPin(e.target.value)}
        />
      </Field>
      <ErrorNote error={save.error} />
      <div>
        <Button type="submit" disabled={save.isPending || pin.length < 4}>
          Save PIN
        </Button>
      </div>
    </form>
  );
}

const deviceIcon = (device: string) =>
  /iPhone|phone/.test(device) ? Smartphone : /iPad|tablet/.test(device) ? Tablet : Monitor;

function Devices() {
  const q = useGet<{ items: SessionRow[] }>('/auth/sessions');
  const one = useAction((ref: string) => ({ path: `/auth/sessions/${ref}/sign-out` }), {
    invalidate: ['/auth/sessions'],
  });
  const others = useAction<{ signedOut: number }>(
    () => ({ path: '/auth/sessions/sign-out-others' }),
    { invalidate: ['/auth/sessions'] },
  );
  const [asking, setAsking] = useState(false);
  const rows = q.data?.items ?? [];
  const otherCount = rows.filter((r) => !r.current).length;
  return (
    <>
      <div className="grid gap-3 border-b border-line-2 py-4 sm:grid-cols-[1fr_minmax(0,440px)]">
        <div>
          <h2 className="text-[14px] font-medium">Browsers and devices</h2>
          <p className="mt-0.5 text-[12.5px] text-ink-3">Where you are signed in now.</p>
        </div>
        <div>
          <ErrorNote error={q.error ?? one.error} />
          {q.isLoading ? (
            <Loading />
          ) : (
            <ul className="grid gap-2" aria-label="Signed-in devices">
              {rows.map((r) => {
                const Icon = deviceIcon(r.device);
                return (
                  <li key={r.ref} className="flex items-center gap-3">
                    <span className="list-ico" aria-hidden="true">
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2 text-[13px] font-medium">
                        {r.device}
                        {r.current && <Badge tone="good">This device</Badge>}
                      </span>
                      <span className="block text-[11.5px] text-ink-3">
                        {[r.ip, r.current ? 'active now' : `last active ${ago(r.lastSeenAt)}`]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    {!r.current && (
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Sign out ${r.device}, last active ${ago(r.lastSeenAt)}`}
                        disabled={one.isPending}
                        onClick={() => one.mutate(r.ref)}
                      >
                        <LogOut className="size-4" aria-hidden />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
      <Row title="Sign out everywhere" hint="Ends all sessions except this one.">
        <Button
          variant="destructive-outline"
          size="sm"
          disabled={otherCount === 0 || others.isPending}
          onClick={() => setAsking(true)}
        >
          <LogOut aria-hidden /> Sign out other devices
        </Button>
      </Row>
      <ErrorNote error={others.error} />
      {others.data && (
        <p role="status" className="text-[12.5px] text-ink-3">
          Signed out {others.data.signedOut}{' '}
          {others.data.signedOut === 1 ? 'other device' : 'other devices'}.
        </p>
      )}
      <ConfirmDialog
        open={asking}
        title="Sign out your other devices?"
        body={`${otherCount} ${otherCount === 1 ? 'device' : 'devices'} will need your password again. This device stays signed in.`}
        confirmLabel="Sign out other devices"
        destructive
        busy={others.isPending}
        onCancel={() => setAsking(false)}
        onConfirm={() => others.mutate(undefined, { onSettled: () => setAsking(false) })}
      />
    </>
  );
}

function Security() {
  const q = useGet<{ items: LoginEvent[] }>('/auth/login-history');
  const rows = (q.data?.items ?? []).slice(0, 10);
  return (
    <div className="pt-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[14px] font-medium">Recent sign-ins</h2>
          <p className="text-[12.5px] text-ink-3">
            Every sign-in to your account, good or refused. Tell the Admin about one you do not
            recognise.
          </p>
        </div>
        <Link to="/profile/history" className="text-[12.5px] font-medium text-brand-text underline">
          Full history
        </Link>
      </div>
      <ErrorNote error={q.error} />
      {q.isLoading ? (
        <Loading />
      ) : rows.length === 0 ? (
        <p className="text-[12.5px] text-ink-3">No sign-ins recorded yet.</p>
      ) : (
        <ul className="grid">
          {rows.map((e) => (
            <li
              key={e.id}
              className="flex flex-wrap items-center justify-between gap-2 border-b border-line-2 py-2.5 text-[13px] last:border-0"
            >
              <span>
                {dateTime(e.at)}
                <span className="block text-[11.5px] text-ink-3">{e.ip ?? 'Unknown place'}</span>
              </span>
              <Badge tone={e.success ? 'good' : 'bad'}>
                {e.success ? 'Signed in' : `Refused${e.reason ? `: ${label(e.reason)}` : ''}`}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
