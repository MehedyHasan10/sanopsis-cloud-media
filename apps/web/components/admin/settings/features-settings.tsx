'use client';

import { useState } from 'react';
import { FEATURE_FLAGS, type FeatureFlag } from '@cloudmedia/shared';
import type { FeaturesSetting, SystemSettingDto } from '@/lib/api-contract-extensions';
import { Switch } from '@/components/ui/switch';
import { SettingCard, SettingLoader, SwitchRow, useSaveSetting, useSetting } from './setting-shell';

export const FEATURE_LABELS: Record<FeatureFlag, { label: string; description: string }> = {
  uploads: { label: 'Uploads', description: 'Accept new files through the dashboard, REST API, presigned and resumable uploads.' },
  transformations: {
    label: 'On-the-fly transformations',
    description: 'Render new derivatives from URL transformation parameters. Already cached derivatives keep being served.',
  },
  video_processing: { label: 'Video processing', description: 'Transcoding, HLS packaging, posters, thumbnails and audio extraction.' },
  document_processing: { label: 'Document processing', description: 'PDF previews, page rendering, compression and office conversion.' },
  ai: { label: 'AI features', description: 'Auto-tagging, captions, OCR, moderation, similarity search and background removal.' },
  webhooks: { label: 'Webhooks', description: 'Deliver signed event notifications to customer endpoints.' },
  public_delivery: { label: 'Public delivery', description: 'Serve PUBLIC assets from the media origin without a signature.' },
  registration: { label: 'Self-service registration', description: 'Allow new accounts to sign up. Fine-tune it in the Registration tab.' },
};

export function FeaturesSettings() {
  const query = useSetting<FeaturesSetting>('features');
  return <SettingLoader query={query}>{(setting) => <FeaturesForm key={setting.updatedAt ?? 'default'} setting={setting} />}</SettingLoader>;
}

function FeaturesForm({ setting }: { setting: SystemSettingDto<FeaturesSetting> }) {
  const save = useSaveSetting<FeaturesSetting>('features', 'Feature flags saved');
  const [value, setValue] = useState<FeaturesSetting>(setting.value);
  const dirty = FEATURE_FLAGS.some((flag) => (value[flag] !== false) !== (setting.value[flag] !== false));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ ...setting.value, ...value });
      }}
    >
      <SettingCard
        title="Features"
        description="Platform-wide switches. Disabling a feature hides it in the dashboard and rejects the corresponding API calls."
        setting={setting}
        dirty={dirty}
        saving={save.isPending}
        onReset={() => setValue(setting.value)}
      >
        <div className="divide-y rounded-md border">
          {FEATURE_FLAGS.map((flag) => {
            const meta = FEATURE_LABELS[flag];
            const id = `feature-${flag}`;
            return (
              <div key={flag} className="p-4">
                <SwitchRow
                  id={id}
                  label={
                    <span className="flex items-center gap-2">
                      {meta.label} <code className="rounded bg-muted px-1 font-mono text-[11px] text-muted-foreground">{flag}</code>
                    </span>
                  }
                  description={meta.description}
                >
                  <Switch id={id} checked={value[flag] !== false} onCheckedChange={(checked) => setValue((prev) => ({ ...prev, [flag]: checked }))} />
                </SwitchRow>
              </div>
            );
          })}
        </div>
      </SettingCard>
    </form>
  );
}
