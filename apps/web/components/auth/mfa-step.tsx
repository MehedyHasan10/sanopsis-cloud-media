'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, KeyRound, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/lib/auth';
import { AuthCard } from './auth-card';
import { AuthErrorAlert } from './auth-error';

/**
 * Second sign-in step when the account has two-factor authentication: a 6-digit TOTP code
 * (submitted automatically once complete) or a single-use recovery code.
 */
export function MfaStep({ mfaToken, email, onBack, onSuccess }: { mfaToken: string; email: string; onBack: () => void; onSuccess: () => void }) {
  const { verifyMfa } = useAuth();
  const codeId = useId();
  const recoveryId = useId();
  const [mode, setMode] = useState<'totp' | 'recovery'>('totp');
  const [code, setCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);

  const submit = async (input: { code?: string; recoveryCode?: string }) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await verifyMfa({ mfaToken, ...input });
      onSuccess();
    } catch (err) {
      setError(err);
      if (input.code) setCode('');
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  const onCodeChange = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 6);
    setCode(digits);
    if (digits.length === 6) void submit({ code: digits });
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (mode === 'totp') {
      if (code.length !== 6) {
        setError(new Error('Enter the 6-digit code from your authenticator app'));
        return;
      }
      void submit({ code });
    } else {
      const value = recoveryCode.trim();
      if (!value) {
        setError(new Error('Enter one of your recovery codes'));
        return;
      }
      void submit({ recoveryCode: value });
    }
  };

  const switchMode = () => {
    setError(null);
    setMode((m) => (m === 'totp' ? 'recovery' : 'totp'));
  };

  return (
    <AuthCard
      icon={mode === 'totp' ? ShieldCheck : KeyRound}
      title="Two-factor authentication"
      description={
        mode === 'totp' ? (
          <>
            Enter the 6-digit code from your authenticator app for <span className="font-medium text-foreground">{email}</span>.
          </>
        ) : (
          'Enter one of the single-use recovery codes you saved when you enabled two-factor authentication.'
        )
      }
      footer={
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 font-medium text-foreground underline-offset-4 hover:underline">
          <ArrowLeft className="size-3.5" aria-hidden />
          Back to sign in
        </button>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {mode === 'totp' ? (
          <div className="grid gap-2">
            <Label htmlFor={codeId}>Authentication code</Label>
            <Input
              key="totp"
              id={codeId}
              name="code"
              value={code}
              onChange={(e) => onCodeChange(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              autoFocus
              disabled={pending}
              placeholder="000000"
              aria-invalid={error ? true : undefined}
              className="h-12 text-center font-mono text-xl tracking-[0.5em] tabular-nums placeholder:tracking-[0.5em]"
            />
          </div>
        ) : (
          <div className="grid gap-2">
            <Label htmlFor={recoveryId}>Recovery code</Label>
            <Input
              key="recovery"
              id={recoveryId}
              name="recoveryCode"
              value={recoveryCode}
              onChange={(e) => setRecoveryCode(e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={32}
              autoFocus
              disabled={pending}
              placeholder="xxxxx-xxxxx"
              aria-invalid={error ? true : undefined}
              className="font-mono"
            />
            <p className="text-xs text-muted-foreground">Each recovery code works once. Generate new codes in Settings after signing in.</p>
          </div>
        )}

        <AuthErrorAlert error={error} />

        <Button type="submit" className="w-full" loading={pending}>
          Verify and sign in
        </Button>
        <Button type="button" variant="link" className="h-auto w-full p-0 text-sm" onClick={switchMode} disabled={pending}>
          {mode === 'totp' ? 'Use a recovery code instead' : 'Use an authenticator code instead'}
        </Button>
      </form>
    </AuthCard>
  );
}
