'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { Info, MailCheck } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import type { RegisterResponse, SystemStatus } from '@/lib/api-contract-extensions';
import { api, isApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth';
import { qk } from '@/lib/query-keys';
import { AuthCard } from './auth-card';
import { AuthErrorAlert } from './auth-error';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, PasswordInput, PasswordStrength } from './password-input';
import { ResendVerification } from './resend-verification';
import { authHref, safeNext } from './site-links';

const schema = z
  .object({
    name: z.string().trim().max(120, 'Name must be at most 120 characters'),
    email: z.string().trim().min(1, 'Enter your email address').max(254, 'Email is too long').pipe(z.email('Enter a valid email address')),
    password: z
      .string()
      .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
      .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters`),
    confirm: z.string().min(1, 'Confirm your password'),
  })
  .refine((v) => v.password === v.confirm, { message: 'Passwords do not match', path: ['confirm'] });

export function RegisterForm() {
  const params = useSearchParams();
  const router = useRouter();
  const { acceptTokens } = useAuth();
  const next = safeNext(params.get('next'));
  const [error, setError] = useState<unknown>(null);
  const [pendingVerification, setPendingVerification] = useState<string | null>(null);

  // Public status tells whether self-service sign-up is enabled; ignored when unavailable.
  const status = useQuery({
    queryKey: qk.system.status,
    queryFn: ({ signal }) => api.get<SystemStatus>('/system/status', { auth: false, signal }),
    retry: false,
    staleTime: 60_000,
  });
  const registrationDisabled = status.data?.capabilities.registration === false;

  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { name: '', email: params.get('email') ?? '', password: '', confirm: '' },
  });
  const password = useWatch({ control: form.control, name: 'password' });

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      const res = await api.post<RegisterResponse>(
        '/auth/register',
        { email: values.email, password: values.password, ...(values.name ? { name: values.name } : {}) },
        { auth: false },
      );
      if (!res.requiresEmailVerification && res.accessToken && res.expiresIn) {
        acceptTokens({ accessToken: res.accessToken, expiresIn: res.expiresIn, user: res.user });
        router.replace(next ?? '/overview');
        return;
      }
      setPendingVerification(res.user.email);
    } catch (err) {
      if (isApiError(err) && err.status === 409) {
        form.setError('email', { message: err.message });
        return;
      }
      setError(err);
    }
  });

  if (pendingVerification) {
    return (
      <AuthCard
        icon={MailCheck}
        tone="success"
        title="Check your inbox"
        description={
          <>
            We sent a verification link to <span className="font-medium text-foreground">{pendingVerification}</span>. Open it to activate your account,
            then sign in.
          </>
        }
        footer={
          <Link href={authHref('/login', { next, email: pendingVerification })} className="font-medium text-foreground underline-offset-4 hover:underline">
            Continue to sign in
          </Link>
        }
      >
        <p className="mb-4 text-sm text-muted-foreground">Didn&apos;t get the email? Check your spam folder or send it again.</p>
        <ResendVerification email={pendingVerification} />
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Create your account"
      description="Upload, transform and deliver images, videos, audio and documents."
      footer={
        <>
          Already have an account?{' '}
          <Link href={authHref('/login', { next })} className="font-medium text-foreground underline-offset-4 hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      {registrationDisabled ? (
        <Alert variant="info" className="mb-5">
          <Info aria-hidden />
          <AlertDescription>
            <p>Self-service sign-up is currently disabled on this platform. Ask an administrator to create an account or invite you.</p>
          </AlertDescription>
        </Alert>
      ) : null}

      <Form {...form}>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  Name <span className="font-normal text-muted-foreground">(optional)</span>
                </FormLabel>
                <FormControl>
                  <Input autoComplete="name" placeholder="Ada Lovelace" maxLength={120} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Work email</FormLabel>
                <FormControl>
                  <Input type="email" autoComplete="email" placeholder="you@company.com" {...field} />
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
                <FormLabel>Password</FormLabel>
                <FormControl>
                  <PasswordInput autoComplete="new-password" maxLength={PASSWORD_MAX_LENGTH} {...field} />
                </FormControl>
                <PasswordStrength password={password ?? ''} />
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="confirm"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Confirm password</FormLabel>
                <FormControl>
                  <PasswordInput autoComplete="new-password" maxLength={PASSWORD_MAX_LENGTH} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <AuthErrorAlert error={error} />

          <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>
            Create account
          </Button>
        </form>
      </Form>
    </AuthCard>
  );
}
