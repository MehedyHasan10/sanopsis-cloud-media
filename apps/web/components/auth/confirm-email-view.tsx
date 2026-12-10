'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { CircleCheck, Link2Off, Loader2, MailQuestion } from 'lucide-react';
import type { UserDto } from '@cloudmedia/shared';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth';
import { AuthCard } from './auth-card';
import { AuthErrorAlert } from './auth-error';
import { authHref } from './site-links';

/** Confirms an email change (POST /account/email/confirm, public) from the link sent to the new address. */
export function ConfirmEmailView() {
  const params = useSearchParams();
  const token = params.get('token')?.trim() ?? '';
  const { status, user, setUser } = useAuth();
  const started = useRef(false);

  const confirm = useMutation({
    mutationFn: (value: string) => api.post<UserDto>('/account/email/confirm', { token: value }, { auth: false }),
    onSuccess: (updated) => {
      if (user && user.id === updated.id) setUser(updated);
    },
  });
  const { mutate } = confirm;

  // Single-use token: guard against StrictMode's double effect.
  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    mutate(token);
  }, [token, mutate]);

  const signedIn = status === 'authenticated';

  if (!token) {
    return (
      <AuthCard
        icon={MailQuestion}
        tone="warning"
        title="Confirmation link incomplete"
        description="This page needs the token from the link we emailed to your new address. Open the link directly from that email."
      >
        <Button asChild variant="outline" className="w-full">
          {signedIn ? <Link href="/settings">Back to settings</Link> : <Link href="/login">Sign in</Link>}
        </Button>
      </AuthCard>
    );
  }

  if (confirm.isSuccess && confirm.data) {
    const sameUser = !!user && user.id === confirm.data.id;
    return (
      <AuthCard
        icon={CircleCheck}
        tone="success"
        title="Email address updated"
        description={
          <>
            Your account now uses <span className="font-medium text-foreground">{confirm.data.email}</span>. Use this address the next time you sign in.
          </>
        }
      >
        {signedIn && sameUser ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <Button asChild>
              <Link href="/overview">Go to dashboard</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/settings">Account settings</Link>
            </Button>
          </div>
        ) : (
          <Button asChild className="w-full">
            <Link href={signedIn ? '/overview' : authHref('/login', { email: confirm.data.email })}>{signedIn ? 'Go to dashboard' : 'Sign in'}</Link>
          </Button>
        )}
      </AuthCard>
    );
  }

  if (confirm.isError) {
    return (
      <AuthCard
        icon={Link2Off}
        tone="destructive"
        title="We couldn't change your email"
        description="Confirmation links work once and expire. Request the change again from your account settings."
      >
        <div className="space-y-4">
          <AuthErrorAlert error={confirm.error} title="Confirmation failed" />
          <Button asChild variant="outline" className="w-full">
            {signedIn ? <Link href="/settings">Back to settings</Link> : <Link href="/login">Sign in</Link>}
          </Button>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Confirming your new email" description="Hold on while we update your account.">
      <div className="flex items-center justify-center py-6 text-muted-foreground" role="status" aria-live="polite">
        <Loader2 className="size-6 animate-spin" aria-hidden />
        <span className="sr-only">Confirming…</span>
      </div>
    </AuthCard>
  );
}
