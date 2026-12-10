'use client';

import { useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Send } from 'lucide-react';
import { ORG_ROLES, ROLE_LABELS, type InvitationDto, type OrganizationDto, type OrgRole } from '@cloudmedia/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { assignableRoles, ROLE_DESCRIPTIONS } from './roles';

const schema = z.object({
  email: z.email('Enter a valid email address').max(254),
  role: z.enum(ORG_ROLES),
});
type InviteValues = z.infer<typeof schema>;

export function InviteDialog({
  open,
  onOpenChange,
  organization,
  onInvited,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organization: OrganizationDto;
  onInvited?: (invitation: InvitationDto) => void;
}) {
  const queryClient = useQueryClient();
  const roles = useMemo(() => assignableRoles(organization.role), [organization.role]);
  const defaultRole: OrgRole = roles.includes('DEVELOPER') ? 'DEVELOPER' : (roles[roles.length - 1] ?? 'VIEWER');
  const form = useForm<InviteValues>({ resolver: zodResolver(schema), defaultValues: { email: '', role: defaultRole } });
  const { reset } = form;

  useEffect(() => {
    if (open) reset({ email: '', role: defaultRole });
  }, [open, reset, defaultRole]);

  const invite = useMutation({
    mutationFn: (values: InviteValues) =>
      api.post<InvitationDto>(`/organizations/${organization.id}/invitations`, { email: values.email.trim(), role: values.role }),
    onSuccess: (invitation) => {
      toast.success('Invitation sent', { description: `${invitation.email} will receive an email with a link to join ${organization.name}.` });
      void queryClient.invalidateQueries({ queryKey: qk.organizations.invitations(organization.id) });
      onOpenChange(false);
      onInvited?.(invitation);
    },
    onError: (err) => toastError(err),
  });

  return (
    <Dialog open={open} onOpenChange={(next) => !invite.isPending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Invite a teammate</DialogTitle>
          <DialogDescription>
            They will get an email with a link to join <span className="font-medium text-foreground">{organization.name}</span>. Invitations expire after 7 days.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form id="invite-member-form" className="space-y-4" onSubmit={form.handleSubmit((values) => invite.mutate(values))} noValidate>
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Email address</FormLabel>
                  <FormControl>
                    <Input type="email" autoComplete="off" placeholder="teammate@example.com" autoFocus {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="role"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Role</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {roles.map((role) => (
                        <SelectItem key={role} value={role}>
                          {ROLE_LABELS[role]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormDescription>{ROLE_DESCRIPTIONS[field.value]}</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </form>
        </Form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={invite.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="invite-member-form" loading={invite.isPending}>
            {invite.isPending ? null : <Send />} Send invitation
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
