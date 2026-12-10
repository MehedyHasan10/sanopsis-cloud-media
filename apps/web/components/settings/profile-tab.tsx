'use client';

import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BadgeCheck, CircleAlert, MailCheck, ShieldCheck, ShieldOff } from 'lucide-react';
import type { UserDto } from '@cloudmedia/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatDate, formatDateTime, formatRelative, initials } from '@/lib/utils';

const PLATFORM_ROLE_LABELS: Record<UserDto['platformRole'], string> = {
  USER: 'User',
  SUPER_ADMIN: 'Super administrator',
};

const profileSchema = z.object({
  name: z.string().trim().min(1, 'Enter your name').max(120, 'At most 120 characters'),
  avatarUrl: z
    .string()
    .trim()
    .max(2000, 'At most 2000 characters')
    .refine((v) => v === '' || /^https:\/\/[^\s"'<>]{4,}$/.test(v), 'Use an https:// URL'),
});
type ProfileValues = z.infer<typeof profileSchema>;

const emailSchema = z.object({
  email: z.email('Enter a valid email address').max(254),
  password: z.string().min(1, 'Enter your current password').max(256),
});
type EmailValues = z.infer<typeof emailSchema>;

export function ProfileTab({ user }: { user: UserDto }) {
  return (
    <div className="space-y-6">
      <ProfileCard user={user} />
      <AccountCard user={user} />
      <ChangeEmailCard user={user} />
    </div>
  );
}

function ProfileCard({ user }: { user: UserDto }) {
  const { setUser } = useAuth();
  const queryClient = useQueryClient();
  const form = useForm<ProfileValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: { name: user.name ?? '', avatarUrl: user.avatarUrl ?? '' },
  });
  const [name, avatarUrl] = useWatch({ control: form.control, name: ['name', 'avatarUrl'] });
  const previewUrl = /^https:\/\/\S{4,}$/.test(avatarUrl.trim()) ? avatarUrl.trim() : undefined;

  const save = useMutation({
    mutationFn: (values: ProfileValues) => api.patch<UserDto>('/account', { name: values.name.trim(), avatarUrl: values.avatarUrl.trim() || null }),
    onSuccess: (updated) => {
      setUser(updated);
      form.reset({ name: updated.name ?? '', avatarUrl: updated.avatarUrl ?? '' });
      queryClient.setQueryData(qk.account.me, updated);
      // Member lists show your name.
      void queryClient.invalidateQueries({ queryKey: qk.organizations.all });
      toast.success('Profile updated');
    },
    onError: (err) => toastError(err),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile</CardTitle>
        <CardDescription>How you appear to your teammates across CloudMedia.</CardDescription>
      </CardHeader>
      <Form {...form}>
        <form onSubmit={form.handleSubmit((values) => save.mutate(values))} noValidate className="flex flex-col gap-6">
          <CardContent className="space-y-5">
            <div className="flex items-center gap-4">
              <Avatar className="size-16 border">
                {previewUrl ? <AvatarImage src={previewUrl} alt="" /> : null}
                <AvatarFallback className="bg-primary/10 text-lg text-primary">{initials(name || user.email)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 text-sm">
                <p className="truncate font-medium">{name || user.email}</p>
                <p className="truncate text-muted-foreground">{user.email}</p>
              </div>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Full name</FormLabel>
                    <FormControl>
                      <Input autoComplete="name" placeholder="Ada Lovelace" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="avatarUrl"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Avatar URL</FormLabel>
                    <FormControl>
                      <Input type="url" inputMode="url" placeholder="https://…/avatar.png" {...field} />
                    </FormControl>
                    <FormDescription>An https image URL. Leave empty to use your initials.</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </CardContent>
          <CardFooter className="justify-end gap-2 border-t pt-6">
            <Button type="button" variant="ghost" disabled={!form.formState.isDirty || save.isPending} onClick={() => form.reset()}>
              Discard
            </Button>
            <Button type="submit" loading={save.isPending} disabled={!form.formState.isDirty}>
              Save changes
            </Button>
          </CardFooter>
        </form>
      </Form>
    </Card>
  );
}

function AccountCard({ user }: { user: UserDto }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Account</CardTitle>
        <CardDescription>Details managed by CloudMedia.</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
          <div className="space-y-1">
            <dt className="text-muted-foreground">Email</dt>
            <dd className="flex flex-wrap items-center gap-2 font-medium break-all">
              {user.email}
              {user.emailVerified ? (
                <Badge variant="outline" className="border-success/40 bg-success/10 text-success">
                  <BadgeCheck aria-hidden /> Verified
                </Badge>
              ) : (
                <Badge variant="outline" className="border-warning/40 bg-warning/10 text-warning">
                  <CircleAlert aria-hidden /> Unverified
                </Badge>
              )}
            </dd>
          </div>
          <div className="space-y-1">
            <dt className="text-muted-foreground">Platform role</dt>
            <dd className="font-medium">{PLATFORM_ROLE_LABELS[user.platformRole]}</dd>
          </div>
          <div className="space-y-1">
            <dt className="text-muted-foreground">Two-factor authentication</dt>
            <dd className="flex items-center gap-1.5 font-medium">
              {user.twoFactorEnabled ? (
                <>
                  <ShieldCheck className="size-4 text-success" aria-hidden /> Enabled
                </>
              ) : (
                <>
                  <ShieldOff className="size-4 text-muted-foreground" aria-hidden /> Not enabled
                </>
              )}
            </dd>
          </div>
          <div className="space-y-1">
            <dt className="text-muted-foreground">Member since</dt>
            <dd className="font-medium tabular-nums">{formatDate(user.createdAt)}</dd>
          </div>
          <div className="space-y-1">
            <dt className="text-muted-foreground">Last sign-in</dt>
            <dd className="font-medium tabular-nums" title={formatDateTime(user.lastLoginAt)}>
              {user.lastLoginAt ? formatRelative(user.lastLoginAt) : 'Never'}
            </dd>
          </div>
          <div className="space-y-1">
            <dt className="text-muted-foreground">User ID</dt>
            <dd className="font-mono text-xs break-all">{user.id}</dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}

function ChangeEmailCard({ user }: { user: UserDto }) {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const form = useForm<EmailValues>({ resolver: zodResolver(emailSchema), defaultValues: { email: '', password: '' } });

  const request = useMutation({
    mutationFn: (values: EmailValues) => api.post<{ accepted: boolean }>('/account/email', { email: values.email.trim(), password: values.password }),
    onSuccess: (_data, values) => {
      setSentTo(values.email.trim());
      form.reset({ email: '', password: '' });
      toast.success('Confirmation email sent');
    },
    onError: (err) => toastError(err),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Change email address</CardTitle>
        <CardDescription>
          We send a confirmation link to the new address. Your email stays <span className="font-medium text-foreground">{user.email}</span> until you open it.
        </CardDescription>
      </CardHeader>
      <Form {...form}>
        <form onSubmit={form.handleSubmit((values) => request.mutate(values))} noValidate className="flex flex-col gap-6">
          <CardContent className="space-y-4">
            {sentTo ? (
              <Alert variant="success">
                <MailCheck />
                <AlertTitle>Check your inbox</AlertTitle>
                <AlertDescription>
                  Check {sentTo} for a confirmation link. The link expires in 24 hours.
                </AlertDescription>
              </Alert>
            ) : null}
            <div className="grid gap-4 md:grid-cols-2">
              <FormField
                control={form.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>New email address</FormLabel>
                    <FormControl>
                      <Input type="email" autoComplete="email" placeholder="you@example.com" {...field} />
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
                    <FormLabel>Current password</FormLabel>
                    <FormControl>
                      <Input type="password" autoComplete="current-password" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </CardContent>
          <CardFooter className="justify-end border-t pt-6">
            <Button type="submit" loading={request.isPending}>
              Send confirmation link
            </Button>
          </CardFooter>
        </form>
      </Form>
    </Card>
  );
}
