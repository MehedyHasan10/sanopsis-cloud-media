'use client';

import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus, X } from 'lucide-react';
import type { RegistrationSetting, SystemSettingDto } from '@/lib/api-contract-extensions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Form, FormField } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { SettingCard, SettingLoader, SwitchRow, useSaveSetting, useSetting } from './setting-shell';

const DOMAIN = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

const schema = z.object({
  enabled: z.boolean(),
  requireEmailVerification: z.boolean(),
  allowedEmailDomains: z.array(z.string().regex(DOMAIN, 'Invalid domain')).max(200, 'At most 200 domains'),
});
type FormValues = z.infer<typeof schema>;

export function RegistrationSettings() {
  const query = useSetting<RegistrationSetting>('registration');
  return <SettingLoader query={query}>{(setting) => <RegistrationForm key={setting.updatedAt ?? 'default'} setting={setting} />}</SettingLoader>;
}

function RegistrationForm({ setting }: { setting: SystemSettingDto<RegistrationSetting> }) {
  const save = useSaveSetting<RegistrationSetting>('registration', 'Registration settings saved');
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: setting.value });
  const domains = useWatch({ control: form.control, name: 'allowedEmailDomains' });
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState<string | null>(null);

  const addDomains = () => {
    const candidates = draft
      .split(/[\s,;]+/)
      .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
      .filter(Boolean);
    if (candidates.length === 0) return;
    const invalid = candidates.filter((d) => !DOMAIN.test(d));
    if (invalid.length) {
      setDraftError(`Not a valid domain: ${invalid.join(', ')}`);
      return;
    }
    const next = Array.from(new Set([...domains, ...candidates]));
    form.setValue('allowedEmailDomains', next, { shouldDirty: true, shouldValidate: true });
    setDraft('');
    setDraftError(null);
  };

  const onSubmit = async (v: FormValues) => {
    try {
      const saved = await save.mutateAsync(v);
      form.reset(saved.value);
    } catch {
      /* toasted */
    }
  };

  const listError = form.formState.errors.allowedEmailDomains;

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <SettingCard
          title="Registration"
          description="Who can create an account. Invitations to organizations always work, even when sign-up is closed."
          setting={setting}
          dirty={form.formState.isDirty}
          saving={save.isPending}
          onReset={() => {
            form.reset(setting.value);
            setDraft('');
            setDraftError(null);
          }}
        >
          <FormField
            control={form.control}
            name="enabled"
            render={({ field }) => (
              <SwitchRow id="reg-enabled" label="Allow self-service sign-up" description="When off, the sign-up page is hidden and POST /auth/register is rejected.">
                <Switch id="reg-enabled" checked={field.value} onCheckedChange={field.onChange} />
              </SwitchRow>
            )}
          />
          <FormField
            control={form.control}
            name="requireEmailVerification"
            render={({ field }) => (
              <SwitchRow
                id="reg-verify"
                label="Require email verification"
                description="New users must confirm their address before they can sign in. Requires working email settings."
              >
                <Switch id="reg-verify" checked={field.value} onCheckedChange={field.onChange} />
              </SwitchRow>
            )}
          />
          <div className="space-y-2">
            <Label htmlFor="reg-domain">Allowed email domains</Label>
            <p className="text-sm text-muted-foreground">Leave empty to allow any domain. Sub-domains must be listed explicitly.</p>
            <div className="flex gap-2">
              <Input
                id="reg-domain"
                value={draft}
                placeholder="example.com"
                aria-invalid={draftError !== null}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setDraftError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addDomains();
                  }
                }}
              />
              <Button type="button" variant="outline" onClick={addDomains}>
                <Plus className="size-4" /> Add
              </Button>
            </div>
            {draftError ? <p className="text-sm text-destructive">{draftError}</p> : null}
            {listError ? <p className="text-sm text-destructive">{listError.message ?? 'Invalid domain list'}</p> : null}
            {domains.length ? (
              <ul className="flex flex-wrap gap-1.5 pt-1" aria-label="Allowed domains">
                {domains.map((domain) => (
                  <li key={domain}>
                    <Badge variant="secondary" className="gap-1 pr-1 font-mono">
                      {domain}
                      <button
                        type="button"
                        className="rounded-sm p-0.5 hover:bg-background/60 focus-visible:outline-2 focus-visible:outline-ring"
                        aria-label={`Remove ${domain}`}
                        onClick={() =>
                          form.setValue(
                            'allowedEmailDomains',
                            domains.filter((d) => d !== domain),
                            { shouldDirty: true, shouldValidate: true },
                          )
                        }
                      >
                        <X className="size-3" />
                      </button>
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Any email domain can register.</p>
            )}
          </div>
        </SettingCard>
      </form>
    </Form>
  );
}
