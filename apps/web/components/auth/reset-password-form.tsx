'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { CircleCheck, KeyRound, Link2Off } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { api, isApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth';
import { AuthCard } from './auth-card';
import { AuthErrorAlert } from './auth-error';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, PasswordInput, PasswordStrength } from './password-input';

const schema = z
  .object({
    password: z
      .string()
      .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
      .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters`),
    confirm: z.string().min(1, 'Confirm your new password'),
  })
  .refine((v) => v.password === v.confirm, { message: 'Passwords do not match', path: ['confirm'] });

export function ResetPasswordForm() {
  const params = useSearchParams();
  const token = params.get('token')?.trim() ?? '';
  const { status, logout } = useAuth();
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);

  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { password: '', confirm: '' },
  });
  const password = useWatch({ control: form.control, name: 'password' });

  const onSubmit = form.handleSubmit(async ({ password: value }) => {
    setError(null);
    try {
      await api.post<{ reset: boolean }>('/auth/reset-password', { token, password: value }, { auth: false });
      setDone(true);
      // Every session was revoked server-side; drop this tab's in-memory session too.
      if (status === 'authenticated') await logout().catch(() => undefined);
    } catch (err) {
      setError(err);
    }
  });

  if (!token) {
    return (
      <AuthCard
        icon={Link2Off}
        tone="warning"
        title="Reset link incomplete"
        description="This page needs the token from the link in your password reset email. Open the link directly from the email, or request a new one."
      >
        <Button asChild className="w-full">
          <Link href="/forgot-password">Request a new link</Link>
        </Button>
      </AuthCard>
    );
  }

  if (done) {
    return (
      <AuthCard
        icon={CircleCheck}
        tone="success"
        title="Password updated"
        description="Your password has been changed and every session on all devices has been signed out. Sign in with your new password."
      >
        <Button asChild className="w-full">
          <Link href="/login">Sign in</Link>
        </Button>
      </AuthCard>
    );
  }

  const invalidLink = isApiError(error) && error.status === 400 && /link/i.test(error.message);

  return (
    <AuthCard
      icon={KeyRound}
      title="Choose a new password"
      description="Your new password must be at least 12 characters. Changing it signs you out everywhere."
      footer={
        <Link href="/login" className="font-medium text-foreground underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      }
    >
      <Form {...form}>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormLabel>New password</FormLabel>
                <FormControl>
                  <PasswordInput autoComplete="new-password" autoFocus maxLength={PASSWORD_MAX_LENGTH} {...field} />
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
                <FormLabel>Confirm new password</FormLabel>
                <FormControl>
                  <PasswordInput autoComplete="new-password" maxLength={PASSWORD_MAX_LENGTH} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <AuthErrorAlert error={error} />
          {invalidLink ? (
            <p className="text-sm text-muted-foreground">
              Reset links work once and expire.{' '}
              <Link href="/forgot-password" className="font-medium text-foreground underline-offset-4 hover:underline">
                Request a new link
              </Link>
              .
            </p>
          ) : null}

          <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>
            Update password
          </Button>
        </form>
      </Form>
    </AuthCard>
  );
}
