'use client';

import { useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FileUp, TriangleAlert, X } from 'lucide-react';
import { FORMATS, validatePublicId, type AssetDto, type FolderDto } from '@cloudmedia/shared';
import { CopyButton } from '@/components/common/copy-button';
import { FolderPickerDialog } from '@/components/folders/folder-dialogs';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api/client';
import type { SignedUrlResult } from '@/lib/api-contract-extensions';
import { toastError } from '@/lib/errors';
import { cn, copyToClipboard, formatBytes, formatDateTime, formatRelative } from '@/lib/utils';
import { assetDeliveryUrl, CATEGORY_SINGULAR, SIGNED_URL_EXPIRY } from './asset-utils';
import { useAssetProject, useInvalidateAsset, useSetAssetData } from './use-asset';

// -------------------------------------------------------------------------------------------------
// Signed URL (expiry select → POST /assets/:id/signed-url)
// -------------------------------------------------------------------------------------------------

export function SignedUrlPopover({ asset, children, align = 'end' }: { asset: Pick<AssetDto, 'id'>; children: ReactNode; align?: 'start' | 'end' | 'center' }) {
  const [expiry, setExpiry] = useState<string>(SIGNED_URL_EXPIRY[0].value);
  const [result, setResult] = useState<SignedUrlResult | null>(null);
  const create = useMutation({
    mutationFn: (expiresIn: number) => api.post<SignedUrlResult>(`/assets/${asset.id}/signed-url`, { expiresIn }),
    onSuccess: async (res) => {
      setResult(res);
      if (await copyToClipboard(res.url)) toast.success('Signed URL copied', { description: `Expires ${formatRelative(res.expiresAt)}` });
    },
    onError: (err) => toastError(err),
  });

  return (
    <Popover onOpenChange={(open) => !open && setResult(null)}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-80 space-y-3">
        <div className="space-y-1">
          <p className="text-sm font-medium">Signed URL</p>
          <p className="text-xs text-muted-foreground">An expiring delivery link that works whatever the access mode.</p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={expiry} onValueChange={setExpiry}>
            <SelectTrigger size="sm" className="flex-1" aria-label="Expires in">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SIGNED_URL_EXPIRY.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  Expires in {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" loading={create.isPending} onClick={() => create.mutate(Number(expiry))}>
            Generate
          </Button>
        </div>
        {result ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <Input readOnly value={result.url} onFocus={(e) => e.currentTarget.select()} aria-label="Signed URL" className="h-8 font-mono text-xs" />
              <CopyButton value={result.url} size="icon-sm" />
            </div>
            <p className="text-xs text-muted-foreground">Valid until {formatDateTime(result.expiresAt)}</p>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

// -------------------------------------------------------------------------------------------------
// Public id
// -------------------------------------------------------------------------------------------------

export function PublicIdDialog({ open, onOpenChange, asset }: { open: boolean; onOpenChange: (open: boolean) => void; asset: AssetDto }) {
  const [value, setValue] = useState(asset.publicId);
  const [touched, setTouched] = useState(false);
  const { base } = useAssetProject(asset);
  const invalidate = useInvalidateAsset();
  const setData = useSetAssetData();
  const trimmed = value.trim();
  const error = validatePublicId(trimmed);
  const unchanged = trimmed === asset.publicId;

  const save = useMutation({
    mutationFn: () => api.patch<AssetDto>(`/assets/${asset.id}`, { publicId: trimmed }),
    onSuccess: (updated) => {
      setData(updated);
      invalidate(updated, { everything: true });
      toast.success('Public ID changed', { description: updated.publicId });
      onOpenChange(false);
    },
    onError: (err) => toastError(err),
  });

  const handleOpenChange = (next: boolean) => {
    if (save.isPending) return;
    if (next) {
      setValue(asset.publicId);
      setTouched(false);
    }
    onOpenChange(next);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!error && !unchanged) save.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Change public ID</DialogTitle>
          <DialogDescription>The public ID is the path of the asset in every delivery URL.</DialogDescription>
        </DialogHeader>
        <form id="public-id-form" onSubmit={submit} className="space-y-4" noValidate>
          <Alert variant="warning">
            <TriangleAlert />
            <AlertTitle>Delivery URLs will change</AlertTitle>
            <AlertDescription>
              Existing links, embeds, QR codes and cached copies that use the current URL stop working. Share links keep working.
            </AlertDescription>
          </Alert>
          <div className="space-y-2">
            <Label htmlFor="asset-public-id">Public ID</Label>
            <Input
              id="asset-public-id"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onBlur={() => setTouched(true)}
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
              aria-invalid={touched && !!error}
              aria-describedby="asset-public-id-help"
            />
            <p id="asset-public-id-help" className={cn('text-xs', touched && error ? 'text-destructive' : 'text-muted-foreground')}>
              {touched && error ? error : 'Letters, digits, "_", "-" and "."; use "/" to nest it in folders.'}
            </p>
          </div>
          {base && !error && !unchanged ? (
            <div className="space-y-1 rounded-md border bg-muted/40 p-3 text-xs">
              <p className="text-muted-foreground">New URL</p>
              <p className="break-all font-mono">{assetDeliveryUrl({ ...asset, publicId: trimmed }, base)}</p>
            </div>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="public-id-form" loading={save.isPending} disabled={unchanged || (touched && !!error)}>
            Change public ID
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// -------------------------------------------------------------------------------------------------
// Replace file (PUT /assets/:id/file, multipart with progress)
// -------------------------------------------------------------------------------------------------

export function ReplaceFileDialog({ open, onOpenChange, asset }: { open: boolean; onOpenChange: (open: boolean) => void; asset: AssetDto }) {
  const [file, setFile] = useState<File | null>(null);
  const [comment, setComment] = useState('');
  const [progress, setProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const invalidate = useInvalidateAsset();
  const setData = useSetAssetData();
  const accept = FORMATS.filter((f) => f.category === asset.category)
    .flatMap((f) => f.extensions.map((ext) => `.${ext}`))
    .join(',');

  const reset = () => {
    setFile(null);
    setComment('');
    setProgress(null);
    setDragging(false);
  };

  const upload = useMutation({
    mutationFn: async (input: { file: File; comment: string }) => {
      const form = new FormData();
      if (input.comment) form.append('comment', input.comment);
      form.append('file', input.file, input.file.name);
      const controller = new AbortController();
      abortRef.current = controller;
      return api.upload<AssetDto>(`/assets/${asset.id}/file`, form, {
        method: 'PUT',
        signal: controller.signal,
        onProgress: (loaded, total) => setProgress({ loaded, total }),
      });
    },
    onSuccess: (updated) => {
      setData(updated);
      invalidate(updated, { everything: true, folders: true });
      toast.success(updated.status === 'READY' ? `File replaced — now version ${updated.version}` : 'File uploaded — processing the new version');
      reset();
      onOpenChange(false);
    },
    onError: (err) => toastError(err),
    onSettled: () => {
      abortRef.current = null;
    },
  });

  const handleOpenChange = (next: boolean) => {
    if (upload.isPending) return;
    if (!next) reset();
    onOpenChange(next);
  };

  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragging(false);
    const dropped = e.dataTransfer.files[0];
    if (dropped) setFile(dropped);
  };

  const percent = progress && progress.total > 0 ? Math.round((progress.loaded / progress.total) * 100) : 0;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Replace file</DialogTitle>
          <DialogDescription>
            Uploads new content for <span className="font-medium text-foreground">{asset.filename}</span>. The public ID and URLs stay the same; the
            current file is kept as version {asset.version} in the history.
          </DialogDescription>
        </DialogHeader>
        <form
          id="replace-file-form"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (file) upload.mutate({ file, comment: comment.trim() });
          }}
        >
          <label
            htmlFor="replace-file-input"
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={cn(
              'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-8 text-center transition-colors hover:bg-accent/50',
              dragging && 'border-primary bg-primary/5',
              upload.isPending && 'pointer-events-none opacity-60',
            )}
          >
            <FileUp className="size-6 text-muted-foreground" aria-hidden />
            {file ? (
              <span className="text-sm">
                <span className="font-medium">{file.name}</span> <span className="text-muted-foreground tabular-nums">· {formatBytes(file.size)}</span>
              </span>
            ) : (
              <span className="text-sm text-muted-foreground">
                Drop a {CATEGORY_SINGULAR[asset.category].toLowerCase()} file here or <span className="font-medium text-primary">browse</span>
              </span>
            )}
            <input
              id="replace-file-input"
              type="file"
              accept={accept}
              className="sr-only"
              disabled={upload.isPending}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </label>
          <div className="space-y-2">
            <Label htmlFor="replace-file-comment">Version comment (optional)</Label>
            <Textarea
              id="replace-file-comment"
              value={comment}
              maxLength={500}
              rows={2}
              placeholder="e.g. Color-corrected export"
              onChange={(e) => setComment(e.target.value)}
              disabled={upload.isPending}
            />
          </div>
          {upload.isPending ? (
            <div className="space-y-1.5" aria-live="polite">
              <Progress value={percent} />
              <p className="flex justify-between text-xs text-muted-foreground tabular-nums">
                <span>{percent < 100 ? 'Uploading…' : 'Processing on the server…'}</span>
                <span>
                  {progress ? `${formatBytes(progress.loaded)} / ${formatBytes(progress.total || file?.size || 0)}` : null} · {percent}%
                </span>
              </p>
            </div>
          ) : null}
        </form>
        <DialogFooter>
          {upload.isPending ? (
            <Button variant="outline" onClick={() => abortRef.current?.abort()}>
              <X /> Cancel upload
            </Button>
          ) : (
            <Button variant="outline" onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
          )}
          <Button type="submit" form="replace-file-form" disabled={!file} loading={upload.isPending}>
            Replace file
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// -------------------------------------------------------------------------------------------------
// Move / copy (FolderPickerDialog from the folders area)
// -------------------------------------------------------------------------------------------------

export function MoveAssetDialog({ open, onOpenChange, asset }: { open: boolean; onOpenChange: (open: boolean) => void; asset: AssetDto }) {
  const invalidate = useInvalidateAsset();
  const setData = useSetAssetData();
  // The picker keeps itself open while this runs, toasts a thrown error and closes when it resolves.
  const onConfirm = async (folder: FolderDto | null) => {
    const updated = await api.patch<AssetDto>(`/assets/${asset.id}`, { folderId: folder?.id ?? null });
    setData(updated);
    invalidate(updated, { everything: true, folders: true });
    toast.success(`Moved to ${folder ? folder.path : 'the root folder'}`, { description: `New public ID: ${updated.publicId}` });
  };
  return (
    <FolderPickerDialog
      open={open}
      onOpenChange={onOpenChange}
      projectId={asset.projectId}
      title="Move asset"
      description="Moving re-roots the public ID under the destination folder, so delivery URLs change."
      confirmLabel="Move here"
      currentFolderId={asset.folderId}
      initialFolderId={asset.folderId}
      onConfirm={onConfirm}
    />
  );
}

export function CopyAssetDialog({ open, onOpenChange, asset }: { open: boolean; onOpenChange: (open: boolean) => void; asset: AssetDto }) {
  const router = useRouter();
  const invalidate = useInvalidateAsset();
  const onConfirm = async (folder: FolderDto | null) => {
    const copy = await api.post<AssetDto>(`/assets/${asset.id}/copy`, { folderId: folder?.id ?? null });
    invalidate(asset, { folders: true });
    toast.success('Asset copied', { description: copy.publicId });
    router.push(`/media/${copy.id}`);
  };
  return (
    <FolderPickerDialog
      open={open}
      onOpenChange={onOpenChange}
      projectId={asset.projectId}
      title="Copy asset"
      description="Creates an independent copy (new public ID and version history) in the chosen folder."
      confirmLabel="Copy here"
      initialFolderId={asset.folderId}
      onConfirm={onConfirm}
    />
  );
}
