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
import { ResendVerification } from './resend-verification';
import { authHref } from './site-links';

export function VerifyEmailView() {
  const params = useSearchParams();
  const token = params.get('token')?.trim() ?? '';
  const { status, user, setUser } = useAuth();
  const started = useRef(false);

  const verify = useMutation({
    mutationFn: (value: string) => api.post<UserDto>('/auth/verify-email', { token: value }, { auth: false }),
    // Keep the signed-in session's `emailVerified` flag in sync.
    onSuccess: (verified) => {
      if (user && user.id === verified.id) setUser(verified);
    },
  });
  const { mutate } = verify;

  // Tokens are single-use: the ref keeps StrictMode's double effect from consuming it twice.
  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    mutate(token);
  }, [token, mutate]);

  if (!token) {
    return (
      <AuthCard
        icon={MailQuestion}
        tone="warning"
        title="Verification link incomplete"
        description="This page needs the token from the link in your verification email. Open the link directly from the email, or request a new one below."
        footer={
          <Link href="/login" className="font-medium text-foreground underline-offset-4 hover:underline">
            Back to sign in
          </Link>
        }
      >
        <ResendVerification />
      </AuthCard>
    );
  }

  if (verify.isSuccess && verify.data) {
    const signedIn = status === 'authenticated';
    return (
      <AuthCard
        icon={CircleCheck}
        tone="success"
        title="Email verified"
        description={
          <>
            <span className="font-medium text-foreground">{verify.data.email}</span> is verified.{' '}
            {signedIn ? 'You can continue to your dashboard.' : 'You can now sign in to your account.'}
          </>
        }
      >
        <Button asChild className="w-full">
          {signedIn ? <Link href="/overview">Go to dashboard</Link> : <Link href={authHref('/login', { email: verify.data.email })}>Sign in</Link>}
        </Button>
      </AuthCard>
    );
  }

  if (verify.isError) {
    return (
      <AuthCard
        icon={Link2Off}
        tone="destructive"
        title="We couldn't verify your email"
        description="Verification links work once and expire after a while. Request a new one below."
        footer={
          <Link href="/login" className="font-medium text-foreground underline-offset-4 hover:underline">
            Back to sign in
          </Link>
        }
      >
        <div className="space-y-4">
          <AuthErrorAlert error={verify.error} title="Verification failed" />
          <ResendVerification email={user?.email} />
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Verifying your email" description="Hold on while we confirm your email address.">
      <div className="flex items-center justify-center py-6 text-muted-foreground" role="status" aria-live="polite">
        <Loader2 className="size-6 animate-spin" aria-hidden />
        <span className="sr-only">Verifying…</span>
      </div>
    </AuthCard>
  );
}
