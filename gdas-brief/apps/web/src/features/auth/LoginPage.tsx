import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { z } from 'zod';
import { loginSchema } from '@gdas/shared';
import { ErrorNote } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { AuthBody, AuthHeader, AuthText, AuthTitle } from './AuthLayout';
import { Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Eye, EyeOff, LockKeyhole, Mail } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { homeFor } from '@/app/navigation';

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

  // Once signed in, go to the dashboard. Only someone whose session ran out mid-task goes back to that page (their
  // typing was kept there).
  const [done, setDone] = useState(false);
  const finish = async () => {
    await reset();
    setDone(true);
  };
  useEffect(() => {
    if (!done || !me || me.pending.length > 0) return;
    const to = params.get('resume') === '1' ? params.get('next') : null;
    void navigate(to && to.startsWith('/') && !to.startsWith('//') ? to : homeFor(me.role), {
      replace: true,
    });
  }, [done, me, params, navigate]);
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
    if (me && step === 'credentials' && me.pending.length === 0 && !done)
      void navigate(homeFor(me.role), { replace: true });
  }, [me, step, navigate, done]);

  return (
    <div>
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
    </div>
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
  const [showPassword, setShowPassword] = useState(false);
  return (
    <>
      <AuthHeader>
        <AuthTitle>Sign in to your account</AuthTitle>
        <AuthText>
          Stores, farms, supply, purchasing and payroll in one place. Staff accounts only.
        </AuthText>
      </AuthHeader>
      <AuthBody>
        <form noValidate className="grid gap-4" onSubmit={handleSubmit((v) => login.mutate(v))}>
          <Field
            label="Email or phone number"
            htmlFor="identifier"
            error={errors.identifier?.message}
          >
            <div className="relative">
              <Mail
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3"
                aria-hidden
              />
              <Input
                id="identifier"
                autoComplete="username"
                className="pl-[38px]"
                aria-invalid={!!errors.identifier}
                {...register('identifier')}
              />
            </div>
          </Field>
          <div className="relative">
            <Link
              to="/forgot-password"
              className="absolute right-0 top-0 z-10 text-[12.5px] font-medium text-brand-text underline-offset-4 hover:underline"
            >
              Forgot password?
            </Link>
            <Field label="Password" htmlFor="password" error={errors.password?.message}>
              <div className="relative">
                <LockKeyhole
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3"
                  aria-hidden
                />
                <Input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  className="pl-[38px] pr-12"
                  aria-invalid={!!errors.password}
                  {...register('password')}
                />
                <button
                  type="button"
                  className="absolute right-1 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full text-ink-2 hover:bg-surface-3"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((s) => !s)}
                >
                  {showPassword ? (
                    <EyeOff className="size-4" aria-hidden />
                  ) : (
                    <Eye className="size-4" aria-hidden />
                  )}
                </button>
              </div>
            </Field>
          </div>
          <ErrorNote error={login.error} />
          <Button type="submit" size="lg" className="w-full" disabled={login.isPending}>
            {login.isPending ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
      </AuthBody>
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
      <AuthHeader>
        <AuthTitle>Two-step verification</AuthTitle>
        <AuthText>
          {useRecovery
            ? 'Enter one of your recovery codes. Each works once.'
            : 'Enter the 6-digit code from your authenticator app.'}
        </AuthText>
      </AuthHeader>
      <AuthBody>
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
          <Button
            type="submit"
            size="lg"
            className="w-full"
            disabled={verify.isPending || value.trim().length < 6}
          >
            Verify
          </Button>
          <button
            type="button"
            className="min-h-10 text-[13px] font-medium text-brand-text underline-offset-4 hover:underline"
            onClick={() => {
              setUseRecovery(!useRecovery);
              setValue('');
            }}
          >
            {useRecovery ? 'Use my authenticator app instead' : 'Use a recovery code instead'}
          </button>
        </form>
      </AuthBody>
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
      <AuthHeader>
        <AuthTitle>Set up two-step verification</AuthTitle>
        <AuthText>
          Your role needs it. Scan the code with an authenticator app (Google Authenticator,
          Microsoft Authenticator, Authy), then enter the 6-digit code it shows.
        </AuthText>
      </AuthHeader>
      <AuthBody className="grid gap-4">
        <ErrorNote error={start.error} />
        {start.data && (
          <div className="grid justify-items-center gap-2">
            <img
              src={start.data.qrDataUrl}
              alt="QR code to add GDAS to your authenticator app"
              className="size-48 rounded-xl border border-line bg-white p-2"
            />
            {secret && (
              <p className="break-all text-center text-xs text-ink-3">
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
      </AuthBody>
    </>
  );
}

function RecoveryCodesStep({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <>
      <AuthHeader>
        <AuthTitle>Save your recovery codes</AuthTitle>
        <AuthText>
          If you lose your phone, each code lets you sign in once. They are shown only now. Keep
          them somewhere safe, not on the same phone.
        </AuthText>
      </AuthHeader>
      <AuthBody className="grid gap-4">
        <ul
          className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-surface-2 p-3 font-mono text-sm"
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
        <Button size="lg" className="w-full" disabled={!saved} onClick={onDone}>
          Continue
        </Button>
      </AuthBody>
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
      <Button type="submit" size="lg" className="w-full" disabled={change.isPending}>
        {submitLabel}
      </Button>
    </form>
  );
}

function ChangePasswordStep({ onDone }: { onDone: () => void }) {
  return (
    <>
      <AuthHeader>
        <AuthTitle>Choose a new password</AuthTitle>
        <AuthText>You need to set your own password before you continue.</AuthText>
      </AuthHeader>
      <AuthBody>
        <ChangePasswordForm onDone={onDone} submitLabel="Save and continue" />
      </AuthBody>
    </>
  );
}
