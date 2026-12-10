'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { CheckCircle2, KeyRound, Send } from 'lucide-react';
import type { EmailSetting, EmailTestResult, SystemSettingDto } from '@/lib/api-contract-extensions';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { isNumericString } from '../admin-shared';
import { SettingCard, SettingLoader, SwitchRow, useSaveSetting, useSetting } from './setting-shell';

/** `noreply@example.com` or `CloudMedia <noreply@example.com>` */
const FROM = /^(?:[^<>@]*<\s*[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+\s*>|[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)$/;

const schema = z.object({
  host: z.string().trim().min(1, 'SMTP host is required').max(255),
  port: z
    .string()
    .trim()
    .refine((v) => isNumericString(v, { min: 1, max: 65535, integer: true }), 'Enter a port between 1 and 65535'),
  secure: z.boolean(),
  user: z.string().trim().max(255),
  password: z.string().max(1024),
  from: z.string().trim().regex(FROM, 'Use an address like noreply@example.com or "Name <noreply@example.com>"'),
});
type FormValues = z.infer<typeof schema>;

/** PUT body: password is write-only (omit to keep the stored one). */
type EmailSettingInput = Omit<EmailSetting, 'passwordSet'>;

const toForm = (v: EmailSetting): FormValues => ({
  host: v.host ?? '',
  port: v.port ? String(v.port) : '587',
  secure: v.secure,
  user: v.user ?? '',
  password: '',
  from: v.from ?? '',
});

export function EmailSettings() {
  const query = useSetting<EmailSetting>('email');
  return (
    <SettingLoader query={query}>
      {(setting) => (
        <div className="space-y-6">
          <EmailForm key={setting.updatedAt ?? 'default'} setting={setting} />
          <TestEmailCard configured={Boolean(setting.value.host)} />
        </div>
      )}
    </SettingLoader>
  );
}

function EmailForm({ setting }: { setting: SystemSettingDto<EmailSetting> }) {
  const save = useSaveSetting<EmailSetting, EmailSettingInput>('email', 'Email settings saved');
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: toForm(setting.value) });

  const onSubmit = async (v: FormValues) => {
    const body: EmailSettingInput = {
      host: v.host,
      port: Number(v.port),
      secure: v.secure,
      user: v.user === '' ? null : v.user,
      from: v.from,
    };
    if (v.password !== '') body.password = v.password;
    try {
      const saved = await save.mutateAsync(body);
      form.reset(toForm(saved.value));
    } catch {
      /* toasted */
    }
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <SettingCard
          title="Outgoing email (SMTP)"
          description="Used for verification, password reset, invitations, quota warnings and job notifications."
          setting={setting}
          dirty={form.formState.isDirty}
          saving={save.isPending}
          onReset={() => form.reset(toForm(setting.value))}
        >
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]">
            <FormField
              control={form.control}
              name="host"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>SMTP host</FormLabel>
                  <FormControl>
                    <Input placeholder="smtp.example.com" autoComplete="off" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="port"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Port</FormLabel>
                  <FormControl>
                    <Input inputMode="numeric" placeholder="587" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <FormField
            control={form.control}
            name="secure"
            render={({ field }) => (
              <SwitchRow
                id="smtp-secure"
                label="Implicit TLS"
                description="Enable for port 465. For port 587, leave off — STARTTLS is negotiated automatically."
              >
                <Switch id="smtp-secure" checked={field.value} onCheckedChange={field.onChange} />
              </SwitchRow>
            )}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="user"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Username</FormLabel>
                  <FormControl>
                    <Input autoComplete="off" placeholder="Leave empty for no authentication" {...field} />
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
                  <FormLabel className="flex items-center gap-2">
                    Password
                    {setting.value.passwordSet ? (
                      <Badge variant="success" className="gap-1">
                        <KeyRound className="size-3" /> Password set
                      </Badge>
                    ) : null}
                  </FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      autoComplete="new-password"
                      placeholder={setting.value.passwordSet ? 'Leave blank to keep the stored password' : 'SMTP password'}
                      {...field}
                    />
                  </FormControl>
                  <FormDescription className="text-xs">Stored encrypted and never displayed again.</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <FormField
            control={form.control}
            name="from"
            render={({ field }) => (
              <FormItem>
                <FormLabel>From address</FormLabel>
                <FormControl>
                  <Input placeholder="CloudMedia <noreply@example.com>" {...field} />
                </FormControl>
                <FormDescription className="text-xs">Must be a sender your SMTP provider is allowed to send as (SPF/DKIM).</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </SettingCard>
      </form>
    </Form>
  );
}

const testSchema = z.email('Enter a valid email address');

function TestEmailCard({ configured }: { configured: boolean }) {
  const [to, setTo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<EmailTestResult | null>(null);
  const send = useMutation({
    mutationFn: (address: string) => api.post<EmailTestResult>('/admin/settings/email/test', { to: address }),
    onSuccess: (data) => {
      setResult(data);
      if (data.sent) toast.success('Test email sent');
      else toast.error('The SMTP server did not accept the message');
    },
    onError: (err) => {
      setResult(null);
      toastError(err);
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Send className="size-4 text-muted-foreground" aria-hidden /> Send a test email
        </CardTitle>
        <CardDescription>Uses the saved settings above — save your changes first.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-start"
          onSubmit={(e) => {
            e.preventDefault();
            const parsed = testSchema.safeParse(to.trim());
            if (!parsed.success) {
              setError(parsed.error.issues[0]?.message ?? 'Invalid email');
              return;
            }
            setError(null);
            send.mutate(parsed.data);
          }}
        >
          <div className="flex-1 space-y-1">
            <Label htmlFor="test-email-to" className="sr-only">
              Recipient
            </Label>
            <Input
              id="test-email-to"
              type="email"
              placeholder="you@example.com"
              value={to}
              aria-invalid={error !== null}
              onChange={(e) => {
                setTo(e.target.value);
                setError(null);
              }}
            />
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
          </div>
          <Button type="submit" variant="outline" loading={send.isPending} disabled={!configured}>
            {!send.isPending ? <Send className="size-4" /> : null} Send test
          </Button>
        </form>
        {!configured ? <p className="text-sm text-muted-foreground">Configure and save an SMTP host to send a test.</p> : null}
        {result?.sent ? (
          <Alert variant="success">
            <CheckCircle2 />
            <AlertTitle>Accepted by the SMTP server</AlertTitle>
            <AlertDescription>
              {result.messageId ? (
                <p>
                  Message ID <code className="break-all font-mono text-xs">{result.messageId}</code>
                </p>
              ) : (
                <p>Check the recipient&apos;s inbox (and spam folder).</p>
              )}
            </AlertDescription>
          </Alert>
        ) : null}
      </CardContent>
    </Card>
  );
}
