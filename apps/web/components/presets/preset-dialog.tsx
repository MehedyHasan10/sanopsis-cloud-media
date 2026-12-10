'use client';

import { useMemo } from 'react';
import { Controller, useForm, type Control } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { parseTransformation, type AssetAccess, type UploadPresetDto } from '@cloudmedia/shared';
import { ByteSizeInput } from '@/components/projects/byte-size-input';
import { FormatPicker } from '@/components/projects/format-picker';
import { StringListEditor } from '@/components/projects/string-list-editor';
import { TagInput } from '@/components/presets/tag-input';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';

/** Same rule as the server (presets.controller.ts). */
export const PRESET_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MAX_EAGER = 10;

/** Returns the parser's error message for an invalid transformation string, or null when valid. */
export function transformationError(value: string): string | null {
  try {
    const steps = parseTransformation(value);
    if (steps.some((step) => step.named)) return 'Presets cannot reference named transformations (t_…)';
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : 'Invalid transformation';
  }
}

function normalizeFolder(value: string): string {
  return value
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

const schema = z
  .object({
    name: z.string().trim().regex(PRESET_NAME_PATTERN, 'Up to 64 lowercase letters, digits, hyphens or underscores, starting with a letter or digit'),
    unsigned: z.boolean(),
    folder: z.string().max(200, 'At most 200 characters'),
    publicIdPrefix: z.string().trim().max(100, 'At most 100 characters'),
    access: z.enum(['INHERIT', 'PUBLIC', 'SIGNED', 'PRIVATE']),
    tags: z.array(z.string()).max(50),
    allowedFormats: z.array(z.string()).max(100),
    maxFileSizeBytes: z.number().int().min(1024, 'At least 1 KB').nullable(),
    useFilename: z.boolean(),
    uniqueFilename: z.boolean(),
    overwrite: z.boolean(),
    incomingTransformation: z.string().trim(),
    eagerTransformations: z.array(z.string()).max(MAX_EAGER, `At most ${MAX_EAGER} eager transformations`),
    aiTagging: z.boolean(),
    moderation: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.incomingTransformation) {
      const problem = transformationError(v.incomingTransformation);
      if (problem) ctx.addIssue({ code: 'custom', path: ['incomingTransformation'], message: problem });
    }
    if (/(^|\/)\.\.?(\/|$)/.test(normalizeFolder(v.folder))) {
      ctx.addIssue({ code: 'custom', path: ['folder'], message: 'Folder segments cannot be "." or ".."' });
    }
  });
type FormValues = z.infer<typeof schema>;

/** Body of POST /upload-presets (plus projectId) and PATCH /upload-presets/:id. */
export interface UploadPresetInput {
  name: string;
  unsigned: boolean;
  folder: string | null;
  publicIdPrefix: string | null;
  access: AssetAccess | null;
  tags: string[];
  allowedFormats: string[];
  maxFileSizeBytes: number | null;
  useFilename: boolean;
  uniqueFilename: boolean;
  overwrite: boolean;
  incomingTransformation: string | null;
  eagerTransformations: string[];
  aiTagging: boolean;
  moderation: boolean;
}

function toValues(preset: UploadPresetDto | null): FormValues {
  return {
    name: preset?.name ?? '',
    unsigned: preset?.unsigned ?? false,
    folder: preset?.folder ?? '',
    publicIdPrefix: preset?.publicIdPrefix ?? '',
    access: preset?.access ?? 'INHERIT',
    tags: preset?.tags ?? [],
    allowedFormats: preset?.allowedFormats ?? [],
    maxFileSizeBytes: preset?.maxFileSizeBytes ?? null,
    useFilename: preset?.useFilename ?? true,
    uniqueFilename: preset?.uniqueFilename ?? true,
    overwrite: preset?.overwrite ?? false,
    incomingTransformation: preset?.incomingTransformation ?? '',
    eagerTransformations: preset?.eagerTransformations ?? [],
    aiTagging: preset?.aiTagging ?? false,
    moderation: preset?.moderation ?? false,
  };
}

function toInput(v: FormValues): UploadPresetInput {
  return {
    name: v.name.trim(),
    unsigned: v.unsigned,
    folder: normalizeFolder(v.folder) || null,
    publicIdPrefix: v.publicIdPrefix.trim() || null,
    access: v.access === 'INHERIT' ? null : v.access,
    tags: v.tags,
    allowedFormats: v.allowedFormats,
    maxFileSizeBytes: v.maxFileSizeBytes,
    useFilename: v.useFilename,
    uniqueFilename: v.uniqueFilename,
    overwrite: v.overwrite,
    incomingTransformation: v.incomingTransformation.trim() || null,
    eagerTransformations: v.eagerTransformations,
    aiTagging: v.aiTagging,
    moderation: v.moderation,
  };
}

export function PresetDialog({
  open,
  onOpenChange,
  projectId,
  preset,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  /** null → create. */
  preset: UploadPresetDto | null;
}) {
  const queryClient = useQueryClient();
  const values = useMemo(() => toValues(preset), [preset]);
  const form = useForm<FormValues>({ resolver: zodResolver(schema), values });
  const { register, control, handleSubmit, formState, watch, reset } = form;
  const errors = formState.errors;
  const unsigned = watch('unsigned');
  const overwrite = watch('overwrite');
  const uniqueFilename = watch('uniqueFilename');

  const save = useMutation({
    mutationFn: (input: UploadPresetInput) =>
      preset
        ? api.patch<UploadPresetDto>(`/upload-presets/${preset.id}`, input, { projectId })
        : api.post<UploadPresetDto>('/upload-presets', { projectId, ...input }, { projectId }),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: qk.presets(projectId) });
      toast.success(preset ? `Preset “${saved.name}” updated` : `Preset “${saved.name}” created`);
      onOpenChange(false);
    },
    onError: (err) => toastError(err),
  });

  const close = (next: boolean) => {
    if (save.isPending) return;
    if (!next) reset(values);
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{preset ? `Edit preset “${preset.name}”` : 'Create upload preset'}</DialogTitle>
          <DialogDescription>
            A preset bundles upload options under a name. Pass <code className="font-mono text-xs">upload_preset</code> with an upload to apply them.
          </DialogDescription>
        </DialogHeader>

        <form id="preset-form" className="space-y-6" noValidate onSubmit={handleSubmit((v) => save.mutate(toInput(v)))}>
          <section className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="preset-name">Name</Label>
              <Input id="preset-name" className="font-mono" placeholder="product-images" aria-invalid={!!errors.name} {...register('name')} />
              {errors.name ? (
                <p className="text-sm text-destructive">{errors.name.message}</p>
              ) : (
                <p className="text-xs text-muted-foreground">Unique within the project. Renaming breaks clients that still send the old name.</p>
              )}
            </div>
            <Controller
              control={control}
              name="unsigned"
              render={({ field }) => (
                <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
                  <div className="space-y-1">
                    <Label htmlFor="preset-unsigned">Unsigned uploads</Label>
                    <p className="text-sm text-muted-foreground">
                      Allow uploads without credentials, using only the cloud name and this preset name (for example straight from a browser or
                      mobile app).
                    </p>
                  </div>
                  <Switch id="preset-unsigned" checked={field.value} onCheckedChange={field.onChange} />
                </div>
              )}
            />
            {unsigned ? (
              <Alert variant="warning">
                <ShieldAlert />
                <AlertTitle>Anyone who knows the preset name can upload</AlertTitle>
                <AlertDescription>
                  Preset names are visible in client code. Restrict the allowed formats and maximum size, upload into a dedicated folder and keep
                  moderation on. Unsigned uploads are rate-limited per IP address.
                </AlertDescription>
              </Alert>
            ) : null}
          </section>

          <Separator />

          <section className="space-y-4">
            <h3 className="text-sm font-medium">Destination</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="preset-folder">Folder</Label>
                <Input id="preset-folder" className="font-mono" placeholder="products/shoes" aria-invalid={!!errors.folder} {...register('folder')} />
                {errors.folder ? (
                  <p className="text-sm text-destructive">{errors.folder.message}</p>
                ) : (
                  <p className="text-xs text-muted-foreground">Created automatically. Empty = the root folder.</p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="preset-prefix">Public ID prefix</Label>
                <Input id="preset-prefix" className="font-mono" placeholder="catalog" aria-invalid={!!errors.publicIdPrefix} {...register('publicIdPrefix')} />
                {errors.publicIdPrefix ? (
                  <p className="text-sm text-destructive">{errors.publicIdPrefix.message}</p>
                ) : (
                  <p className="text-xs text-muted-foreground">Path segment placed before every public ID (after the folder).</p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="preset-access">Access</Label>
                <Controller
                  control={control}
                  name="access"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="preset-access" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="INHERIT">Project default</SelectItem>
                        <SelectItem value="PUBLIC">Public</SelectItem>
                        <SelectItem value="SIGNED">Signed</SelectItem>
                        <SelectItem value="PRIVATE">Private</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="preset-tags">Tags</Label>
                <Controller
                  control={control}
                  name="tags"
                  render={({ field }) => <TagInput id="preset-tags" value={field.value} onChange={field.onChange} />}
                />
                <p className="text-xs text-muted-foreground">Added to every asset uploaded with this preset.</p>
              </div>
            </div>
          </section>

          <Separator />

          <section className="space-y-4">
            <h3 className="text-sm font-medium">Restrictions</h3>
            <div className="space-y-2 sm:max-w-xs">
              <Label htmlFor="preset-max-size">Maximum file size</Label>
              <Controller
                control={control}
                name="maxFileSizeBytes"
                render={({ field }) => (
                  <ByteSizeInput
                    id="preset-max-size"
                    value={field.value}
                    onChange={field.onChange}
                    units={['KB', 'MB', 'GB']}
                    defaultUnit="MB"
                    placeholder="Project limit"
                    invalid={!!errors.maxFileSizeBytes}
                  />
                )}
              />
              {errors.maxFileSizeBytes ? (
                <p className="text-sm text-destructive">{errors.maxFileSizeBytes.message}</p>
              ) : (
                <p className="text-xs text-muted-foreground">Empty = the project limit. The lower of both applies.</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="preset-formats">Allowed formats</Label>
              <Controller
                control={control}
                name="allowedFormats"
                render={({ field }) => (
                  <FormatPicker id="preset-formats" value={field.value} onChange={field.onChange} emptyLabel="Every format allowed by the project is accepted." />
                )}
              />
            </div>
          </section>

          <Separator />

          <section className="space-y-3">
            <h3 className="text-sm font-medium">Naming</h3>
            <SwitchRow control={control} name="useFilename" label="Use original filename" description="Derive the public ID from the uploaded file name instead of a random ID." />
            <SwitchRow
              control={control}
              name="uniqueFilename"
              label="Unique filename"
              description="Append a short random suffix so uploads never collide with an existing public ID."
            />
            <SwitchRow
              control={control}
              name="overwrite"
              label="Overwrite existing"
              description="Replace the asset that already uses the same public ID (creates a new version)."
            />
            {overwrite && uniqueFilename ? (
              <p className="text-xs text-muted-foreground">Overwrite only takes effect when unique filenames are off or an explicit public ID is sent.</p>
            ) : null}
          </section>

          <Separator />

          <section className="space-y-4">
            <h3 className="text-sm font-medium">Processing</h3>
            <div className="space-y-2">
              <Label htmlFor="preset-incoming">Incoming transformation</Label>
              <Input
                id="preset-incoming"
                className="font-mono text-xs md:text-xs"
                placeholder="c_limit,w_2560,h_2560"
                aria-invalid={!!errors.incomingTransformation}
                {...register('incomingTransformation')}
              />
              {errors.incomingTransformation ? (
                <p className="text-sm text-destructive">{errors.incomingTransformation.message}</p>
              ) : (
                <p className="text-xs text-muted-foreground">Applied to the original before it is stored (for example to cap the resolution).</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="preset-eager">Eager transformations</Label>
              <Controller
                control={control}
                name="eagerTransformations"
                render={({ field }) => (
                  <StringListEditor
                    id="preset-eager"
                    value={field.value}
                    onChange={field.onChange}
                    placeholder="c_fill,w_400,h_400/f_webp"
                    validate={transformationError}
                    max={MAX_EAGER}
                    emptyText="Derivatives generated right after upload, so the first request is already cached."
                  />
                )}
              />
              {errors.eagerTransformations ? <p className="text-sm text-destructive">{errors.eagerTransformations.message}</p> : null}
            </div>
            <SwitchRow control={control} name="aiTagging" label="AI tagging" description="Detect objects and scenes and add them as AI tags." />
            <SwitchRow control={control} name="moderation" label="Moderation" description="Check uploads for unsafe content and quarantine flagged assets." />
          </section>
        </form>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => close(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="preset-form" loading={save.isPending}>
            {preset ? 'Save changes' : 'Create preset'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SwitchRow({
  control,
  name,
  label,
  description,
}: {
  control: Control<FormValues>;
  name: 'useFilename' | 'uniqueFilename' | 'overwrite' | 'aiTagging' | 'moderation';
  label: string;
  description: string;
}) {
  const id = `preset-${name}`;
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-0.5">
            <Label htmlFor={id}>{label}</Label>
            <p className="text-xs text-muted-foreground">{description}</p>
          </div>
          <Switch id={id} checked={field.value} onCheckedChange={field.onChange} />
        </div>
      )}
    />
  );
}
