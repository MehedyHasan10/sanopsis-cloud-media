'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, BookmarkPlus, Link2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { NamedTransformationDto, Paginated } from '@cloudmedia/shared';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { CopyButton } from '@/components/common/copy-button';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { useWorkspace } from '@/lib/workspace';

/** Same grammar as the `t_` parameter (packages/shared transformations.ts). */
const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function asList<T>(data: T[] | Paginated<T> | undefined): T[] {
  if (!data) return [];
  return Array.isArray(data) ? data : data.items;
}

export function PresetsPanel({
  projectId,
  transformation,
  transformationValid,
  onLoad,
  onUseNamed,
}: {
  projectId: string;
  /** Current canonical transformation (what "Save as preset" stores). */
  transformation: string;
  transformationValid: boolean;
  onLoad: (preset: NamedTransformationDto) => void;
  onUseNamed: (name: string) => void;
}) {
  const { can } = useWorkspace();
  const canManage = can('presets:manage');
  const queryClient = useQueryClient();
  const [saveOpen, setSaveOpen] = useState(false);
  const [deleting, setDeleting] = useState<NamedTransformationDto | null>(null);

  const query = useQuery({
    queryKey: qk.transformations(projectId),
    queryFn: ({ signal }) =>
      api.get<NamedTransformationDto[] | Paginated<NamedTransformationDto>>('/transformations', { query: { projectId }, projectId, signal }),
    select: asList,
  });

  const remove = useMutation({
    mutationFn: (preset: NamedTransformationDto) => api.delete(`/transformations/${preset.id}`, { projectId }),
    onSuccess: (_, preset) => {
      toast.success(`Preset t_${preset.name} deleted`);
      void queryClient.invalidateQueries({ queryKey: qk.transformations(projectId) });
    },
    onError: (err) => toastError(err),
  });

  const presets = query.data ?? [];
  const canSave = canManage && transformationValid && transformation !== '';

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Bookmark className="size-4 text-muted-foreground" aria-hidden />
          Presets
        </CardTitle>
        <CardDescription>Named transformations of this project, usable in URLs as t_&lt;name&gt;.</CardDescription>
        {canManage ? (
          <CardAction>
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={canSave ? undefined : 0}>
                  <Button size="sm" variant="outline" disabled={!canSave} onClick={() => setSaveOpen(true)}>
                    <BookmarkPlus /> Save
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {canSave ? 'Save the current transformation as a preset' : 'Build a valid transformation first'}
              </TooltipContent>
            </Tooltip>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        {query.isPending ? (
          <div className="space-y-2">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} compact />
        ) : presets.length === 0 ? (
          <EmptyState
            icon={Bookmark}
            title="No presets yet"
            description={
              canManage
                ? 'Save a transformation to reuse it in delivery URLs, upload presets and SDKs.'
                : 'Presets created by your team will appear here.'
            }
            className="py-8"
          />
        ) : (
          <ul className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {presets.map((preset) => (
              <li key={preset.id} className="group rounded-lg border bg-card p-3 transition-colors hover:border-primary/50">
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    className="min-w-0 flex-1 rounded text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    onClick={() => onLoad(preset)}
                    aria-label={`Load preset ${preset.name} into the controls`}
                  >
                    <p className="truncate font-mono text-sm font-medium">t_{preset.name}</p>
                    {preset.description ? <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{preset.description}</p> : null}
                    <p className="mt-1 truncate font-mono text-[11px] text-muted-foreground" title={preset.transformation}>
                      {preset.transformation}
                    </p>
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button variant="ghost" size="icon-xs" aria-label={`Reference t_${preset.name}`} onClick={() => onUseNamed(preset.name)}>
                          <Link2 />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Start from t_{preset.name} (reference)</TooltipContent>
                    </Tooltip>
                    <CopyButton value={`t_${preset.name}`} size="icon-xs" variant="ghost" toastMessage={`Copied t_${preset.name}`} />
                    {canManage ? (
                      <Button variant="ghost" size="icon-xs" aria-label={`Delete preset ${preset.name}`} onClick={() => setDeleting(preset)}>
                        <Trash2 />
                      </Button>
                    ) : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <SavePresetDialog
        open={saveOpen}
        onOpenChange={setSaveOpen}
        projectId={projectId}
        transformation={transformation}
        existing={presets.map((p) => p.name)}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete preset t_${deleting?.name ?? ''}?`}
        description="Delivery URLs that reference this named transformation will stop working. Derivatives already generated stay cached until they expire."
        confirmLabel="Delete preset"
        onConfirm={async () => {
          if (deleting) await remove.mutateAsync(deleting);
        }}
      />
    </Card>
  );
}

function SavePresetDialog({
  open,
  onOpenChange,
  projectId,
  transformation,
  existing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  transformation: string;
  existing: string[];
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [touched, setTouched] = useState(false);

  const nameError = !name
    ? 'Enter a name'
    : !NAME_PATTERN.test(name)
      ? 'Use 1–64 lowercase letters, digits, “_” or “-”, starting with a letter or digit'
      : existing.includes(name)
        ? 'A preset with this name already exists'
        : null;

  const save = useMutation({
    mutationFn: () =>
      api.post<NamedTransformationDto>(
        '/transformations',
        { projectId, name, transformation, description: description.trim() || undefined },
        { projectId },
      ),
    onSuccess: (preset) => {
      toast.success(`Preset t_${preset.name} saved`);
      void queryClient.invalidateQueries({ queryKey: qk.transformations(projectId) });
      setName('');
      setDescription('');
      setTouched(false);
      onOpenChange(false);
    },
    onError: (err) => toastError(err),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (save.isPending) return;
        if (!next) setTouched(false);
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (!nameError) save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>Save as preset</DialogTitle>
            <DialogDescription>Reference it in delivery URLs as t_&lt;name&gt; and in upload presets as an eager transformation.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="preset-name">Name</Label>
            <div className="flex items-center rounded-md border focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50">
              <span className="pl-3 font-mono text-sm text-muted-foreground">t_</span>
              <Input
                id="preset-name"
                value={name}
                onChange={(e) => setName(e.target.value.toLowerCase())}
                onBlur={() => setTouched(true)}
                maxLength={64}
                autoComplete="off"
                placeholder="product_card"
                aria-invalid={touched && !!nameError}
                aria-describedby="preset-name-error"
                className="border-0 pl-0.5 font-mono shadow-none focus-visible:ring-0"
              />
            </div>
            {touched && nameError ? (
              <p id="preset-name-error" className="text-xs text-destructive">
                {nameError}
              </p>
            ) : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="preset-description">Description (optional)</Label>
            <Textarea
              id="preset-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Where this transformation is used"
            />
          </div>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">Transformation</p>
            <p className="rounded-md border bg-muted/50 px-3 py-2 font-mono text-xs break-all">{transformation}</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              Save preset
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
