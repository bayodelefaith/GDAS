import { Link } from 'react-router';
import { useState } from 'react';
import { ErrorNote, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { label } from '@/lib/format';
import { useAction } from '@/lib/query';
import { ChangePasswordForm } from './LoginPage';

export function ProfilePage() {
  const { me, refresh } = useAuth();
  const [pin, setPin] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const setPinAction = useAction<unknown, void>(
    () => ({ path: '/auth/pin/set', body: { pin, ...(me?.hasPin ? { currentPassword } : {}) } }),
    {
      onSuccess: () => {
        setPin('');
        setCurrentPassword('');
        setDone('Your PIN is saved.');
        void refresh();
      },
    },
  );
  if (!me) return null;
  return (
    <section className="grid max-w-2xl gap-5">
      <PageHeader title="Your profile" />
      <Card>
        <CardHeader>
          <CardTitle>{me.name}</CardTitle>
          <CardDescription>
            {label(me.role)} · {me.email ?? me.phone}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {me.twoFactorOn && (
            <Badge tone={me.totpEnabled ? 'good' : 'warn'}>
              {me.totpEnabled ? 'Two-step verification on' : 'Two-step verification off'}
            </Badge>
          )}
          <Badge tone={me.hasPin ? 'good' : 'neutral'}>{me.hasPin ? 'PIN set' : 'No PIN'}</Badge>
          {me.isAdvisor && <Badge tone="info">Advisor</Badge>}
          <Link to="/profile/history" className="text-sm underline underline-offset-4">
            Your sign-in history
          </Link>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Change password</CardTitle>
          <CardDescription>
            You will stay signed in on this device; other devices are signed out.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ChangePasswordForm onDone={() => setDone('Your password is changed.')} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>PIN</CardTitle>
          <CardDescription>
            A 4 to 6 digit PIN unlocks a shared tablet and lets a manager approve at the counter.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              setDone(null);
              setPinAction.mutate();
            }}
          >
            {me.hasPin && (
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
            <Field label={me.hasPin ? 'New PIN' : 'PIN'} htmlFor="pin-new">
              <Input
                id="pin-new"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
              />
            </Field>
            <ErrorNote error={setPinAction.error} />
            <Button type="submit" disabled={setPinAction.isPending || pin.length < 4}>
              Save PIN
            </Button>
          </form>
        </CardContent>
      </Card>
      {done && (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {done}
        </p>
      )}
    </section>
  );
}
