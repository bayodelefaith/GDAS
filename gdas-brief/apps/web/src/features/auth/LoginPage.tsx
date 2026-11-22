import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { z } from 'zod';
import { loginSchema } from '@gdas/shared';
import { ErrorNote } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { apiFetch } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';

type Step = 'credentials' | 'verify' | 'enrol' | 'recovery-codes' | 'change-password';

const credentials = loginSchema.extend({
  identifier: z.string().trim().min(1, 'Enter your email or phone number.'),
  password: z.string().min(1, 'Enter your password.'),
});
type CredentialsForm = z.infer<typeof credentials>;

/** Password, then two-step verification, then (when required) enrolment and a forced password change. */
export function LoginPage() {
  const { me, reset } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [step, setStep] = useState<Step>('credentials');
  const [needsPasswordChange, setNeedsPasswordChange] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);

  const finish = async () => {
    await reset();
    const to = params.get('next');
    void navigate(to && to.startsWith('/') && !to.startsWith('//') ? to : '/', { replace: true });
  };
  const afterVerified = async (changePassword: boolean) =>
    changePassword ? setStep('change-password') : finish();

  // Someone who reloads half way through setup resumes where they were: the step comes from the server's pending list.
  const resumed: Step | null =
    me && step === 'credentials'
      ? me.pending.includes('TWO_FACTOR_ENROL')
        ? 'enrol'
        : me.pending.includes('PASSWORD_CHANGE')
          ? 'change-password'
          : null
      : null;
  const current = resumed ?? step;
  const mustChangePassword =
    needsPasswordChange || (me?.pending.includes('PASSWORD_CHANGE') ?? false);
  useEffect(() => {
    // Already fully signed in: nothing to do on the login page.
    if (me && step === 'credentials' && me.pending.length === 0)
      void navigate('/', { replace: true });
  }, [me, step, navigate]);

  return (
    <Card>
      {current === 'credentials' && (
        <CredentialsStep
          onDone={(r) => {
            setNeedsPasswordChange(r.mustChangePassword);
            if (r.requires2fa) setStep('verify');
            else if (r.requires2faEnrolment) setStep('enrol');
            else void afterVerified(r.mustChangePassword);
          }}
        />
      )}
      {current === 'verify' && <VerifyStep onDone={() => void afterVerified(mustChangePassword)} />}
      {current === 'enrol' && (
        <EnrolStep
          onDone={(codes) => {
            setRecoveryCodes(codes);
            setStep('recovery-codes');
          }}
        />
      )}
      {current === 'recovery-codes' && (
        <RecoveryCodesStep
          codes={recoveryCodes}
          onDone={() => void afterVerified(mustChangePassword)}
        />
      )}
      {current === 'change-password' && <ChangePasswordStep onDone={() => void finish()} />}
    </Card>
  );
}

interface LoginResult {
  requires2fa: boolean;
  requires2faEnrolment: boolean;
  mustChangePassword: boolean;
}

function CredentialsStep({ onDone }: { onDone: (r: LoginResult) => void }) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<CredentialsForm>({ resolver: zodResolver(credentials) });
  const login = useMutation({
    mutationFn: (body: CredentialsForm) =>
      apiFetch<LoginResult>('/auth/login', { method: 'POST', body }),
    onSuccess: onDone,
  });
  return (
    <>
      <CardHeader>
        <CardTitle>Sign in</CardTitle>
        <CardDescription>Use your email or phone number and your password.</CardDescription>
      </CardHeader>
      <CardContent>
        <form noValidate className="grid gap-4" onSubmit={handleSubmit((v) => login.mutate(v))}>
          <Field
            label="Email or phone number"
            htmlFor="identifier"
            error={errors.identifier?.message}
          >
            <Input
              id="identifier"
              autoComplete="username"
              aria-invalid={!!errors.identifier}
              {...register('identifier')}
            />
          </Field>
          <Field label="Password" htmlFor="password" error={errors.password?.message}>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              aria-invalid={!!errors.password}
              {...register('password')}
            />
          </Field>
          <ErrorNote error={login.error} />
          <Button type="submit" size="lg" disabled={login.isPending}>
            {login.isPending ? 'Signing in…' : 'Sign in'}
          </Button>
          <Link
            to="/forgot-password"
            className="text-center text-sm text-primary underline-offset-4 hover:underline"
          >
            Forgot your password?
          </Link>
        </form>
      </CardContent>
    </>
  );
}

function VerifyStep({ onDone }: { onDone: () => void }) {
  const [useRecovery, setUseRecovery] = useState(false);
  const [value, setValue] = useState('');
  const verify = useMutation({
    mutationFn: () =>
      apiFetch('/auth/2fa/verify', {
        method: 'POST',
        body: useRecovery ? { recoveryCode: value.trim() } : { code: value.trim() },
      }),
    onSuccess: onDone,
  });
  return (
    <>
      <CardHeader>
        <CardTitle>Two-step verification</CardTitle>
        <CardDescription>
          {useRecovery
            ? 'Enter one of your recovery codes. Each works once.'
            : 'Enter the 6-digit code from your authenticator app.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            verify.mutate();
          }}
        >
          <Field label={useRecovery ? 'Recovery code' : 'Code'} htmlFor="code">
            <Input
              id="code"
              autoFocus
              inputMode={useRecovery ? 'text' : 'numeric'}
              autoComplete="one-time-code"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
          <ErrorNote error={verify.error} />
          <Button type="submit" size="lg" disabled={verify.isPending || value.trim().length < 6}>
            Verify
          </Button>
          <button
            type="button"
            className="text-sm text-primary underline-offset-4 hover:underline"
            onClick={() => {
              setUseRecovery(!useRecovery);
              setValue('');
            }}
          >
            {useRecovery ? 'Use my authenticator app instead' : 'Use a recovery code instead'}
          </button>
        </form>
      </CardContent>
    </>
  );
}

function EnrolStep({ onDone }: { onDone: (codes: string[]) => void }) {
  const [code, setCode] = useState('');
  const start = useMutation({
    mutationFn: () =>
      apiFetch<{ otpauthUrl: string; qrDataUrl: string }>('/auth/2fa/enrol/start', {
        method: 'POST',
      }),
  });
  useEffect(() => {
    if (!start.data && !start.isPending && !start.isError) start.mutate();
  }, [start]);
  const confirm = useMutation({
    mutationFn: () =>
      apiFetch<{ recoveryCodes: string[] }>('/auth/2fa/enrol/confirm', {
        method: 'POST',
        body: { code: code.trim() },
      }),
    onSuccess: (r) => onDone(r.recoveryCodes),
  });
  const secret = start.data ? new URL(start.data.otpauthUrl).searchParams.get('secret') : null;
  return (
    <>
      <CardHeader>
        <CardTitle>Set up two-step verification</CardTitle>
        <CardDescription>
          Your role needs it. Scan the code with an authenticator app (Google Authenticator,
          Microsoft Authenticator, Authy), then enter the 6-digit code it shows.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <ErrorNote error={start.error} />
        {start.data && (
          <div className="grid justify-items-center gap-2">
            <img
              src={start.data.qrDataUrl}
              alt="QR code to add GDAS to your authenticator app"
              className="size-48 rounded-md border bg-white p-2"
            />
            {secret && (
              <p className="break-all text-center text-xs text-muted-foreground">
                Cannot scan? Enter this key by hand: <span className="font-mono">{secret}</span>
              </p>
            )}
          </div>
        )}
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            confirm.mutate();
          }}
        >
          <Field label="6-digit code" htmlFor="enrol-code">
            <Input
              id="enrol-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </Field>
          <ErrorNote error={confirm.error} />
          <Button
            type="submit"
            size="lg"
            disabled={confirm.isPending || code.trim().length !== 6 || !start.data}
          >
            Turn on
          </Button>
        </form>
      </CardContent>
    </>
  );
}

function RecoveryCodesStep({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <>
      <CardHeader>
        <CardTitle>Save your recovery codes</CardTitle>
        <CardDescription>
          If you lose your phone, each code lets you sign in once. They are shown only now. Keep
          them somewhere safe, not on the same phone.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <ul
          className="grid grid-cols-2 gap-2 rounded-md border bg-muted/40 p-3 font-mono text-sm"
          aria-label="Recovery codes"
        >
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={saved}
            onChange={(e) => setSaved(e.target.checked)}
          />
          I have saved these codes.
        </label>
        <Button size="lg" disabled={!saved} onClick={onDone}>
          Continue
        </Button>
      </CardContent>
    </>
  );
}

const changeSchema = z
  .object({
    current: z.string().min(1, 'Enter your current password.'),
    next: z.string().min(10, 'Use at least 10 characters.'),
    confirm: z.string(),
  })
  .refine((v) => v.next === v.confirm, {
    path: ['confirm'],
    message: 'The two passwords do not match.',
  });
type ChangeForm = z.infer<typeof changeSchema>;

export function ChangePasswordForm({
  onDone,
  submitLabel = 'Change password',
}: {
  onDone: () => void;
  submitLabel?: string;
}) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ChangeForm>({ resolver: zodResolver(changeSchema) });
  const change = useMutation({
    mutationFn: (v: ChangeForm) =>
      apiFetch('/auth/password/change', {
        method: 'POST',
        body: { current: v.current, new: v.next },
      }),
    onSuccess: onDone,
  });
  return (
    <form noValidate className="grid gap-4" onSubmit={handleSubmit((v) => change.mutate(v))}>
      <Field label="Current password" htmlFor="current" error={errors.current?.message}>
        <Input
          id="current"
          type="password"
          autoComplete="current-password"
          {...register('current')}
        />
      </Field>
      <Field
        label="New password"
        htmlFor="next"
        error={errors.next?.message}
        hint="At least 10 characters. Not a common password, and not your email or phone number."
      >
        <Input id="next" type="password" autoComplete="new-password" {...register('next')} />
      </Field>
      <Field label="Repeat new password" htmlFor="confirm" error={errors.confirm?.message}>
        <Input id="confirm" type="password" autoComplete="new-password" {...register('confirm')} />
      </Field>
      <ErrorNote error={change.error} />
      <Button type="submit" size="lg" disabled={change.isPending}>
        {submitLabel}
      </Button>
    </form>
  );
}

function ChangePasswordStep({ onDone }: { onDone: () => void }) {
  return (
    <>
      <CardHeader>
        <CardTitle>Choose a new password</CardTitle>
        <CardDescription>You need to set your own password before you continue.</CardDescription>
      </CardHeader>
      <CardContent>
        <ChangePasswordForm onDone={onDone} submitLabel="Save and continue" />
      </CardContent>
    </>
  );
}
