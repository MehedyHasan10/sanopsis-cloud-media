'use client';

import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertTriangle, Construction } from 'lucide-react';
import type { MaintenanceSetting, SystemSettingDto } from '@/lib/api-contract-extensions';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { SettingCard, SettingLoader, SwitchRow, useSaveSetting, useSetting } from './setting-shell';

const schema = z.object({
  enabled: z.boolean(),
  message: z.string().trim().max(500, 'At most 500 characters'),
  allowAdmins: z.boolean(),
});
type FormValues = z.infer<typeof schema>;

const toForm = (v: MaintenanceSetting): FormValues => ({ enabled: v.enabled, message: v.message ?? '', allowAdmins: v.allowAdmins });
const fromForm = (v: FormValues): MaintenanceSetting => ({ enabled: v.enabled, message: v.message === '' ? null : v.message, allowAdmins: v.allowAdmins });

export function MaintenanceSettings() {
  const query = useSetting<MaintenanceSetting>('maintenance');
  return <SettingLoader query={query}>{(setting) => <MaintenanceForm key={setting.updatedAt ?? 'default'} setting={setting} />}</SettingLoader>;
}

function MaintenanceForm({ setting }: { setting: SystemSettingDto<MaintenanceSetting> }) {
  const save = useSaveSetting<MaintenanceSetting>('maintenance', 'Maintenance settings saved');
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: toForm(setting.value) });
  const enabled = useWatch({ control: form.control, name: 'enabled' });
  const [pending, setPending] = useState<FormValues | null>(null);

  const persist = async (v: FormValues) => {
    const saved = await save.mutateAsync(fromForm(v));
    form.reset(toForm(saved.value));
  };

  const onSubmit = async (v: FormValues) => {
    if (v.enabled && !setting.value.enabled) {
      setPending(v);
      return;
    }
    try {
      await persist(v);
    } catch {
      /* toasted */
    }
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <SettingCard
          title={
            <span className="flex items-center gap-2">
              <Construction className="size-4 text-muted-foreground" aria-hidden /> Maintenance mode
              {setting.value.enabled ? <Badge variant="warning">Currently enabled</Badge> : null}
            </span>
          }
          description="Temporarily take the platform offline for upgrades or incident response."
          setting={setting}
          dirty={form.formState.isDirty}
          saving={save.isPending}
          onReset={() => form.reset(toForm(setting.value))}
        >
          <FormField
            control={form.control}
            name="enabled"
            render={({ field }) => (
              <SwitchRow
                id="maintenance-enabled"
                label="Enable maintenance mode"
                description="Dashboard, REST API, uploads and webhooks answer 503 for everyone except super admins (when allowed below)."
              >
                <Switch id="maintenance-enabled" checked={field.value} onCheckedChange={field.onChange} />
              </SwitchRow>
            )}
          />
          {enabled ? (
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertTitle>This takes the platform offline</AlertTitle>
              <AlertDescription>
                <p>
                  Every user and every API integration is locked out while maintenance mode is on. Uploads in progress fail, scheduled
                  jobs are paused and customers&apos; applications receive errors. Only enable it during a planned window.
                </p>
              </AlertDescription>
            </Alert>
          ) : null}
          <FormField
            control={form.control}
            name="message"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Message shown to users</FormLabel>
                <FormControl>
                  <Textarea rows={3} maxLength={500} placeholder="We are upgrading CloudMedia. Expected back at 14:00 UTC." {...field} />
                </FormControl>
                <FormDescription>Displayed on the maintenance page, the status page and in 503 API responses.</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="allowAdmins"
            render={({ field }) => (
              <SwitchRow
                id="maintenance-admins"
                label="Super admins keep access"
                description="Recommended. Without it, you can only turn maintenance mode off from the server (environment or database)."
              >
                <Switch id="maintenance-admins" checked={field.value} onCheckedChange={field.onChange} />
              </SwitchRow>
            )}
          />
        </SettingCard>
      </form>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title="Enable maintenance mode now?"
        description={
          pending && !pending.allowAdmins
            ? 'Every user — including you — will be locked out immediately. Turning it off will require server access.'
            : 'Every non-admin user and API integration will be locked out immediately.'
        }
        confirmLabel="Enable maintenance mode"
        confirmText="MAINTENANCE"
        onConfirm={async () => {
          if (pending) await persist(pending);
        }}
      />
    </Form>
  );
}
