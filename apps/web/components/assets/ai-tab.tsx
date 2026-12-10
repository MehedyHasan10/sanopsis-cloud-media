'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ExternalLink, Images, Loader2, Plus, Sparkles } from 'lucide-react';
import type { AssetDto } from '@cloudmedia/shared';
import { AssetThumb } from '@/components/common/asset-thumb';
import { CopyButton } from '@/components/common/copy-button';
import { ErrorState } from '@/components/common/error-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api/client';
import type { AiJobResult, AiLabel, SimilarAsset } from '@/lib/api-contract-extensions';
import { errorMessage, toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatDateTime, formatRelative } from '@/lib/utils';
import { confidencePercent, isAiJob, MAX_TAGS, normalizeTag, parseAiJobResult, tagError } from './asset-utils';
import { useAssetJobs } from './jobs-tab';
import { useAssetProject, useInvalidateAsset, useSetAssetData } from './use-asset';

const MODERATION_VARIANT: Record<string, 'success' | 'warning' | 'destructive'> = {
  approved: 'success',
  flagged: 'warning',
  rejected: 'destructive',
};

export function ModerationBadge({ status }: { status: string }) {
  const variant = MODERATION_VARIANT[status.toLowerCase()] ?? 'outline';
  return <Badge variant={variant}>{status.charAt(0).toUpperCase() + status.slice(1).toLowerCase()}</Badge>;
}

/** Merges tags into an existing list the way the server stores them; returns null when nothing is added. */
export function mergeTags(current: string[], extra: string[]): { tags: string[]; skipped: string[] } | null {
  const tags = [...current];
  const skipped: string[] = [];
  for (const raw of extra) {
    const tag = normalizeTag(raw);
    if (!tag || tags.includes(tag)) continue;
    if (tagError(tag) || tags.length >= MAX_TAGS) {
      skipped.push(raw);
      continue;
    }
    tags.push(tag);
  }
  return tags.length === current.length ? null : { tags, skipped };
}

/** AI-derived fields stored on the asset: aiTags (with "Add to tags"), OCR text, moderation status. */
export function AssetAiFields({
  asset,
  currentTags,
  onAddTags,
  adding = false,
}: {
  asset: AssetDto;
  /** Tags already on the asset (or in the edit form). */
  currentTags: string[];
  /** Omit to hide the add buttons (read-only). */
  onAddTags?: (tags: string[]) => void;
  adding?: boolean;
}) {
  const missing = asset.aiTags.filter((t) => !currentTags.includes(normalizeTag(t)));
  if (!asset.aiTags.length && !asset.ocrText && !asset.moderationStatus) {
    return <p className="text-sm text-muted-foreground">No AI results are stored on this asset yet.</p>;
  }
  return (
    <div className="space-y-4">
      {asset.aiTags.length ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">AI tags</p>
            {onAddTags && missing.length > 1 ? (
              <Button variant="outline" size="sm" loading={adding} onClick={() => onAddTags(missing)}>
                {!adding ? <Plus /> : null} Add all to tags
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {asset.aiTags.map((tag) => {
              const added = currentTags.includes(normalizeTag(tag));
              return (
                <span key={tag} className="inline-flex items-center gap-1 rounded-md border bg-muted/50 py-0.5 pr-1 pl-2 text-xs">
                  <Sparkles className="size-3 text-primary" aria-hidden />
                  {tag}
                  {onAddTags && !added ? (
                    <button
                      type="button"
                      disabled={adding}
                      onClick={() => onAddTags([tag])}
                      className="rounded-sm p-0.5 text-muted-foreground outline-none hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                      aria-label={`Add “${tag}” to tags`}
                      title="Add to tags"
                    >
                      <Plus className="size-3" />
                    </button>
                  ) : (
                    <span className="px-1 text-[10px] text-muted-foreground">{added ? 'tagged' : ''}</span>
                  )}
                </span>
              );
            })}
          </div>
        </div>
      ) : null}
      {asset.moderationStatus ? (
        <div className="flex items-center gap-2">
          <p className="text-sm font-medium">Moderation</p>
          <ModerationBadge status={asset.moderationStatus} />
        </div>
      ) : null}
      {asset.ocrText ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium">Text found in the image (OCR)</p>
            <CopyButton value={asset.ocrText} variant="ghost" size="icon-xs" />
          </div>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap wrap-break-word rounded-md border bg-muted/40 p-3 font-sans text-sm">{asset.ocrText}</pre>
        </div>
      ) : null}
    </div>
  );
}

export function AiTab({ asset }: { asset: AssetDto }) {
  const { can } = useAssetProject(asset);
  const canEdit = can('assets:write') && !asset.deletedAt;
  const canReadJobs = can('jobs:read');
  const canRunAi = can('ai:use') && asset.category === 'IMAGE' && asset.status === 'READY' && !asset.deletedAt;
  const jobs = useAssetJobs(asset, canReadJobs);
  const setData = useSetAssetData();
  const invalidate = useInvalidateAsset();

  const patch = useMutation({
    mutationFn: (body: { tags?: string[]; altText?: string; title?: string }) => api.patch<AssetDto>(`/assets/${asset.id}`, body),
    onSuccess: (updated, body) => {
      setData(updated);
      invalidate(updated, { parts: ['embed'] });
      toast.success(body.tags ? 'Tags updated' : body.altText !== undefined ? 'Alt text updated' : 'Title updated');
    },
    onError: (err) => toastError(err),
  });

  const addTags = (extra: string[]) => {
    const merged = mergeTags(asset.tags, extra);
    if (!merged) return;
    if (merged.skipped.length) toast.warning(`Skipped ${merged.skipped.length} tag(s) that are invalid or over the ${MAX_TAGS}-tag limit`);
    patch.mutate({ tags: merged.tags });
  };

  const aiJobs = (jobs.data?.items ?? []).filter(isAiJob);
  const running = aiJobs.find((j) => j.status === 'QUEUED' || j.status === 'ACTIVE');
  const completed = aiJobs
    .filter((j) => j.status === 'COMPLETED' && j.result)
    .sort((a, b) => (b.finishedAt ?? b.createdAt).localeCompare(a.finishedAt ?? a.createdAt));
  const latest = completed[0] ?? null;
  const result = latest ? parseAiJobResult(latest.result) : null;
  const removedBackground = completed.map((j) => parseAiJobResult(j.result)?.removeBackground).find((r) => !!r) ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="font-semibold">AI analysis</h3>
          <p className="text-sm text-muted-foreground">Tags, captions, OCR, moderation and quality scores produced by the AI workers.</p>
        </div>
        {canRunAi ? (
          <Button asChild>
            <Link href={`/ai?asset=${asset.id}`}>
              <Sparkles /> Run AI analysis
            </Link>
          </Button>
        ) : null}
      </div>

      {running ? (
        <div className="flex items-center gap-3 rounded-lg border border-info/40 bg-info/10 px-4 py-3 text-sm" role="status">
          <Loader2 className="size-4 shrink-0 animate-spin text-info" aria-hidden />
          <span className="flex-1">
            <span className="font-mono">{running.type}</span> is {running.status === 'QUEUED' ? 'queued' : `running (${Math.round(running.progress)}%)`}
          </span>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Stored on the asset</CardTitle>
          <CardDescription>Fields written by AI jobs; searchable in the media library.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {asset.title || asset.altText || asset.description ? (
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              {asset.title ? <TextField label="Title" value={asset.title} /> : null}
              {asset.altText ? <TextField label="Alt text" value={asset.altText} /> : null}
              {asset.description ? <TextField label="Description" value={asset.description} className="sm:col-span-2" /> : null}
            </dl>
          ) : null}
          <AssetAiFields asset={asset} currentTags={asset.tags} onAddTags={canEdit ? addTags : undefined} adding={patch.isPending && !!patch.variables?.tags} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Latest analysis</CardTitle>
          <CardDescription>
            {latest ? (
              <>
                <span className="font-mono">{latest.type}</span> · finished <span title={formatDateTime(latest.finishedAt)}>{formatRelative(latest.finishedAt ?? latest.createdAt)}</span>
              </>
            ) : (
              'Results of the most recent completed AI job for this asset.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!canReadJobs ? (
            <p className="text-sm text-muted-foreground">Your role cannot read processing jobs, so detailed AI results are hidden.</p>
          ) : jobs.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-5 w-1/2" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : jobs.isError ? (
            <ErrorState compact error={jobs.error} onRetry={() => void jobs.refetch()} />
          ) : result ? (
            <AiResultView
              result={result}
              removedBackground={removedBackground}
              canEdit={canEdit}
              onUseCaption={(caption, field) => patch.mutate(field === 'altText' ? { altText: caption } : { title: caption })}
              saving={patch.isPending}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              No completed AI analysis yet.{' '}
              {asset.category === 'IMAGE' ? 'Run one from the AI tools to get tags, a caption, OCR text and a quality score.' : 'AI analysis is available for images.'}
            </p>
          )}
        </CardContent>
      </Card>

      {asset.category === 'IMAGE' ? <SimilarAssets asset={asset} /> : null}
    </div>
  );
}

function TextField({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className={className}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 wrap-break-word">{value}</dd>
    </div>
  );
}

function ConfidenceList({ labels, max = 12 }: { labels: AiLabel[]; max?: number }) {
  const sorted = [...labels].sort((a, b) => b.confidence - a.confidence).slice(0, max);
  return (
    <ul className="space-y-1.5">
      {sorted.map((l, i) => {
        const pct = confidencePercent(l.confidence);
        return (
          <li key={`${l.label}-${i}`} className="grid grid-cols-[minmax(0,8rem)_1fr_3rem] items-center gap-3 text-sm">
            <span className="truncate" title={l.label}>
              {l.label}
            </span>
            <Progress value={pct} className="h-1.5" aria-label={`${l.label} confidence`} />
            <span className="text-right text-xs text-muted-foreground tabular-nums">{pct.toFixed(0)}%</span>
          </li>
        );
      })}
    </ul>
  );
}

function AiResultView({
  result,
  removedBackground,
  canEdit,
  onUseCaption,
  saving,
}: {
  result: AiJobResult;
  removedBackground: AiJobResult['removeBackground'] | null;
  canEdit: boolean;
  onUseCaption: (caption: string, field: 'altText' | 'title') => void;
  saving: boolean;
}) {
  const sections: ReactNode[] = [];
  if (result.tags?.length) {
    sections.push(
      <Section key="tags" title="Tags">
        <ConfidenceList labels={result.tags} />
      </Section>,
    );
  }
  if (result.caption) {
    sections.push(
      <Section key="caption" title="Caption">
        <p className="text-sm">{result.caption}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <CopyButton value={result.caption} label="Copy" size="sm" />
          {canEdit ? (
            <>
              <Button variant="outline" size="sm" disabled={saving} onClick={() => onUseCaption(result.caption!, 'altText')}>
                Use as alt text
              </Button>
              <Button variant="outline" size="sm" disabled={saving} onClick={() => onUseCaption(result.caption!, 'title')}>
                Use as title
              </Button>
            </>
          ) : null}
        </div>
      </Section>,
    );
  }
  if (result.ocr?.text) {
    sections.push(
      <Section
        key="ocr"
        title={`OCR text${result.ocr.language ? ` (${result.ocr.language})` : ''}`}
        action={<CopyButton value={result.ocr.text} variant="ghost" size="icon-xs" />}
      >
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap wrap-break-word rounded-md border bg-muted/40 p-3 font-sans text-sm">{result.ocr.text}</pre>
      </Section>,
    );
  }
  if (result.moderation) {
    sections.push(
      <Section key="moderation" title="Moderation" action={<ModerationBadge status={result.moderation.status} />}>
        {result.moderation.labels.length ? (
          <ConfidenceList labels={result.moderation.labels} />
        ) : (
          <p className="text-sm text-muted-foreground">No sensitive content labels.</p>
        )}
      </Section>,
    );
  }
  if (result.quality) {
    const q = result.quality;
    const score = confidencePercent(q.score);
    sections.push(
      <Section key="quality" title="Quality">
        <div className="flex items-center gap-3">
          <span className="text-2xl font-semibold tabular-nums">{score.toFixed(0)}</span>
          <span className="text-sm text-muted-foreground">/ 100</span>
          <Progress value={score} className="h-2 flex-1" aria-label="Quality score" />
        </div>
        {[q.sharpness, q.exposure, q.noise].some((v) => v !== undefined) ? (
          <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
            {(
              [
                ['Sharpness', q.sharpness],
                ['Exposure', q.exposure],
                ['Noise', q.noise],
              ] as const
            ).map(([label, value]) =>
              value === undefined ? null : (
                <div key={label}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="tabular-nums">{confidencePercent(value).toFixed(0)}</dd>
                </div>
              ),
            )}
          </dl>
        ) : null}
        {q.issues?.length ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {q.issues.map((issue) => (
              <Badge key={issue} variant="warning">
                {issue}
              </Badge>
            ))}
          </div>
        ) : null}
      </Section>,
    );
  }
  if (result.detections?.length) {
    sections.push(
      <Section key="detections" title={`Detected objects (${result.detections.length})`}>
        <ul className="divide-y rounded-md border text-sm">
          {result.detections.slice(0, 50).map((d, i) => (
            <li key={`${d.label}-${i}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="font-medium">{d.label}</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {confidencePercent(d.confidence).toFixed(0)}% · x {round(d.box.x)}, y {round(d.box.y)} · {round(d.box.width)} × {round(d.box.height)}
              </span>
            </li>
          ))}
        </ul>
      </Section>,
    );
  }
  if (removedBackground) {
    sections.push(
      <Section key="rb" title="Background removal">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>
            Cut-out saved as <span className="font-mono">{removedBackground.publicId || removedBackground.assetId}</span>
          </span>
          <Button asChild variant="outline" size="sm">
            <Link href={`/media/${removedBackground.assetId}`}>
              <ExternalLink /> Open asset
            </Link>
          </Button>
        </div>
      </Section>,
    );
  }
  if (result.errors && Object.keys(result.errors).length) {
    sections.push(
      <Section key="errors" title="Operations that failed">
        <ul className="space-y-1 text-sm">
          {Object.entries(result.errors).map(([op, message]) => (
            <li key={op}>
              <span className="font-mono">{op}</span>: <span className="text-destructive">{message}</span>
            </li>
          ))}
        </ul>
      </Section>,
    );
  }
  if (!sections.length) return <p className="text-sm text-muted-foreground">The latest AI job finished without displayable results.</p>;
  return <div className="space-y-6">{sections}</div>;
}

function round(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-medium">{title}</h4>
        {action}
      </div>
      {children}
    </section>
  );
}

function SimilarAssets({ asset }: { asset: AssetDto }) {
  const similar = useQuery({
    queryKey: qk.assets.sub(asset.id, 'similar'),
    queryFn: ({ signal }) => api.get<SimilarAsset[]>(`/assets/${asset.id}/similar`, { signal }),
    retry: false,
    enabled: asset.status === 'READY' && !asset.deletedAt,
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Images className="size-4" aria-hidden /> Similar assets
        </CardTitle>
        <CardDescription>Visually similar images in this project (AI embeddings).</CardDescription>
        {similar.data?.length ? (
          <CardAction>
            <span className="text-xs text-muted-foreground tabular-nums">{similar.data.length} found</span>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        {asset.status !== 'READY' || asset.deletedAt ? (
          <p className="text-sm text-muted-foreground">Available once the asset is ready.</p>
        ) : similar.isPending ? (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="aspect-square w-full" />
            ))}
          </div>
        ) : similar.isError ? (
          <p className="text-sm text-muted-foreground">Similar assets are unavailable: {errorMessage(similar.error)}</p>
        ) : !similar.data.length ? (
          <p className="text-sm text-muted-foreground">No visually similar assets found. Embeddings are computed by the AI “embed” operation.</p>
        ) : (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {similar.data.map(({ asset: item, score }) => (
              <li key={item.id}>
                <Link
                  href={`/media/${item.id}`}
                  className="group block overflow-hidden rounded-md border outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  title={item.filename}
                >
                  <AssetThumb asset={item} className="aspect-square w-full transition-transform group-hover:scale-[1.02]" />
                  <div className="flex items-center justify-between gap-1 px-2 py-1 text-xs">
                    <span className="truncate">{item.filename}</span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">{(confidencePercent(score)).toFixed(0)}%</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
