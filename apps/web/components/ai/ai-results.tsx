'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ExternalLink, Type as TypeIcon } from 'lucide-react';
import { toast } from 'sonner';
import type { AssetDto } from '@cloudmedia/shared';
import { AssetThumb } from '@/components/common/asset-thumb';
import { CopyButton } from '@/components/common/copy-button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { api } from '@/lib/api/client';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { cn, formatPercent } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace';
import {
  AI_OPERATION_INFO,
  isAiOperation,
  moderationVariant,
  toPercent,
  type DetectionBox,
  type ParsedAiResult,
  type ScoredLabel,
} from './ai-operations';
import { SimilarAssets } from './similar-assets';

type AssetPatch = { tags?: string[]; altText?: string | null; title?: string | null };

function useAssetPatch(assetId: string, projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AssetPatch) => api.patch<AssetDto>(`/assets/${assetId}`, body, { projectId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.assets.detail(assetId) });
      void queryClient.invalidateQueries({ queryKey: qk.assets.all(projectId) });
    },
    onError: (err) => toastError(err),
  });
}

export function AiResults({ result, asset, assetId, projectId }: { result: ParsedAiResult; asset: AssetDto | null; assetId: string | null; projectId: string }) {
  return (
    <div className="space-y-5">
      {result.errors.length ? (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>Some operations failed</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {result.errors.map((e) => (
                <li key={e.operation}>
                  <span className="font-medium">{isAiOperation(e.operation) ? AI_OPERATION_INFO[e.operation].label : e.operation}:</span> {e.message}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
      {result.tags ? <TagsResult tags={result.tags} asset={asset} assetId={assetId} projectId={projectId} /> : null}
      {result.caption ? <CaptionResult caption={result.caption} asset={asset} assetId={assetId} projectId={projectId} /> : null}
      {result.ocr ? (
        <ResultSection title={AI_OPERATION_INFO.ocr.label} actions={result.ocr.text ? <CopyButton value={result.ocr.text} label="Copy text" /> : null}>
          {result.ocr.language ? (
            <Badge variant="outline" className="mb-2">
              Language: {result.ocr.language}
            </Badge>
          ) : null}
          {result.ocr.text ? (
            <pre className="max-h-60 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap">{result.ocr.text}</pre>
          ) : (
            <p className="text-sm text-muted-foreground">No text was found in this image.</p>
          )}
        </ResultSection>
      ) : null}
      {result.moderation ? (
        <ResultSection
          title={AI_OPERATION_INFO.moderate.label}
          actions={<Badge variant={moderationVariant(result.moderation.status)} className="capitalize">{result.moderation.status}</Badge>}
        >
          {result.moderation.labels.length ? (
            <LabelBars labels={result.moderation.labels} />
          ) : (
            <p className="text-sm text-muted-foreground">No moderation labels were raised.</p>
          )}
        </ResultSection>
      ) : null}
      {result.quality ? <QualityResult quality={result.quality} /> : null}
      {result.detections ? <DetectionsResult detections={result.detections} asset={asset} /> : null}
      {result.removeBackground ? <RemovedBackground data={result.removeBackground} projectId={projectId} /> : null}
      {result.embed ? (
        <ResultSection title={AI_OPERATION_INFO.embed.label}>
          <p className="mb-3 text-sm text-muted-foreground">
            Indexed for visual similarity search
            {result.embed.dimensions ? ` (${result.embed.dimensions}-dimensional embedding)` : ''}.
          </p>
          {assetId ? <SimilarAssets assetId={assetId} projectId={projectId} /> : null}
        </ResultSection>
      ) : null}
    </div>
  );
}

function ResultSection({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">{title}</h4>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

function ConfidenceBar({ value }: { value: number | null }) {
  if (value === null) return <span className="text-xs text-muted-foreground">—</span>;
  const pct = value * 100;
  return (
    <div className="flex items-center gap-2">
      <Progress value={pct} className="h-1.5 w-24" indicatorClassName={pct >= 70 ? 'bg-success' : pct >= 40 ? 'bg-primary' : 'bg-muted-foreground'} />
      <span className="w-10 text-right text-xs text-muted-foreground tabular-nums">{formatPercent(pct, 0)}</span>
    </div>
  );
}

function LabelBars({ labels }: { labels: ScoredLabel[] }) {
  return (
    <ul className="space-y-1.5">
      {labels.map((l, i) => (
        <li key={`${l.label}-${i}`} className="flex items-center justify-between gap-3 text-sm">
          <span className="min-w-0 truncate">{l.label}</span>
          <ConfidenceBar value={l.confidence} />
        </li>
      ))}
    </ul>
  );
}

function TagsResult({ tags, asset, assetId, projectId }: { tags: ScoredLabel[]; asset: AssetDto | null; assetId: string | null; projectId: string }) {
  const { can } = useWorkspace();
  const canWrite = can('assets:write');
  const existing = new Set((asset?.tags ?? []).map((t) => t.toLowerCase()));
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set(tags.filter((t) => t.confidence !== null && t.confidence < 0.5).map((t) => t.label)));
  const patch = useAssetPatch(assetId ?? '', projectId);
  const toAdd = tags.map((t) => t.label).filter((label) => !excluded.has(label) && !existing.has(label.toLowerCase()));

  const apply = () => {
    if (!asset || !toAdd.length) return;
    const merged = [...new Set([...asset.tags, ...toAdd])];
    patch.mutate(
      { tags: merged },
      { onSuccess: () => toast.success(`Added ${toAdd.length} ${toAdd.length === 1 ? 'tag' : 'tags'} to ${asset.filename}`) },
    );
  };

  return (
    <ResultSection
      title={`${AI_OPERATION_INFO.tag.label} (${tags.length})`}
      actions={
        canWrite && asset ? (
          <Button size="sm" onClick={apply} disabled={!toAdd.length} loading={patch.isPending}>
            Apply {toAdd.length ? toAdd.length : ''} to asset tags
          </Button>
        ) : null
      }
    >
      {tags.length === 0 ? (
        <p className="text-sm text-muted-foreground">No tags were suggested.</p>
      ) : (
        <ul className="space-y-1.5">
          {tags.map((t, i) => {
            const onAsset = existing.has(t.label.toLowerCase());
            const id = `tag-${assetId}-${i}`;
            return (
              <li key={id} className="flex items-center justify-between gap-3 text-sm">
                <div className="flex min-w-0 items-center gap-2">
                  {canWrite && asset ? (
                    <Checkbox
                      id={id}
                      checked={onAsset || !excluded.has(t.label)}
                      disabled={onAsset}
                      onCheckedChange={(v) =>
                        setExcluded((prev) => {
                          const next = new Set(prev);
                          if (v === true) next.delete(t.label);
                          else next.add(t.label);
                          return next;
                        })
                      }
                    />
                  ) : null}
                  <label htmlFor={id} className="min-w-0 truncate">
                    {t.label}
                  </label>
                  {onAsset ? (
                    <Badge variant="muted" className="shrink-0">
                      on asset
                    </Badge>
                  ) : null}
                </div>
                <ConfidenceBar value={t.confidence} />
              </li>
            );
          })}
        </ul>
      )}
    </ResultSection>
  );
}

function CaptionResult({ caption, asset, assetId, projectId }: { caption: string; asset: AssetDto | null; assetId: string | null; projectId: string }) {
  const { can } = useWorkspace();
  const canWrite = can('assets:write') && !!asset;
  const patch = useAssetPatch(assetId ?? '', projectId);
  const [pending, setPending] = useState<'altText' | 'title' | null>(null);

  const use = (field: 'altText' | 'title') => {
    setPending(field);
    patch.mutate(
      { [field]: caption },
      {
        onSuccess: () => toast.success(field === 'altText' ? 'Alt text updated' : 'Title updated'),
        onSettled: () => setPending(null),
      },
    );
  };

  return (
    <ResultSection title={AI_OPERATION_INFO.caption.label} actions={<CopyButton value={caption} label="Copy" />}>
      <blockquote className="rounded-md border-l-4 border-primary/60 bg-muted/40 px-3 py-2 text-sm">{caption}</blockquote>
      {canWrite ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => use('altText')} loading={pending === 'altText'} disabled={pending !== null || asset?.altText === caption}>
            {pending === 'altText' ? null : <TypeIcon />} {asset?.altText === caption ? 'Used as alt text' : 'Use as alt text'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => use('title')} loading={pending === 'title'} disabled={pending !== null || asset?.title === caption}>
            {asset?.title === caption ? 'Used as title' : 'Use as title'}
          </Button>
        </div>
      ) : null}
      {asset?.altText && asset.altText !== caption ? (
        <p className="text-xs text-muted-foreground">
          Current alt text: <span className="text-foreground">{asset.altText}</span>
        </p>
      ) : null}
    </ResultSection>
  );
}

function QualityResult({ quality }: { quality: NonNullable<ParsedAiResult['quality']> }) {
  const metrics: Array<[string, number | null]> = [
    ['Sharpness', quality.sharpness],
    ['Exposure', quality.exposure],
    ['Noise', quality.noise],
  ];
  const score = quality.score === null ? null : toPercent(quality.score);
  return (
    <ResultSection
      title={AI_OPERATION_INFO.quality.label}
      actions={
        score !== null ? (
          <Badge variant={score >= 70 ? 'success' : score >= 40 ? 'warning' : 'destructive'} className="tabular-nums">
            {Math.round(score)}/100
          </Badge>
        ) : null
      }
    >
      {score !== null ? <Progress value={score} className="h-2" indicatorClassName={score >= 70 ? 'bg-success' : score >= 40 ? 'bg-warning' : 'bg-destructive'} /> : null}
      <dl className="grid grid-cols-3 gap-3 pt-1">
        {metrics
          .filter(([, v]) => v !== null)
          .map(([label, v]) => (
            <div key={label} className="rounded-md border p-2">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-sm font-medium tabular-nums">{Math.round(toPercent(v!))}</dd>
            </div>
          ))}
      </dl>
      {quality.issues.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {quality.issues.map((issue) => (
            <li key={issue}>
              <Badge variant="warning">{issue}</Badge>
            </li>
          ))}
        </ul>
      ) : null}
    </ResultSection>
  );
}

/** Box as percentages of the image: normalised (0..1) boxes directly, pixel boxes via the asset size. */
function boxToPercent(b: DetectionBox, asset: AssetDto | null): DetectionBox | null {
  const normalised = b.x <= 1 && b.y <= 1 && b.width <= 1 && b.height <= 1;
  if (normalised) return { x: b.x * 100, y: b.y * 100, width: b.width * 100, height: b.height * 100 };
  if (!asset?.width || !asset.height) return null;
  return { x: (b.x / asset.width) * 100, y: (b.y / asset.height) * 100, width: (b.width / asset.width) * 100, height: (b.height / asset.height) * 100 };
}

function DetectionsResult({ detections, asset }: { detections: NonNullable<ParsedAiResult['detections']>; asset: AssetDto | null }) {
  const [hover, setHover] = useState<number | null>(null);
  const boxes = detections.map((d) => (d.box ? boxToPercent(d.box, asset) : null));
  const src = asset?.thumbnailUrl ?? asset?.url ?? null;
  const showOverlay = !!src && boxes.some(Boolean) && !!asset?.width && !!asset.height;
  return (
    <ResultSection title={`${AI_OPERATION_INFO.detect.label} (${detections.length})`}>
      {detections.length === 0 ? (
        <p className="text-sm text-muted-foreground">No objects were detected.</p>
      ) : (
        <div className={cn('grid gap-4', showOverlay && 'md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]')}>
          {showOverlay ? (
            <div className="relative self-start overflow-hidden rounded-md border bg-checkerboard" style={{ aspectRatio: `${asset!.width} / ${asset!.height}` }}>
              <img src={src!} alt={asset!.altText ?? asset!.filename} className="absolute inset-0 size-full object-fill" />
              {boxes.map((b, i) =>
                b ? (
                  <div
                    key={i}
                    className={cn(
                      'absolute rounded-sm border-2 transition-colors',
                      hover === i ? 'border-primary bg-primary/20' : 'border-warning/90',
                    )}
                    style={{ left: `${b.x}%`, top: `${b.y}%`, width: `${b.width}%`, height: `${b.height}%` }}
                    aria-hidden
                  />
                ) : null,
              )}
            </div>
          ) : null}
          <ul className="space-y-1.5">
            {detections.map((d, i) => (
              <li
                key={`${d.label}-${i}`}
                className={cn('flex items-center justify-between gap-3 rounded-md px-1.5 py-1 text-sm', hover === i && 'bg-accent')}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
              >
                <span className="min-w-0 truncate">{d.label}</span>
                <ConfidenceBar value={d.confidence} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </ResultSection>
  );
}

function RemovedBackground({ data, projectId }: { data: NonNullable<ParsedAiResult['removeBackground']>; projectId: string }) {
  const assetQuery = useQuery({
    queryKey: qk.assets.detail(data.assetId ?? ''),
    queryFn: ({ signal }) => api.get<AssetDto>(`/assets/${data.assetId}`, { projectId, signal }),
    enabled: !!data.assetId && !data.url,
  });
  const preview = data.url ?? assetQuery.data?.url ?? assetQuery.data?.thumbnailUrl ?? null;
  return (
    <ResultSection
      title={AI_OPERATION_INFO.remove_background.label}
      actions={
        data.assetId ? (
          <Button size="sm" variant="outline" asChild>
            <Link href={`/media/${data.assetId}`}>
              <ExternalLink /> Open new asset
            </Link>
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        {preview ? (
          <div className="h-48 w-full overflow-hidden rounded-md border bg-checkerboard sm:w-64">
            <img src={preview} alt="Image with the background removed" className="size-full object-contain" />
          </div>
        ) : assetQuery.data ? (
          <AssetThumb asset={assetQuery.data} className="h-48 w-full rounded-md border sm:w-64" fit="contain" />
        ) : null}
        <div className="min-w-0 space-y-1 text-sm">
          <p>The cut-out was saved as a new transparent PNG asset.</p>
          {data.publicId ? <p className="truncate font-mono text-xs text-muted-foreground">{data.publicId}</p> : null}
        </div>
      </div>
    </ResultSection>
  );
}
