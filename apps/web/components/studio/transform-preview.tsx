'use client';

import { useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Columns2, Download, ImageIcon, Play, SplitSquareHorizontal, Zap } from 'lucide-react';
import type { AssetDto } from '@cloudmedia/shared';
import { ErrorState } from '@/components/common/error-state';
import { StatCard } from '@/components/common/stat-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { TransformResult } from '@/lib/api-contract-extensions';
import { toastError } from '@/lib/errors';
import { cn, formatBytes, formatPercent, saveBlob } from '@/lib/utils';
import { CompareSlider } from './compare-slider';

export type PreviewMode = 'compare' | 'side' | 'result';

function withQuery(url: string, key: string, value: string): string {
  try {
    const u = new URL(url);
    u.searchParams.set(key, value);
    return u.toString();
  } catch {
    return `${url}${url.includes('?') ? '&' : '?'}${key}=${value}`;
  }
}

function dims(width: number | null | undefined, height: number | null | undefined): string {
  return width && height ? `${width}×${height}` : '—';
}

export function TransformPreview({
  asset,
  originalSrc,
  hasTransformation,
  result,
  isRendering,
  isOutdated,
  error,
  onRetry,
  live,
  onLiveChange,
  onApply,
  canApply,
}: {
  asset: AssetDto;
  originalSrc: string | null;
  hasTransformation: boolean;
  result: TransformResult | null;
  isRendering: boolean;
  isOutdated: boolean;
  error: unknown;
  onRetry: () => void;
  live: boolean;
  onLiveChange: (live: boolean) => void;
  onApply: () => void;
  canApply: boolean;
}) {
  const [mode, setMode] = useState<PreviewMode>('compare');
  const [downloading, setDownloading] = useState(false);
  const showResult = hasTransformation && result;

  const download = async () => {
    if (!result) return;
    const base = asset.filename.replace(/\.[A-Za-z0-9]{1,8}$/, '') || 'image';
    const filename = `${base}-transformed.${result.format === 'jpeg' ? 'jpg' : result.format}`;
    setDownloading(true);
    try {
      const res = await fetch(result.url, { credentials: 'omit' });
      if (!res.ok) throw new Error(`Download failed with status ${res.status}`);
      saveBlob(await res.blob(), filename);
    } catch {
      // Cross-origin fetch blocked or failed: let the media origin serve it as an attachment.
      const win = window.open(withQuery(result.url, 'dl', '1'), '_blank', 'noopener,noreferrer');
      if (!win) toastError(new Error('Download failed — allow pop-ups or open the delivery URL directly'));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Card className="gap-4">
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <CardTitle className="flex items-center gap-2 text-base">
          Preview
          {isRendering ? (
            <Badge variant="info" className="gap-1">
              <Spinner className="size-3" /> Rendering
            </Badge>
          ) : isOutdated && showResult ? (
            <Badge variant="warning">Out of date</Badge>
          ) : null}
        </CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={mode}
            onValueChange={(v) => v && setMode(v as PreviewMode)}
            aria-label="Preview layout"
          >
            <ToggleGroupItem value="compare" aria-label="Before and after slider" className="px-2.5">
              <SplitSquareHorizontal /> <span className="hidden sm:inline">Compare</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="side" aria-label="Side by side" className="px-2.5">
              <Columns2 /> <span className="hidden sm:inline">Side by side</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="result" aria-label="Result only" className="px-2.5">
              <ImageIcon /> <span className="hidden sm:inline">Result</span>
            </ToggleGroupItem>
          </ToggleGroup>
          <div className="flex items-center gap-2 rounded-md border px-2.5 py-1.5">
            <Switch id="studio-live" checked={live} onCheckedChange={onLiveChange} />
            <Label htmlFor="studio-live" className="text-xs">
              Live preview
            </Label>
          </div>
          {!live ? (
            <Button size="sm" onClick={onApply} disabled={!canApply} loading={isRendering}>
              {isRendering ? null : <Play />} Apply
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={download} disabled={!showResult || isOutdated} loading={downloading}>
            {downloading ? null : <Download />} Download
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {!originalSrc ? (
          <div className="flex h-64 items-center justify-center rounded-lg border bg-muted text-sm text-muted-foreground">
            No preview is available for this asset yet.
          </div>
        ) : showResult ? (
          mode === 'compare' ? (
            <CompareSlider beforeSrc={originalSrc} afterSrc={result.url} />
          ) : mode === 'side' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Figure src={originalSrc} label="Original" caption={`${dims(asset.width, asset.height)} · ${formatBytes(asset.size)}`} />
              <Figure src={result.url} label="Result" caption={`${dims(result.width, result.height)} · ${formatBytes(result.size)}`} />
            </div>
          ) : (
            <Figure src={result.url} label="Result" caption={`${dims(result.width, result.height)} · ${formatBytes(result.size)}`} tall />
          )
        ) : (
          <div className="relative">
            <Figure src={originalSrc} label="Original" tall />
            <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-3">
              <p className="rounded-md bg-background/90 px-3 py-1.5 text-xs text-muted-foreground shadow-sm backdrop-blur">
                {isRendering
                  ? 'Rendering the transformation…'
                  : !hasTransformation
                    ? 'Adjust the controls or load a preset to transform this image.'
                    : error
                      ? 'The result could not be rendered — see the error below.'
                      : live
                        ? 'Waiting for a valid transformation…'
                        : 'Press Apply to render the transformation.'}
              </p>
            </div>
          </div>
        )}
        {error && !isRendering ? <ErrorState error={error} title="The transformation could not be rendered" onRetry={onRetry} compact /> : null}
        {showResult ? <ResultStats asset={asset} result={result} /> : null}
      </CardContent>
    </Card>
  );
}

function Figure({ src, label, caption, tall }: { src: string; label: string; caption?: string; tall?: boolean }) {
  return (
    <figure className="min-w-0 space-y-1.5">
      <div className={cn('relative w-full overflow-hidden rounded-lg border bg-checkerboard', tall ? 'h-[min(65vh,560px)] min-h-64' : 'aspect-4/3')}>
        <img src={src} alt={label} className="absolute inset-0 size-full object-contain" />
        <span className="pointer-events-none absolute top-2 left-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] font-medium text-white">{label}</span>
      </div>
      {caption ? <figcaption className="text-xs text-muted-foreground tabular-nums">{caption}</figcaption> : null}
    </figure>
  );
}

export function ResultStats({ asset, result }: { asset: AssetDto; result: TransformResult }) {
  const savings = asset.size > 0 ? (1 - result.size / asset.size) * 100 : null;
  const smaller = savings !== null && savings >= 0;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard label="Original" value={formatBytes(asset.size)} hint={`${dims(asset.width, asset.height)} · ${asset.format.toUpperCase()}`} />
      <StatCard label="Output" value={formatBytes(result.size)} hint={`${dims(result.width, result.height)} · ${result.format.toUpperCase()}`} />
      <StatCard
        label="Compression"
        value={
          savings === null ? (
            '—'
          ) : (
            <span className={cn('inline-flex items-center gap-1', smaller ? 'text-success' : 'text-warning')}>
              {smaller ? <ArrowDownRight className="size-5" aria-hidden /> : <ArrowUpRight className="size-5" aria-hidden />}
              {formatPercent(Math.abs(savings))}
            </span>
          )
        }
        hint={savings === null ? undefined : smaller ? 'smaller than the original' : 'larger than the original'}
      />
      <StatCard
        label="Delivery"
        value={result.cached ? 'Cache hit' : 'Rendered'}
        hint={result.cached ? 'Served from the derivative cache' : 'Generated and cached now'}
      >
        {result.cached ? (
          <Badge variant="success" className="mt-2 gap-1">
            <Zap className="size-3" aria-hidden /> Served from cache
          </Badge>
        ) : null}
      </StatCard>
    </div>
  );
}
