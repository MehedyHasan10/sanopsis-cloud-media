'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, MailWarning, RefreshCw, WifiOff } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { isApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth';
import { AuthCard } from './auth-card';
import { AuthErrorAlert } from './auth-error';
import { MfaStep } from './mfa-step';
import { PasswordInput } from './password-input';
import { ResendVerification } from './resend-verification';
import { authHref, safeNext } from './site-links';

const schema = z.object({
  email: z.string().trim().min(1, 'Enter your email address').max(254, 'Email is too long').pipe(z.email('Enter a valid email address')),
  password: z.string().min(1, 'Enter your password').max(256, 'Password is too long'),
});

type Step = { kind: 'credentials' } | { kind: 'mfa'; mfaToken: string; email: string } | { kind: 'unverified'; email: string };

export function LoginForm() {
  const params = useSearchParams();
  const router = useRouter();
  const { login, restoreError, retryRestore } = useAuth();
  const next = safeNext(params.get('next'));
  const prefilledEmail = params.get('email') ?? '';
  const [step, setStep] = useState<Step>({ kind: 'credentials' });
  const [error, setError] = useState<unknown>(null);

  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { email: prefilledEmail, password: '' },
  });
  const typedEmail = useWatch({ control: form.control, name: 'email' });

  const finish = () => router.replace(next ?? '/overview');

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      const result = await login(values.email, values.password);
      if (result.mfaRequired) {
        form.resetField('password');
        setStep({ kind: 'mfa', mfaToken: result.mfaToken, email: values.email });
        return;
      }
      finish();
    } catch (err) {
      if (isApiError(err) && err.status === 403 && err.code === 'EMAIL_NOT_VERIFIED') {
        setStep({ kind: 'unverified', email: values.email });
        return;
      }
      setError(err);
    }
  });

  const backToCredentials = () => {
    setError(null);
    setStep({ kind: 'credentials' });
  };

  if (step.kind === 'mfa') {
    return <MfaStep mfaToken={step.mfaToken} email={step.email} onBack={backToCredentials} onSuccess={finish} />;
  }

  if (step.kind === 'unverified') {
    return (
      <AuthCard
        icon={MailWarning}
        tone="warning"
        title="Verify your email"
        description={
          <>
            <span className="font-medium text-foreground">{step.email}</span> has not been verified yet. Open the link in the verification email we sent you,
            then sign in again.
          </>
        }
        footer={
          <button type="button" onClick={backToCredentials} className="inline-flex items-center gap-1.5 font-medium text-foreground underline-offset-4 hover:underline">
            <ArrowLeft className="size-3.5" aria-hidden />
            Back to sign in
          </button>
        }
      >
        <p className="mb-4 text-sm text-muted-foreground">Can&apos;t find it? Links expire after a while — request a new one.</p>
        <ResendVerification email={step.email} variant="default" />
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Sign in"
      description="Welcome back. Sign in to manage your media."
      footer={
        <>
          Don&apos;t have an account?{' '}
          <Link href={authHref('/register', { next })} className="font-medium text-foreground underline-offset-4 hover:underline">
            Create one
          </Link>
        </>
      }
    >
      {restoreError ? (
        <Alert variant="warning" className="mb-5">
          <WifiOff aria-hidden />
          <AlertTitle>The API is unreachable</AlertTitle>
          <AlertDescription>
            <p>{restoreError}</p>
            <Button type="button" variant="outline" size="sm" className="mt-1" onClick={retryRestore}>
              <RefreshCw aria-hidden />
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <Form {...form}>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Email</FormLabel>
                <FormControl>
                  <Input type="email" autoComplete="username" autoFocus={!prefilledEmail} placeholder="you@company.com" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <div className="flex items-center justify-between gap-2">
                  <FormLabel>Password</FormLabel>
                  <Link
                    href={authHref('/forgot-password', { email: typedEmail?.trim() || null })}
                    className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    Forgot password?
                  </Link>
                </div>
                <FormControl>
                  <PasswordInput autoComplete="current-password" autoFocus={!!prefilledEmail} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <AuthErrorAlert error={error} />

          <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>
            Sign in
          </Button>
        </form>
      </Form>
    </AuthCard>
  );
}
