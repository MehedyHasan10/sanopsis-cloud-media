'use client';

import { useMutation } from '@tanstack/react-query';
import { AlertTriangle, ExternalLink, Info, KeyRound, ShieldAlert } from 'lucide-react';
import { DEFAULT_LIMITS, type AssetDto, type ProjectDto } from '@cloudmedia/shared';
import { CopyButton } from '@/components/common/copy-button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api/client';
import type { SignedUrlResult } from '@/lib/api-contract-extensions';
import { toastError } from '@/lib/errors';
import { formatDateTime } from '@/lib/utils';

export interface LoadNotes {
  source: string;
  ignored: string[];
  normalized: boolean;
}

export function TransformationPanel({
  asset,
  project,
  transformation,
  validationError,
  stepCount,
  draft,
  draftError,
  notes,
  onDraftChange,
  onDraftCommit,
  onDraftCancel,
  deliveryUrl,
}: {
  asset: AssetDto;
  project: ProjectDto;
  transformation: string;
  validationError: string | null;
  stepCount: number;
  draft: string | null;
  draftError: string | null;
  notes: LoadNotes | null;
  onDraftChange: (value: string) => void;
  onDraftCommit: () => void;
  onDraftCancel: () => void;
  deliveryUrl: string;
}) {
  const error = draft !== null && draftError ? draftError : validationError;
  const isPublic = asset.access === 'PUBLIC';

  const signed = useMutation({
    mutationFn: async (forTransformation: string) => {
      const res = await api.post<SignedUrlResult>(
        `/assets/${asset.id}/signed-url`,
        { transformation: forTransformation || undefined, expiresIn: 3600 },
        { projectId: project.id },
      );
      return { ...res, transformation: forTransformation };
    },
    onError: (err) => toastError(err),
  });
  const signedOutdated = signed.data !== undefined && signed.data.transformation !== transformation;

  return (
    <Card className="gap-5">
      <CardHeader>
        <CardTitle className="text-base">Transformation & delivery URL</CardTitle>
        <CardDescription>The canonical string updates as you change the controls. Edit it directly to load a string into the controls.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="studio-raw">Transformation string</Label>
            <span className="text-xs text-muted-foreground tabular-nums">
              {stepCount}/{DEFAULT_LIMITS.maxSteps} steps · {transformation.length}/{DEFAULT_LIMITS.maxLength} chars
            </span>
          </div>
          <div className="flex gap-2">
            <Input
              id="studio-raw"
              value={draft ?? transformation}
              onChange={(e) => onDraftChange(e.target.value)}
              onBlur={onDraftCommit}
              onKeyDown={(e) => {
                if (e.key === 'Escape') onDraftCancel();
                if (e.key === 'Enter') onDraftCommit();
              }}
              placeholder="e.g. w_800,h_600,c_fill,g_auto/q_auto,f_auto"
              spellCheck={false}
              autoComplete="off"
              aria-invalid={!!error || undefined}
              aria-describedby="studio-raw-help"
              className="font-mono text-xs"
            />
            <CopyButton value={transformation} toastMessage="Transformation copied" />
          </div>
          {error ? (
            <p id="studio-raw-help" role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
              <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden /> {error}
            </p>
          ) : (
            <p id="studio-raw-help" className="text-xs text-muted-foreground">
              Steps are separated by “/”, parameters by “,”. Press Esc to discard edits.
            </p>
          )}
          {notes ? (
            <Alert variant="warning">
              <Info />
              <AlertTitle>
                {notes.ignored.length ? `Loaded ${notes.source} partially` : `Loaded ${notes.source}`}
              </AlertTitle>
              <AlertDescription>
                {notes.ignored.length ? (
                  <p>The Studio controls cannot represent: {notes.ignored.join('; ')}. These parts were left out.</p>
                ) : null}
                {notes.normalized ? <p>Chained steps were rearranged into the Studio’s step layout, so the result can differ slightly.</p> : null}
              </AlertDescription>
            </Alert>
          ) : null}
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="studio-url">Delivery URL</Label>
            {isPublic ? <Badge variant="success">Public</Badge> : <Badge variant="warning">{asset.access === 'SIGNED' ? 'Signed' : 'Private'} asset</Badge>}
          </div>
          <div className="flex gap-2">
            <Input id="studio-url" readOnly value={deliveryUrl} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
            <CopyButton value={deliveryUrl} toastMessage="Delivery URL copied" />
            {isPublic && !validationError ? (
              <Button variant="outline" size="icon-sm" asChild>
                <a href={deliveryUrl} target="_blank" rel="noopener noreferrer" aria-label="Open delivery URL in a new tab">
                  <ExternalLink />
                </a>
              </Button>
            ) : null}
          </div>
          {project.strictTransformations ? (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <ShieldAlert className="mt-px size-3.5 shrink-0" aria-hidden />
              Strict transformations are enabled for this project: only named transformations (t_) or signed URLs can create new derivatives.
            </p>
          ) : null}
        </div>

        <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-medium">Signed URL</p>
              <p className="text-xs text-muted-foreground">
                {isPublic
                  ? 'Optional for public assets; required when strict transformations block new variants.'
                  : 'This asset is not public, so the plain URL above is refused without a signature. Share a signed URL instead.'}
              </p>
            </div>
            <Button
              size="sm"
              variant={isPublic ? 'outline' : 'default'}
              onClick={() => signed.mutate(transformation)}
              loading={signed.isPending}
              disabled={!!validationError}
            >
              {signed.isPending ? null : <KeyRound />} Generate (1 hour)
            </Button>
          </div>
          {signed.data ? (
            <div className="space-y-1.5">
              <div className="flex gap-2">
                <Input readOnly value={signed.data.url} aria-label="Signed URL" className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
                <CopyButton value={signed.data.url} toastMessage="Signed URL copied" />
              </div>
              <p className="text-xs text-muted-foreground">
                Expires {formatDateTime(signed.data.expiresAt)}
                {signedOutdated ? ' · generated for a previous transformation, generate again to include your latest changes' : ''}
              </p>
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
