import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router';
import { z } from 'zod';
import { ErrorNote } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { apiFetch } from '@/lib/api-client';

const forgotSchema = z.object({
  identifier: z.string().trim().min(1, 'Enter your email or phone number.'),
});

/** Always answers the same way, so it cannot be used to find out who has an account. */
export function ForgotPasswordPage() {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<{ identifier: string }>({ resolver: zodResolver(forgotSchema) });
  const send = useMutation({
    mutationFn: (body: { identifier: string }) =>
      apiFetch('/auth/password/forgot', { method: 'POST', body }),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Reset your password</CardTitle>
        <CardDescription>
          Enter your email or phone number. If we find your account, we email you a link that works
          for 30 minutes.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {send.isSuccess ? (
          <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
            If that account exists and has an email address, a reset link is on its way. No email?
            Ask your administrator to reset it for you.
          </p>
        ) : (
          <form noValidate className="grid gap-4" onSubmit={handleSubmit((v) => send.mutate(v))}>
            <Field
              label="Email or phone number"
              htmlFor="identifier"
              error={errors.identifier?.message}
            >
              <Input id="identifier" autoComplete="username" {...register('identifier')} />
            </Field>
            <ErrorNote error={send.error} />
            <Button type="submit" size="lg" disabled={send.isPending}>
              Send reset link
            </Button>
          </form>
        )}
        <Link to="/login" className="text-sm text-primary underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      </CardContent>
    </Card>
  );
}

const resetSchema = z
  .object({ newPassword: z.string().min(10, 'Use at least 10 characters.'), confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, {
    path: ['confirm'],
    message: 'The two passwords do not match.',
  });

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<{ newPassword: string; confirm: string }>({ resolver: zodResolver(resetSchema) });
  const reset = useMutation({
    mutationFn: (v: { newPassword: string }) =>
      apiFetch('/auth/password/reset', {
        method: 'POST',
        body: { token, newPassword: v.newPassword },
      }),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Choose a new password</CardTitle>
        <CardDescription>
          This link works once. After you save, sign in with the new password.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {!token ? (
          <p role="alert" className="text-sm text-destructive">
            This link is missing its token. Open the link from your email again, or ask for a new
            one.
          </p>
        ) : reset.isSuccess ? (
          <>
            <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
              Your password is saved.
            </p>
            <Button asChild size="lg">
              <Link to="/login">Go to sign in</Link>
            </Button>
          </>
        ) : (
          <form noValidate className="grid gap-4" onSubmit={handleSubmit((v) => reset.mutate(v))}>
            <Field
              label="New password"
              htmlFor="newPassword"
              error={errors.newPassword?.message}
              hint="At least 10 characters. Not a common password, and not your email or phone number."
            >
              <Input
                id="newPassword"
                type="password"
                autoComplete="new-password"
                {...register('newPassword')}
              />
            </Field>
            <Field label="Repeat new password" htmlFor="confirm" error={errors.confirm?.message}>
              <Input
                id="confirm"
                type="password"
                autoComplete="new-password"
                {...register('confirm')}
              />
            </Field>
            <ErrorNote error={reset.error} />
            <Button type="submit" size="lg" disabled={reset.isPending}>
              Save password
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
