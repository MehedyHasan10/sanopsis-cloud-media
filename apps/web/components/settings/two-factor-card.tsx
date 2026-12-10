'use client';

import { useState, type FormEvent } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { KeyRound, RefreshCw, ShieldAlert, ShieldCheck, ShieldOff, Smartphone } from 'lucide-react';
import type { UserDto } from '@cloudmedia/shared';
import { CopyButton } from '@/components/common/copy-button';
import { ErrorState } from '@/components/common/error-state';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import type { RecoveryCodes, TwoFactorSetup, TwoFactorStatus } from '@/lib/api-contract-extensions';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth';
import { errorMessage, toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { pluralize } from '@/lib/utils';
import { RecoveryCodesDialog } from './recovery-codes-dialog';

const LOW_RECOVERY_CODES = 3;

function digitsOnly(value: string): string {
  return value.replace(/\D/g, '').slice(0, 6);
}

export function TwoFactorCard({ user }: { user: UserDto }) {
  const { reloadUser } = useAuth();
  const queryClient = useQueryClient();
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<{ codes: string[]; title: string } | null>(null);
  const [dialog, setDialog] = useState<'disable' | 'regenerate' | null>(null);

  const status = useQuery({
    queryKey: qk.account.twoFactor,
    queryFn: ({ signal }) => api.get<TwoFactorStatus>('/account/2fa', { signal }),
  });

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: qk.account.twoFactor });
    void queryClient.invalidateQueries({ queryKey: qk.account.sessions });
    // Member lists show who has 2FA enabled.
    void queryClient.invalidateQueries({ queryKey: qk.organizations.all });
    reloadUser().catch(() => undefined);
  };

  const begin = useMutation({
    mutationFn: () => api.post<TwoFactorSetup>('/account/2fa/setup'),
    onSuccess: (data) => setSetup(data),
    onError: (err) => toastError(err),
  });

  const regenerate = useMutation({
    mutationFn: (values: { password: string; code: string }) => api.post<RecoveryCodes>('/account/2fa/recovery-codes', values),
    onSuccess: ({ recoveryCodes: codes }) => {
      setDialog(null);
      setRecoveryCodes({ codes, title: 'Your new recovery codes' });
      toast.success('New recovery codes generated', { description: 'Your previous codes no longer work.' });
      void queryClient.invalidateQueries({ queryKey: qk.account.twoFactor });
    },
  });

  const disable = useMutation({
    mutationFn: (values: { password: string; code: string }) => api.post('/account/2fa/disable', values),
    onSuccess: () => {
      setDialog(null);
      toast.success('Two-factor authentication disabled');
      refreshAll();
    },
  });

  const enabled = status.data?.enabled ?? user.twoFactorEnabled;
  const remaining = status.data?.recoveryCodesRemaining ?? 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Two-factor authentication
          {status.data ? (
            enabled ? (
              <Badge variant="outline" className="border-success/40 bg-success/10 text-success">
                <ShieldCheck aria-hidden /> Enabled
              </Badge>
            ) : (
              <Badge variant="muted">
                <ShieldOff aria-hidden /> Off
              </Badge>
            )
          ) : null}
        </CardTitle>
        <CardDescription>Require a code from an authenticator app (1Password, Google Authenticator, Authy…) when you sign in.</CardDescription>
        {status.data && !enabled ? (
          <CardAction>
            <Button onClick={() => begin.mutate()} loading={begin.isPending}>
              {begin.isPending ? null : <Smartphone />} Enable
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4">
        {status.isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-4 w-64" />
            <Skeleton className="h-9 w-48" />
          </div>
        ) : status.isError ? (
          <ErrorState compact error={status.error} onRetry={() => void status.refetch()} />
        ) : enabled ? (
          <>
            {remaining <= LOW_RECOVERY_CODES ? (
              <Alert variant="warning">
                <ShieldAlert />
                <AlertTitle>{remaining === 0 ? 'No recovery codes left' : `Only ${pluralize(remaining, 'recovery code')} left`}</AlertTitle>
                <AlertDescription>
                  Generate new recovery codes so you can still sign in if you lose your authenticator device.
                </AlertDescription>
              </Alert>
            ) : null}
            <div className="flex flex-col gap-4 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <KeyRound className="mt-0.5 size-4 text-muted-foreground" aria-hidden />
                <div>
                  <p className="text-sm font-medium">Recovery codes</p>
                  <p className="text-sm text-muted-foreground tabular-nums">{pluralize(remaining, 'unused code')} remaining</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => setDialog('regenerate')}>
                  <RefreshCw /> Regenerate codes
                </Button>
                <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" onClick={() => setDialog('disable')}>
                  <ShieldOff /> Disable 2FA
                </Button>
              </div>
            </div>
          </>
        ) : (
          <Alert variant="info">
            <ShieldAlert />
            <AlertTitle>Protect your account</AlertTitle>
            <AlertDescription>
              With two-factor authentication, someone who learns your password still cannot sign in without your phone. Some organizations may require it.
            </AlertDescription>
          </Alert>
        )}
      </CardContent>

      <SetupDialog
        setup={setup}
        onCancel={() => setSetup(null)}
        onEnabled={(codes) => {
          setSetup(null);
          setRecoveryCodes({ codes, title: 'Two-factor authentication is on' });
          toast.success('Two-factor authentication enabled');
          refreshAll();
        }}
      />

      <SecondFactorDialog
        open={dialog === 'regenerate'}
        onOpenChange={(open) => !open && setDialog(null)}
        title="Regenerate recovery codes"
        description="Confirm with your password and a code from your authenticator app. Your current recovery codes stop working immediately."
        confirmLabel="Generate new codes"
        onSubmit={(values) => regenerate.mutateAsync(values)}
      />
      <SecondFactorDialog
        open={dialog === 'disable'}
        onOpenChange={(open) => !open && setDialog(null)}
        title="Disable two-factor authentication?"
        description="Your account will be protected by your password only, and all recovery codes will be deleted. Confirm with your password and a code from your authenticator app."
        confirmLabel="Disable 2FA"
        destructive
        onSubmit={(values) => disable.mutateAsync(values)}
      />

      <RecoveryCodesDialog codes={recoveryCodes?.codes ?? null} title={recoveryCodes?.title} email={user.email} onClose={() => setRecoveryCodes(null)} />
    </Card>
  );
}

function SetupDialog({ setup, onCancel, onEnabled }: { setup: TwoFactorSetup | null; onCancel: () => void; onEnabled: (codes: string[]) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const enable = useMutation({
    mutationFn: (value: string) => api.post<RecoveryCodes>('/account/2fa/enable', { code: value }),
    onSuccess: ({ recoveryCodes }) => {
      setCode('');
      setError(null);
      onEnabled(recoveryCodes);
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (code.length !== 6) {
      setError('Enter the 6-digit code from your app');
      return;
    }
    enable.mutate(code);
  };

  const groupedSecret = setup?.secret.match(/.{1,4}/g)?.join(' ') ?? '';

  return (
    <Dialog
      open={!!setup}
      onOpenChange={(open) => {
        if (open || enable.isPending) return;
        setCode('');
        setError(null);
        onCancel();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Set up two-factor authentication</DialogTitle>
          <DialogDescription>Scan the QR code with your authenticator app, then enter the 6-digit code it shows.</DialogDescription>
        </DialogHeader>
        {setup ? (
          <form id="enable-2fa-form" onSubmit={submit} className="space-y-5">
            <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
              <div className="shrink-0 rounded-lg border bg-white p-2">
                <img src={setup.qrCodeDataUrl} alt="QR code for your authenticator app" width={176} height={176} className="size-44" />
              </div>
              <div className="min-w-0 space-y-2 text-sm">
                <p className="font-medium">Can&apos;t scan the code?</p>
                <p className="text-muted-foreground">Enter this setup key in your app manually (time-based, 6 digits).</p>
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 rounded-md border bg-muted px-2.5 py-1.5 font-mono text-xs tracking-wider break-all">{groupedSecret}</code>
                  <CopyButton value={setup.secret} toastMessage="Setup key copied" />
                </div>
                <a href={setup.otpauthUrl} className="inline-block text-xs text-primary underline-offset-4 hover:underline">
                  Open in an authenticator app on this device
                </a>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="totp-setup-code">Verification code</Label>
              <Input
                id="totp-setup-code"
                value={code}
                onChange={(e) => {
                  setCode(digitsOnly(e.target.value));
                  setError(null);
                }}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                maxLength={6}
                className="max-w-40 font-mono text-lg tracking-[0.3em]"
                aria-invalid={!!error}
                aria-describedby={error ? 'totp-setup-error' : undefined}
                autoFocus
              />
              {error ? (
                <p id="totp-setup-error" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
            </div>
          </form>
        ) : null}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={enable.isPending}
            onClick={() => {
              setCode('');
              setError(null);
              onCancel();
            }}
          >
            Cancel
          </Button>
          <Button type="submit" form="enable-2fa-form" loading={enable.isPending} disabled={code.length !== 6}>
            Verify and enable
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const secondFactorSchema = z.object({
  password: z.string().min(1, 'Enter your password').max(256),
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code from your app'),
});
type SecondFactorValues = z.infer<typeof secondFactorSchema>;

function SecondFactorDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive = false,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  onSubmit: (values: SecondFactorValues) => Promise<unknown>;
}) {
  const form = useForm<SecondFactorValues>({ resolver: zodResolver(secondFactorSchema), defaultValues: { password: '', code: '' } });
  const [error, setError] = useState<string | null>(null);
  const busy = form.formState.isSubmitting;

  const handleOpenChange = (next: boolean) => {
    if (busy) return;
    if (!next) {
      form.reset();
      setError(null);
    }
    onOpenChange(next);
  };

  const submit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      await onSubmit(values);
      form.reset();
    } catch (err) {
      setError(errorMessage(err));
      form.setValue('code', '');
    }
  });

  const formId = `second-factor-${destructive ? 'danger' : 'confirm'}`;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form id={formId} onSubmit={submit} noValidate className="space-y-4">
            <FormField
              control={form.control}
              name="password"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Password</FormLabel>
                  <FormControl>
                    <Input type="password" autoComplete="current-password" autoFocus {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="code"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Authenticator code</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      onChange={(e) => field.onChange(digitsOnly(e.target.value))}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      placeholder="123456"
                      maxLength={6}
                      className="max-w-40 font-mono tracking-[0.3em]"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            {error ? (
              <Alert variant="destructive">
                <ShieldAlert />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
          </form>
        </Form>
        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant={destructive ? 'destructive' : 'default'} loading={busy}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
