import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { Role } from '@gdas/shared';
import { ErrorNote, Loading } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { apiFetch } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';

/** Everything behind sign-in. Half-finished sign-ins go back to the login page, which resumes them. */
export function RequireAuth() {
  const { me, loading, reset } = useAuth();
  const location = useLocation();
  useIdleLock();
  if (loading) return <Loading label="Checking your sign-in…" />;
  if (!me || me.pending.length > 0) {
    const next =
      location.pathname === '/'
        ? ''
        : `?next=${encodeURIComponent(location.pathname + location.search)}`;
    return <Navigate to={`/login${next}`} replace />;
  }
  if (me.locked) return <LockScreen onUnlocked={() => void reset()} />;
  return <Outlet />;
}

/** Shared tablets lock after 5 idle minutes and resume with a PIN (docs/03 section 5). */
function useIdleLock() {
  const { me, refresh } = useAuth();
  const eligible = !!me && me.hasPin && !me.locked && me.role === Role.STORE_ATTENDANT;
  useEffect(() => {
    if (!eligible) return;
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void apiFetch('/auth/lock', { method: 'POST' })
          .then(refresh)
          .catch(() => undefined);
      }, 5 * 60_000);
    };
    const events = ['pointerdown', 'keydown', 'touchstart'] as const;
    events.forEach((e) => window.addEventListener(e, arm, { passive: true }));
    arm();
    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, arm));
    };
  }, [eligible, refresh]);
}

export function LockScreen({ onUnlocked }: { onUnlocked: () => void }) {
  const { me, reset } = useAuth();
  const [pin, setPin] = useState('');
  const unlock = useMutation({
    mutationFn: () => apiFetch('/auth/pin/unlock', { method: 'POST', body: { pin } }),
    onSuccess: onUnlocked,
  });
  const logout = useMutation({
    mutationFn: () => apiFetch('/auth/logout', { method: 'POST' }),
    onSuccess: () => void reset(),
  });
  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Screen locked</CardTitle>
          <CardDescription>
            {me ? `${me.name}, enter your PIN to continue.` : 'Enter your PIN to continue.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              unlock.mutate();
            }}
          >
            <Field label="PIN" htmlFor="pin">
              <Input
                id="pin"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                autoFocus
                value={pin}
                onChange={(e) => setPin(e.target.value)}
              />
            </Field>
            <ErrorNote error={unlock.error} />
            <Button type="submit" size="lg" disabled={unlock.isPending || pin.length < 4}>
              Unlock
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => logout.mutate()}
              disabled={logout.isPending}
            >
              Sign in as someone else
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

/** Pages only some roles may open: anyone else sees a plain message, not a broken screen. */
export function RequireAbility({ action, subject }: { action: string; subject: string }) {
  const { can } = useAuth();
  if (!can(action, subject)) {
    return (
      <section className="mx-auto max-w-md py-16 text-center">
        <h1 className="mb-2 text-2xl font-semibold tracking-tight">
          You do not have access to this page
        </h1>
        <p className="text-muted-foreground">If you think you should, ask your administrator.</p>
      </section>
    );
  }
  return <Outlet />;
}

/** `useQuery` with the pending-approvals count for the nav badge. */
export function usePendingApprovals(enabled: boolean) {
  return useQuery({
    queryKey: ['approvals', 'pending-count'],
    queryFn: () => apiFetch<{ count: number }>('/approvals/pending-count'),
    enabled,
    refetchInterval: 60_000,
  });
}
