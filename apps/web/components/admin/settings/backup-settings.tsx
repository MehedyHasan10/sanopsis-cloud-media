'use client';

import Link from 'next/link';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { CalendarClock } from 'lucide-react';
import type { BackupSetting, SystemSettingDto } from '@/lib/api-contract-extensions';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { isNumericString } from '../admin-shared';
import { SettingCard, SettingLoader, SwitchRow, useSaveSetting, useSetting } from './setting-shell';
import { Switch } from '@/components/ui/switch';

// -------------------------------------------------------------------------------------------------
// Cron helpers (5 fields, UTC)
// -------------------------------------------------------------------------------------------------

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_NAMES: Record<string, number> = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };
const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const RANGES: Array<[number, number]> = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
];

function valueOf(token: string, index: number): number | null {
  if (/^\d+$/.test(token)) return Number(token);
  const upper = token.toUpperCase();
  if (index === 4 && upper in DAY_NAMES) return DAY_NAMES[upper];
  if (index === 3 && MONTH_NAMES.includes(upper)) return MONTH_NAMES.indexOf(upper) + 1;
  return null;
}

/** Validates a standard 5-field cron expression (numbers, names, *, ranges, lists, steps). */
export function isValidCron(expr: string): boolean {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  return fields.every((field, index) => {
    const [min, max] = RANGES[index];
    return field.split(',').every((part) => {
      const [base, step] = part.split('/');
      if (step !== undefined && (!/^\d+$/.test(step) || Number(step) === 0)) return false;
      if (base === '*') return true;
      const bounds = base.split('-');
      if (bounds.length > 2) return false;
      const nums = bounds.map((b) => valueOf(b, index));
      if (nums.some((n) => n === null || n < min || n > max)) return false;
      return bounds.length === 1 || (nums[0] as number) <= (nums[1] as number);
    });
  });
}

function pad(n: string): string {
  return n.padStart(2, '0');
}

/** Short English description of common cron shapes; generic fallback otherwise. */
export function describeCron(expr: string): string | null {
  if (!isValidCron(expr)) return null;
  const [min, hour, dom, mon, dow] = expr.trim().split(/\s+/);
  const isNum = (s: string) => /^\d+$/.test(s);
  const every = (s: string) => /^\*\/(\d+)$/.exec(s)?.[1];
  const time = isNum(min) && isNum(hour) ? `${pad(hour)}:${pad(min)} UTC` : null;
  const dayName = (token: string) => DAYS[(valueOf(token, 4) ?? 0) % 7];

  if (mon === '*') {
    if (time && dom === '*' && dow === '*') return `Every day at ${time}`;
    if (time && dom === '*' && dow !== '*' && !dow.includes('/')) {
      if (dow.includes('-') && !dow.includes(',')) {
        const [a, b] = dow.split('-');
        return `${dayName(a)} to ${dayName(b)} at ${time}`;
      }
      if (!dow.includes('-')) return `Every ${dow.split(',').map(dayName).join(', ')} at ${time}`;
    }
    if (time && isNum(dom) && dow === '*') return `On day ${dom} of every month at ${time}`;
    if (dom === '*' && dow === '*') {
      const minuteStep = every(min);
      if (minuteStep && hour === '*') return `Every ${minuteStep} minutes`;
      if (isNum(min) && hour === '*') return `Every hour at minute ${min}`;
      const hourStep = every(hour);
      if (isNum(min) && hourStep) return `Every ${hourStep} hours at minute ${min} (UTC)`;
    }
  }
  return `Custom schedule — minute ${min}, hour ${hour}, day ${dom}, month ${mon}, weekday ${dow} (UTC)`;
}

const PRESETS = [
  { label: 'Daily 03:00', value: '0 3 * * *' },
  { label: 'Every 6 hours', value: '0 */6 * * *' },
  { label: 'Weekly (Sun 03:00)', value: '0 3 * * 0' },
  { label: 'Monthly (1st 03:00)', value: '0 3 1 * *' },
];

const schema = z.object({
  enabled: z.boolean(),
  schedule: z.string().trim().refine(isValidCron, 'Enter a valid 5-field cron expression (minute hour day month weekday)'),
  retentionDays: z
    .string()
    .trim()
    .refine((v) => isNumericString(v, { min: 1, max: 3650, integer: true }), 'Enter a whole number of days between 1 and 3650'),
  kind: z.enum(['DATABASE', 'ASSETS', 'FULL']),
  destination: z.enum(['local', 's3']),
});
type FormValues = z.infer<typeof schema>;

const toForm = (v: BackupSetting): FormValues => ({
  enabled: v.enabled,
  schedule: v.schedule,
  retentionDays: String(v.retentionDays),
  kind: v.kind,
  destination: v.destination,
});
const fromForm = (v: FormValues): BackupSetting => ({ ...v, retentionDays: Number(v.retentionDays) });

export const BACKUP_KIND_LABELS: Record<BackupSetting['kind'], { label: string; description: string }> = {
  DATABASE: { label: 'Database', description: 'PostgreSQL dump: users, organizations, projects, asset records, settings.' },
  ASSETS: { label: 'Assets', description: 'Object storage: originals and their versions (derivatives are regenerated).' },
  FULL: { label: 'Full', description: 'Database and assets in one consistent backup.' },
};

export function BackupSettings() {
  const query = useSetting<BackupSetting>('backup');
  return <SettingLoader query={query}>{(setting) => <BackupForm key={setting.updatedAt ?? 'default'} setting={setting} />}</SettingLoader>;
}

function BackupForm({ setting }: { setting: SystemSettingDto<BackupSetting> }) {
  const save = useSaveSetting<BackupSetting>('backup', 'Backup schedule saved');
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: toForm(setting.value) });
  const schedule = useWatch({ control: form.control, name: 'schedule' });
  const enabled = useWatch({ control: form.control, name: 'enabled' });
  const hint = describeCron(schedule);

  const onSubmit = async (v: FormValues) => {
    try {
      const saved = await save.mutateAsync(fromForm(v));
      form.reset(toForm(saved.value));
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
              <CalendarClock className="size-4 text-muted-foreground" aria-hidden /> Backup schedule
            </span>
          }
          description="Automatic backups run on the maintenance queue. Old backups are deleted after the retention period."
          setting={setting}
          dirty={form.formState.isDirty}
          saving={save.isPending}
          onReset={() => form.reset(toForm(setting.value))}
          footerExtra={
            <Link href="/admin/backups" className="text-xs font-medium text-primary hover:underline">
              View backups
            </Link>
          }
        >
          <FormField
            control={form.control}
            name="enabled"
            render={({ field }) => (
              <SwitchRow id="backup-enabled" label="Scheduled backups" description="Manual backups from the Backups page work either way.">
                <Switch id="backup-enabled" checked={field.value} onCheckedChange={field.onChange} />
              </SwitchRow>
            )}
          />
          <fieldset className={enabled ? "grid gap-4" : "grid gap-4 opacity-70"}>
            <FormField
              control={form.control}
              name="schedule"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Schedule (cron, UTC)</FormLabel>
                  <FormControl>
                    <Input className="font-mono" placeholder="0 3 * * *" autoComplete="off" spellCheck={false} {...field} />
                  </FormControl>
                  <FormDescription className="text-xs">{hint ?? 'minute hour day-of-month month day-of-week'}</FormDescription>
                  <FormMessage />
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {PRESETS.map((preset) => (
                      <Button
                        key={preset.value}
                        type="button"
                        size="sm"
                        variant={schedule.trim() === preset.value ? 'secondary' : 'outline'}
                        className="h-7 text-xs"
                        onClick={() => form.setValue('schedule', preset.value, { shouldDirty: true, shouldValidate: true })}
                      >
                        {preset.label}
                      </Button>
                    ))}
                  </div>
                </FormItem>
              )}
            />
            <div className="grid gap-4 sm:grid-cols-3">
              <FormField
                control={form.control}
                name="kind"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Backup type</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {(Object.keys(BACKUP_KIND_LABELS) as Array<BackupSetting['kind']>).map((kind) => (
                          <SelectItem key={kind} value={kind}>
                            {BACKUP_KIND_LABELS[kind].label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormDescription className="text-xs">{BACKUP_KIND_LABELS[field.value].description}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="destination"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Destination</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="local">Local backup directory</SelectItem>
                        <SelectItem value="s3">S3-compatible bucket</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormDescription className="text-xs">Locations and credentials are configured on the server.</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="retentionDays"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Retention</FormLabel>
                    <div className="relative">
                      <FormControl>
                        <Input inputMode="numeric" className="pr-12" {...field} />
                      </FormControl>
                      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">days</span>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </fieldset>
        </SettingCard>
      </form>
    </Form>
  );
}
