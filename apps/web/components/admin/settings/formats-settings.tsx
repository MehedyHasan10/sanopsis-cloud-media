'use client';

import { useState } from 'react';
import { CATEGORY_LABELS, FORMATS, type AssetCategory } from '@cloudmedia/shared';
import type { FormatsSetting, SystemSettingDto } from '@/lib/api-contract-extensions';
import { CATEGORY_ICONS } from '@/components/common/asset-thumb';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { SettingCard, SettingLoader, useSaveSetting, useSetting } from './setting-shell';

const CATEGORIES = Object.keys(CATEGORY_LABELS) as AssetCategory[];
const BY_CATEGORY = CATEGORIES.map((category) => ({ category, formats: FORMATS.filter((f) => f.category === category) })).filter((g) => g.formats.length > 0);

export function FormatsSettings() {
  const query = useSetting<FormatsSetting>('formats');
  return <SettingLoader query={query}>{(setting) => <FormatsForm key={setting.updatedAt ?? 'default'} setting={setting} />}</SettingLoader>;
}

function sameSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((x) => set.has(x));
}

function FormatsForm({ setting }: { setting: SystemSettingDto<FormatsSetting> }) {
  const save = useSaveSetting<FormatsSetting>('formats', 'Allowed formats saved');
  const initialMode = setting.value.allowed.length === 0 ? 'all' : 'restrict';
  const [mode, setMode] = useState<'all' | 'restrict'>(initialMode);
  const [selected, setSelected] = useState<string[]>(setting.value.allowed);
  const [error, setError] = useState<string | null>(null);

  const effective = mode === 'all' ? [] : selected;
  const dirty = !sameSet(effective, setting.value.allowed);

  const toggle = (format: string, checked: boolean) => {
    setError(null);
    setSelected((prev) => (checked ? Array.from(new Set([...prev, format])) : prev.filter((f) => f !== format)));
  };
  const toggleCategory = (formats: string[], checked: boolean) => {
    setError(null);
    setSelected((prev) => (checked ? Array.from(new Set([...prev, ...formats])) : prev.filter((f) => !formats.includes(f))));
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (mode === 'restrict' && selected.length === 0) {
          setError('Select at least one format, or allow every supported format.');
          return;
        }
        save.mutate({ allowed: effective });
      }}
    >
      <SettingCard
        title="Allowed formats"
        description="Platform-wide allow list. Uploads of other formats are rejected for every project; projects can restrict further."
        setting={setting}
        dirty={dirty}
        saving={save.isPending}
        onReset={() => {
          setMode(initialMode);
          setSelected(setting.value.allowed);
          setError(null);
        }}
      >
        <RadioGroup value={mode} onValueChange={(v) => setMode(v === 'restrict' ? 'restrict' : 'all')} className="gap-3">
          <div className="flex items-start gap-3">
            <RadioGroupItem value="all" id="formats-all" className="mt-0.5" />
            <div>
              <Label htmlFor="formats-all">Allow every supported format</Label>
              <p className="text-sm text-muted-foreground">{FORMATS.length} formats, including formats added in future releases.</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <RadioGroupItem value="restrict" id="formats-restrict" className="mt-0.5" />
            <div>
              <Label htmlFor="formats-restrict">Only allow selected formats</Label>
              <p className="text-sm text-muted-foreground">
                {mode === 'restrict' ? `${selected.length} of ${FORMATS.length} selected` : 'Choose exactly which formats can be uploaded.'}
              </p>
            </div>
          </div>
        </RadioGroup>

        {error ? <p className="text-sm text-destructive">{error}</p> : null}

        {mode === 'restrict' ? (
          <div className="grid gap-4 md:grid-cols-2">
            {BY_CATEGORY.map(({ category, formats }) => {
              const ids = formats.map((f) => f.format);
              const count = ids.filter((id) => selected.includes(id)).length;
              const state = count === 0 ? false : count === ids.length ? true : 'indeterminate';
              const Icon = CATEGORY_ICONS[category];
              const groupId = `formats-cat-${category}`;
              return (
                <fieldset key={category} className="rounded-md border p-3">
                  <legend className="sr-only">{CATEGORY_LABELS[category]}</legend>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Checkbox id={groupId} checked={state} onCheckedChange={(v) => toggleCategory(ids, v === true)} />
                      <Label htmlFor={groupId} className="flex items-center gap-1.5 font-semibold">
                        <Icon className="size-4 text-muted-foreground" aria-hidden /> {CATEGORY_LABELS[category]}
                      </Label>
                    </div>
                    <Badge variant="muted" className="tabular-nums">
                      {count}/{ids.length}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {formats.map((f) => {
                      const id = `format-${f.format}`;
                      return (
                        <div key={f.format} className="flex items-center gap-2">
                          <Checkbox id={id} checked={selected.includes(f.format)} onCheckedChange={(v) => toggle(f.format, v === true)} />
                          <Label htmlFor={id} className="font-mono text-xs font-normal uppercase" title={f.mime}>
                            {f.format}
                          </Label>
                          {f.activeContent ? (
                            <Badge variant="warning" className="px-1 py-0 text-[10px]" title="Contains active content (scripts); always served as an attachment">
                              active
                            </Badge>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </fieldset>
              );
            })}
          </div>
        ) : null}
      </SettingCard>
    </form>
  );
}
