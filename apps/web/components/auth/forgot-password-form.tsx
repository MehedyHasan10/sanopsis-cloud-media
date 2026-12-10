'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, KeyRound, MailCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api/client';
import { AuthCard } from './auth-card';
import { AuthErrorAlert } from './auth-error';
import { authHref } from './site-links';

const schema = z.object({
  email: z.string().trim().min(1, 'Enter your email address').max(254, 'Email is too long').pipe(z.email('Enter a valid email address')),
});

function BackToSignIn({ email }: { email?: string | null }) {
  return (
    <Link href={authHref('/login', { email })} className="inline-flex items-center gap-1.5 font-medium text-foreground underline-offset-4 hover:underline">
      <ArrowLeft className="size-3.5" aria-hidden />
      Back to sign in
    </Link>
  );
}

export function ForgotPasswordForm() {
  const params = useSearchParams();
  const [error, setError] = useState<unknown>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { email: params.get('email') ?? '' },
  });

  const onSubmit = form.handleSubmit(async ({ email }) => {
    setError(null);
    try {
      // Always 202: the response never reveals whether the account exists.
      await api.post('/auth/forgot-password', { email }, { auth: false });
      setSentTo(email);
    } catch (err) {
      setError(err);
    }
  });

  if (sentTo) {
    return (
      <AuthCard
        icon={MailCheck}
        tone="success"
        title="Check your email"
        description={
          <>
            If an account exists for <span className="font-medium text-foreground">{sentTo}</span>, we sent a link to reset your password. The link works
            once and expires after a short time.
          </>
        }
        footer={<BackToSignIn email={sentTo} />}
      >
        <div className="space-y-3">
          <AuthErrorAlert error={error} />
          <Button type="button" variant="outline" className="w-full" loading={form.formState.isSubmitting} onClick={() => void onSubmit()}>
            Send the link again
          </Button>
          <Button type="button" variant="ghost" className="w-full" onClick={() => setSentTo(null)}>
            Use a different email
          </Button>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      icon={KeyRound}
      title="Reset your password"
      description="Enter the email address of your account and we will send you a link to choose a new password."
      footer={<BackToSignIn />}
    >
      <Form {...form}>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Email</FormLabel>
                <FormControl>
                  <Input type="email" autoComplete="email" autoFocus placeholder="you@company.com" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <AuthErrorAlert error={error} />
          <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>
            Send reset link
          </Button>
        </form>
      </Form>
    </AuthCard>
  );
}
