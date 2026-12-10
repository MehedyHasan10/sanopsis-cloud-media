'use client';

import { CalendarClock, Construction, FileType, Mail, SlidersHorizontal, ToggleRight, UserPlus, HardDrive } from 'lucide-react';
import { PageHeader } from '@/components/common/page-header';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useUrlState } from './admin-shared';
import { BackupSettings } from './settings/backup-settings';
import { DefaultsSettings } from './settings/defaults-settings';
import { EmailSettings } from './settings/email-settings';
import { FeaturesSettings } from './settings/features-settings';
import { FormatsSettings } from './settings/formats-settings';
import { MaintenanceSettings } from './settings/maintenance-settings';
import { RegistrationSettings } from './settings/registration-settings';
import { StorageSettings } from './settings/storage-settings';

const TABS = [
  { id: 'maintenance', label: 'Maintenance', icon: Construction, Component: MaintenanceSettings },
  { id: 'features', label: 'Features', icon: ToggleRight, Component: FeaturesSettings },
  { id: 'registration', label: 'Registration', icon: UserPlus, Component: RegistrationSettings },
  { id: 'formats', label: 'Formats', icon: FileType, Component: FormatsSettings },
  { id: 'defaults', label: 'Defaults', icon: SlidersHorizontal, Component: DefaultsSettings },
  { id: 'email', label: 'Email', icon: Mail, Component: EmailSettings },
  { id: 'storage', label: 'Storage', icon: HardDrive, Component: StorageSettings },
  { id: 'backup', label: 'Backups', icon: CalendarClock, Component: BackupSettings },
] as const;

export function AdminSettings() {
  const url = useUrlState();
  const requested = url.get('tab', 'maintenance');
  const tab = TABS.some((t) => t.id === requested) ? requested : 'maintenance';

  return (
    <div>
      <PageHeader title="System settings" description="Platform-wide configuration. Changes apply to every process within a few seconds." />
      <Tabs value={tab} onValueChange={(v) => url.set({ tab: v === 'maintenance' ? null : v })} className="gap-4">
        <TabsList className="w-full sm:w-fit">
          {TABS.map((t) => (
            <TabsTrigger key={t.id} value={t.id} className="px-3">
              <t.icon className="size-4" aria-hidden /> {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {TABS.map((t) => (
          <TabsContent key={t.id} value={t.id} className="max-w-4xl">
            {tab === t.id ? <t.Component /> : null}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
