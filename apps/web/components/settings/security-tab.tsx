'use client';

import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { UserDto } from '@cloudmedia/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import type { ChangePasswordResult } from '@/lib/api-contract-extensions';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { pluralize } from '@/lib/utils';
import { TwoFactorCard } from './two-factor-card';

const passwordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password').max(256),
    newPassword: z
      .string()
      .min(12, 'Use at least 12 characters')
      .max(256, 'At most 256 characters')
      .refine((v) => new Set(v).size >= 5, 'Too repetitive — use a mix of characters'),
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, { path: ['confirmPassword'], message: 'Passwords do not match' })
  .refine((v) => v.newPassword !== v.currentPassword || v.newPassword === '', {
    path: ['newPassword'],
    message: 'Choose a password different from the current one',
  });
type PasswordValues = z.infer<typeof passwordSchema>;

export function SecurityTab({ user }: { user: UserDto }) {
  return (
    <div className="space-y-6">
      <ChangePasswordCard email={user.email} />
      <TwoFactorCard user={user} />
    </div>
  );
}

function ChangePasswordCard({ email }: { email: string }) {
  const queryClient = useQueryClient();
  const form = useForm<PasswordValues>({
    resolver: zodResolver(passwordSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  const change = useMutation({
    mutationFn: (values: PasswordValues) =>
      api.post<ChangePasswordResult>('/account/password', { currentPassword: values.currentPassword, newPassword: values.newPassword }),
    onSuccess: ({ signedOutSessions }) => {
      form.reset();
      toast.success(
        signedOutSessions > 0 ? `Password changed — ${pluralize(signedOutSessions, 'other session')} signed out` : 'Password changed',
        { description: 'We sent a confirmation to your email address.' },
      );
      void queryClient.invalidateQueries({ queryKey: qk.account.sessions });
      void queryClient.invalidateQueries({ queryKey: qk.account.devices });
    },
    onError: (err) => toastError(err),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Change password</CardTitle>
        <CardDescription>Changing your password signs out every other session and device.</CardDescription>
      </CardHeader>
      <Form {...form}>
        <form onSubmit={form.handleSubmit((values) => change.mutate(values))} noValidate className="flex flex-col gap-6">
          {/* Lets password managers associate the new password with the account. */}
          <input type="email" name="username" autoComplete="username" value={email} className="hidden" readOnly tabIndex={-1} aria-hidden />
          <CardContent className="grid gap-4 md:grid-cols-3">
            <FormField
              control={form.control}
              name="currentPassword"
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
            <FormField
              control={form.control}
              name="newPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>New password</FormLabel>
                  <FormControl>
                    <Input type="password" autoComplete="new-password" {...field} />
                  </FormControl>
                  <FormDescription>At least 12 characters. A passphrase works well.</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="confirmPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Confirm new password</FormLabel>
                  <FormControl>
                    <Input type="password" autoComplete="new-password" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </CardContent>
          <CardFooter className="justify-end border-t pt-6">
            <Button type="submit" loading={change.isPending}>
              Update password
            </Button>
          </CardFooter>
        </form>
      </Form>
    </Card>
  );
}
