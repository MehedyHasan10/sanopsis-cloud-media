'use client';

import { useId, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { MailCheck, Send } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api/client';
import { AuthErrorAlert } from './auth-error';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * "Resend verification email" (POST /auth/verify-email/resend). The endpoint always answers 202 so
 * it never reveals whether an account exists. With `email` the address is fixed; without it the
 * user types it.
 */
export function ResendVerification({ email: fixedEmail, variant = 'outline' }: { email?: string; variant?: 'outline' | 'default' | 'secondary' }) {
  const inputId = useId();
  const [email, setEmail] = useState(fixedEmail ?? '');
  const [invalid, setInvalid] = useState(false);
  const resend = useMutation({
    mutationFn: (address: string) => api.post<{ accepted: boolean }>('/auth/verify-email/resend', { email: address }, { auth: false }),
  });

  const target = (fixedEmail ?? email).trim();

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!EMAIL_PATTERN.test(target)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    resend.mutate(target);
  };

  return (
    <form onSubmit={onSubmit} className="space-y-3" noValidate>
      {fixedEmail === undefined ? (
        <div className="grid gap-2">
          <Label htmlFor={inputId}>Email address</Label>
          <Input
            id={inputId}
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? `${inputId}-error` : undefined}
          />
          {invalid ? (
            <p id={`${inputId}-error`} className="text-sm text-destructive">
              Enter a valid email address
            </p>
          ) : null}
        </div>
      ) : null}
      {resend.isSuccess ? (
        <Alert variant="success" aria-live="polite">
          <MailCheck aria-hidden />
          <AlertDescription>
            <p>
              If <span className="font-medium text-foreground">{resend.variables}</span> belongs to an unverified account, a new verification link is on its
              way. Check your inbox and spam folder.
            </p>
          </AlertDescription>
        </Alert>
      ) : null}
      <AuthErrorAlert error={resend.error} />
      <Button type="submit" variant={variant} className="w-full" loading={resend.isPending}>
        {!resend.isPending ? <Send aria-hidden /> : null}
        {resend.isSuccess ? 'Send again' : 'Resend verification email'}
      </Button>
    </form>
  );
}
