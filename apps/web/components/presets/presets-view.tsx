'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Code2, MoreHorizontal, Pencil, Plus, ShieldAlert, Sparkles, SlidersHorizontal, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ProjectDto, UploadPresetDto } from '@cloudmedia/shared';
import { AccessBadge } from '@/components/common/badges';
import { CodeBlock } from '@/components/common/code-block';
import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { PageHeader } from '@/components/common/page-header';
import { RequireProject } from '@/components/common/require-project';
import { PresetDialog } from '@/components/presets/preset-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { api } from '@/lib/api/client';
import { useConfig } from '@/lib/config';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatBytes, formatDate } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';

export function PresetsView() {
  return <RequireProject>{({ projectId, project }) => <PresetsContent key={projectId} projectId={projectId} project={project} />}</RequireProject>;
}

function PresetsContent({ projectId, project }: { projectId: string; project: ProjectDto }) {
  const { can } = useWorkspace();
  const canManage = can('presets:manage');
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<UploadPresetDto | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [usage, setUsage] = useState<UploadPresetDto | null>(null);
  const [deleting, setDeleting] = useState<UploadPresetDto | null>(null);

  const query = useQuery({
    queryKey: qk.presets(projectId),
    queryFn: ({ signal }) => api.get<UploadPresetDto[]>('/upload-presets', { query: { projectId }, projectId, signal }),
  });

  const remove = useMutation({
    mutationFn: (preset: UploadPresetDto) => api.delete(`/upload-presets/${preset.id}`, { projectId }),
    onSuccess: async (_, preset) => {
      await queryClient.invalidateQueries({ queryKey: qk.presets(projectId) });
      toast.success(`Preset “${preset.name}” deleted`);
    },
    onError: (err) => toastError(err),
  });

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };
  const openEdit = (preset: UploadPresetDto) => {
    setEditing(preset);
    setDialogOpen(true);
  };

  const presets = query.data ?? [];

  return (
    <div>
      <PageHeader
        title="Upload presets"
        description={`Reusable upload settings for ${project.name}. Reference a preset by name with the upload_preset field.`}
        actions={
          canManage ? (
            <Button onClick={openCreate}>
              <Plus className="size-4" /> New preset
            </Button>
          ) : null
        }
      />

      {query.isPending ? (
        <Card className="gap-0 p-0">
          <div className="space-y-2 p-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        </Card>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : presets.length === 0 ? (
        <EmptyState
          icon={SlidersHorizontal}
          title="No upload presets"
          description="Presets let clients upload with a single name instead of repeating folder, tags, access, format restrictions and eager transformations on every request."
          action={
            canManage ? (
              <Button onClick={openCreate}>
                <Plus className="size-4" /> Create a preset
              </Button>
            ) : null
          }
        />
      ) : (
        <Card className="gap-0 overflow-hidden p-0">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead className="pl-4">Name</TableHead>
                <TableHead>Mode</TableHead>
                <TableHead>Folder</TableHead>
                <TableHead>Access</TableHead>
                <TableHead className="hidden lg:table-cell">Tags</TableHead>
                <TableHead className="hidden md:table-cell">Formats</TableHead>
                <TableHead className="hidden md:table-cell">Max size</TableHead>
                <TableHead className="hidden xl:table-cell">AI</TableHead>
                <TableHead className="hidden lg:table-cell">Created</TableHead>
                <TableHead className="pr-4 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {presets.map((preset) => (
                <TableRow key={preset.id}>
                  <TableCell className="pl-4">
                    <button type="button" className="font-mono text-sm font-medium hover:underline" onClick={() => setUsage(preset)}>
                      {preset.name}
                    </button>
                    {preset.incomingTransformation || preset.eagerTransformations.length ? (
                      <p className="mt-0.5 max-w-[16rem] truncate font-mono text-[11px] text-muted-foreground">
                        {[preset.incomingTransformation ? `in: ${preset.incomingTransformation}` : null, preset.eagerTransformations.length ? `eager: ${preset.eagerTransformations.length}` : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {preset.unsigned ? (
                      <Badge variant="warning" className="gap-1">
                        <ShieldAlert className="size-3" /> Unsigned
                      </Badge>
                    ) : (
                      <Badge variant="secondary">Signed</Badge>
                    )}
                  </TableCell>
                  <TableCell className="max-w-[12rem] truncate font-mono text-xs">{preset.folder || <span className="text-muted-foreground">/</span>}</TableCell>
                  <TableCell>{preset.access ? <AccessBadge access={preset.access} /> : <span className="text-xs text-muted-foreground">Inherit</span>}</TableCell>
                  <TableCell className="hidden lg:table-cell">
                    <BadgeList items={preset.tags} empty="—" />
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    {preset.allowedFormats.length === 0 ? (
                      <span className="text-xs text-muted-foreground">All</span>
                    ) : (
                      <BadgeList items={preset.allowedFormats} mono />
                    )}
                  </TableCell>
                  <TableCell className="hidden tabular-nums md:table-cell">
                    {preset.maxFileSizeBytes ? formatBytes(preset.maxFileSizeBytes) : <span className="text-xs text-muted-foreground">Project limit</span>}
                  </TableCell>
                  <TableCell className="hidden xl:table-cell">
                    <div className="flex flex-wrap gap-1">
                      {preset.aiTagging ? (
                        <Badge variant="info" className="gap-1">
                          <Sparkles className="size-3" /> Tagging
                        </Badge>
                      ) : null}
                      {preset.moderation ? <Badge variant="info">Moderation</Badge> : null}
                      {!preset.aiTagging && !preset.moderation ? <span className="text-xs text-muted-foreground">—</span> : null}
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground lg:table-cell">{formatDate(preset.createdAt)}</TableCell>
                  <TableCell className="pr-4 text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${preset.name}`}>
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setUsage(preset)}>
                          <Code2 className="size-4" /> Usage snippet
                        </DropdownMenuItem>
                        {canManage ? (
                          <>
                            <DropdownMenuItem onSelect={() => openEdit(preset)}>
                              <Pencil className="size-4" /> Edit
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(preset)}>
                              <Trash2 className="size-4" /> Delete
                            </DropdownMenuItem>
                          </>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}

      {canManage ? <PresetDialog key={editing?.id ?? 'new'} open={dialogOpen} onOpenChange={setDialogOpen} projectId={projectId} preset={editing} /> : null}

      <UsageDialog preset={usage} project={project} onOpenChange={(open) => !open && setUsage(null)} />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={`Delete preset “${deleting?.name ?? ''}”?`}
        description="Uploads that still reference this preset name will be rejected. Assets uploaded with it are not affected."
        confirmLabel="Delete preset"
        onConfirm={async () => {
          if (deleting) await remove.mutateAsync(deleting);
        }}
      />
    </div>
  );
}

function BadgeList({ items, empty = '—', mono, limit = 3 }: { items: string[]; empty?: string; mono?: boolean; limit?: number }) {
  if (items.length === 0) return <span className="text-xs text-muted-foreground">{empty}</span>;
  const shown = items.slice(0, limit);
  const rest = items.slice(limit);
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map((item) => (
        <Badge key={item} variant="outline" className={mono ? 'font-mono' : undefined}>
          {item}
        </Badge>
      ))}
      {rest.length ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge variant="muted" tabIndex={0}>
              +{rest.length}
            </Badge>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs">{rest.join(', ')}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}

function UsageDialog({ preset, project, onOpenChange }: { preset: UploadPresetDto | null; project: ProjectDto; onOpenChange: (open: boolean) => void }) {
  const { apiUrl } = useConfig();
  const endpoint = `${apiUrl}/api/v1/upload`;
  const name = preset?.name ?? '';

  const curlSigned = [`curl -X POST "${endpoint}" \\`, `  -u "<api_key>:<api_secret>" \\`, `  -F "file=@./photo.jpg" \\`, `  -F "upload_preset=${name}"`].join('\n');
  const curlUnsigned = [`curl -X POST "${endpoint}" \\`, `  -F "file=@./photo.jpg" \\`, `  -F "cloud_name=${project.cloudName}" \\`, `  -F "upload_preset=${name}"`].join('\n');
  const browser = [
    `const form = new FormData();`,
    `form.append('file', fileInput.files[0]);`,
    `form.append('cloud_name', '${project.cloudName}');`,
    `form.append('upload_preset', '${name}');`,
    ``,
    `const res = await fetch('${endpoint}', { method: 'POST', body: form });`,
    `const asset = await res.json(); // AssetDto: asset.url, asset.publicId, …`,
  ].join('\n');
  const sdk = [
    `import { CloudMedia } from '@cloudmedia/sdk';`,
    ``,
    `const cm = CloudMedia.fromEnv(); // CLOUDMEDIA_API_URL, CLOUDMEDIA_API_KEY, CLOUDMEDIA_API_SECRET`,
    `const asset = await cm.upload('./photo.jpg', { uploadPreset: '${name}' });`,
  ].join('\n');

  return (
    <Dialog open={preset !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            Using <span className="font-mono">{name}</span>
          </DialogTitle>
          <DialogDescription>
            {preset?.unsigned
              ? 'This preset accepts unsigned uploads: clients only need the cloud name and the preset name.'
              : 'This preset is signed: uploads must be authenticated with API credentials, an upload token or a signature.'}
          </DialogDescription>
        </DialogHeader>
        <Tabs defaultValue={preset?.unsigned ? 'browser' : 'curl'}>
          <TabsList>
            <TabsTrigger value="curl">cURL</TabsTrigger>
            <TabsTrigger value="sdk">Node.js SDK</TabsTrigger>
            {preset?.unsigned ? <TabsTrigger value="browser">Browser</TabsTrigger> : null}
          </TabsList>
          <TabsContent value="curl" className="space-y-3">
            {preset?.unsigned ? (
              <>
                <p className="text-sm text-muted-foreground">Unsigned (no credentials):</p>
                <CodeBlock code={curlUnsigned} language="bash" />
                <p className="text-sm text-muted-foreground">With API credentials:</p>
              </>
            ) : null}
            <CodeBlock code={curlSigned} language="bash" />
          </TabsContent>
          <TabsContent value="sdk">
            <CodeBlock code={sdk} language="ts" />
          </TabsContent>
          {preset?.unsigned ? (
            <TabsContent value="browser">
              <CodeBlock code={browser} language="js" />
            </TabsContent>
          ) : null}
        </Tabs>
        <p className="text-xs text-muted-foreground">
          The <span className="font-mono">uploadPreset</span> field name (camelCase) is accepted as well. Options sent with the upload override the
          preset; tags and eager transformations are combined.
        </p>
      </DialogContent>
    </Dialog>
  );
}
