'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ExternalLink, FileAudio, FileDown, FileImage, Film, Images, Layers, Minimize2, Music, WandSparkles, type LucideIcon } from 'lucide-react';
import { AUDIO_OUTPUT_FORMATS, VIDEO_OUTPUT_FORMATS, VIDEO_RENDITIONS, type AssetDto, type JobDto } from '@cloudmedia/shared';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/lib/api/client';
import type { DocumentOperationBody, VideoOperationBody } from '@/lib/api-contract-extensions';
import { toastError } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { formatBytes, formatDateTime, formatDuration, formatNumber, formatRelative, pluralize } from '@/lib/utils';
import { formatBitrate, isDeliverable, OFFICE_FORMATS } from './asset-utils';
import { useAssetProject, useDerivatives } from './use-asset';

type AudioOutputFormat = (typeof AUDIO_OUTPUT_FORMATS)[number];

// CONTRACT-EXTENSION: POST /assets/:id/audio — body { format, bitrate? } (docs/API.md) → JobDto.
// `bitrate` is in bits per second (passed to ffmpeg -b:a as-is).
interface AudioOperationBody {
  format: AudioOutputFormat;
  bitrate?: number;
}

type OperationKey =
  | 'video:hls'
  | 'video:transcode'
  | 'video:thumbnails'
  | 'video:extract_audio'
  | 'audio:convert'
  | 'document:compress'
  | 'document:pages'
  | 'document:convert';

const OPERATIONS: Record<OperationKey, { button: string; title: string; description: string; icon: LucideIcon }> = {
  'video:hls': {
    button: 'Generate HLS',
    title: 'Generate HLS stream',
    description: 'Builds an adaptive-bitrate ladder for smooth streaming on any connection.',
    icon: Layers,
  },
  'video:transcode': {
    button: 'Transcode',
    title: 'Transcode video',
    description: 'Creates a new rendition with another container, codec or resolution.',
    icon: Film,
  },
  'video:extract_audio': {
    button: 'Extract audio',
    title: 'Extract audio track',
    description: 'Saves the soundtrack as an audio derivative.',
    icon: FileAudio,
  },
  'video:thumbnails': {
    button: 'Thumbnails',
    title: 'Generate thumbnails',
    description: 'Captures evenly spaced frames as still images.',
    icon: Images,
  },
  'audio:convert': {
    button: 'Convert',
    title: 'Convert audio',
    description: 'Re-encodes the audio into another format and bitrate.',
    icon: Music,
  },
  'document:compress': {
    button: 'Compress PDF',
    title: 'Compress PDF',
    description: 'Reduces the file size by downsampling images and optimizing fonts.',
    icon: Minimize2,
  },
  'document:pages': {
    button: 'Render pages',
    title: 'Render pages',
    description: 'Renders PDF pages to images used for previews.',
    icon: FileImage,
  },
  'document:convert': {
    button: 'Convert',
    title: 'Convert document',
    description: 'Converts the document into another format.',
    icon: FileDown,
  },
};

function operationsFor(asset: AssetDto): OperationKey[] {
  switch (asset.category) {
    case 'VIDEO':
      return ['video:hls', 'video:transcode', ...(asset.hasAudio === false ? [] : (['video:extract_audio'] as const)), 'video:thumbnails'];
    case 'AUDIO':
      return ['audio:convert'];
    case 'DOCUMENT':
      if (asset.format === 'pdf') return ['document:compress', 'document:pages', 'document:convert'];
      if (OFFICE_FORMATS.has(asset.format)) return ['document:convert'];
      return [];
    default:
      return [];
  }
}

export function DerivativesTab({ asset, onShowJobs }: { asset: AssetDto; onShowJobs: () => void }) {
  const { can } = useAssetProject(asset);
  const canTransform = can('transform');
  const derivatives = useDerivatives(asset.id);
  const [operation, setOperation] = useState<OperationKey | null>(null);
  const operations = canTransform && isDeliverable(asset) ? operationsFor(asset) : [];

  return (
    <div className="space-y-6">
      {operations.length ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Processing</CardTitle>
            <CardDescription>Runs a background job that produces new derivatives. Follow its progress in the Jobs tab.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {operations.map((key) => {
              const Icon = OPERATIONS[key].icon;
              return (
                <Button key={key} variant="outline" size="sm" onClick={() => setOperation(key)}>
                  <Icon /> {OPERATIONS[key].button}
                </Button>
              );
            })}
          </CardContent>
        </Card>
      ) : asset.category === 'IMAGE' && canTransform && isDeliverable(asset) ? (
        <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            Image derivatives are rendered on demand the first time a transformation URL is requested, then cached.
          </p>
          <Button asChild variant="outline" size="sm" className="shrink-0">
            <Link href={`/studio?asset=${asset.id}`}>
              <WandSparkles /> Open in Studio
            </Link>
          </Button>
        </div>
      ) : null}

      {derivatives.isPending ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-11 w-full" />
          ))}
        </div>
      ) : derivatives.isError ? (
        <ErrorState error={derivatives.error} onRetry={() => void derivatives.refetch()} />
      ) : !derivatives.data.length ? (
        <EmptyState
          icon={Layers}
          title="No derivatives yet"
          description={
            asset.category === 'IMAGE'
              ? 'Derivatives appear after a transformation URL (e.g. w_800,f_webp) is requested for this image.'
              : 'Thumbnails, posters, HLS ladders, renditions and pages generated for this asset will be listed here.'
          }
        />
      ) : (
        <div className="space-y-2">
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Kind</TableHead>
                  <TableHead>Transformation</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Size</TableHead>
                  <TableHead>Dimensions</TableHead>
                  <TableHead className="text-right">Hits</TableHead>
                  <TableHead>Last accessed</TableHead>
                  <TableHead>
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {derivatives.data.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="whitespace-nowrap">
                      <Badge variant="outline" className="font-mono">
                        {d.kind}
                      </Badge>
                      {d.version !== asset.version ? (
                        <span className="ml-2 text-xs text-muted-foreground" title="Generated for an older version">
                          v{d.version}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="max-w-[16rem]">
                      <code className="block truncate font-mono text-xs" title={d.transformation}>
                        {d.transformation || '—'}
                      </code>
                    </TableCell>
                    <TableCell className="font-mono text-xs whitespace-nowrap">{d.mime}</TableCell>
                    <TableCell className="text-right whitespace-nowrap tabular-nums">{formatBytes(d.size)}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {[d.width && d.height ? `${d.width} × ${d.height}` : null, d.duration ? formatDuration(d.duration) : null].filter(Boolean).join(' · ') || '—'}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumber(d.hits)}</TableCell>
                    <TableCell className="whitespace-nowrap text-sm" title={formatDateTime(d.lastAccessedAt)}>
                      {formatRelative(d.lastAccessedAt)}
                    </TableCell>
                    <TableCell className="text-right">
                      {d.url ? (
                        <Button asChild variant="ghost" size="icon-sm">
                          <a href={d.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${d.kind.toLowerCase()} derivative`}>
                            <ExternalLink />
                          </a>
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {pluralize(derivatives.data.length, 'derivative')} · {formatBytes(derivatives.data.reduce((sum, d) => sum + d.size, 0))} ·{' '}
            {formatNumber(derivatives.data.reduce((sum, d) => sum + d.hits, 0))} hits
          </p>
        </div>
      )}

      <Dialog open={operation !== null} onOpenChange={(open) => !open && setOperation(null)}>
        <DialogContent className="sm:max-w-md">
          {operation ? (
            <OperationForm
              key={operation}
              asset={asset}
              operation={operation}
              onCancel={() => setOperation(null)}
              onQueued={() => {
                setOperation(null);
              }}
              onShowJobs={onShowJobs}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// -------------------------------------------------------------------------------------------------
// Operation form (one per operation, remounted when it changes)
// -------------------------------------------------------------------------------------------------

const CODECS_BY_FORMAT: Record<(typeof VIDEO_OUTPUT_FORMATS)[number], NonNullable<VideoOperationBody['videoCodec']>[]> = {
  mp4: ['h264', 'h265', 'av1'],
  webm: ['vp9', 'av1'],
  mov: ['h264', 'h265'],
};
const CODEC_LABELS: Record<NonNullable<VideoOperationBody['videoCodec']>, string> = {
  h264: 'H.264 (most compatible)',
  h265: 'H.265 / HEVC',
  vp9: 'VP9',
  av1: 'AV1 (smallest, slow)',
};
const AUDIO_BITRATES = [96_000, 128_000, 192_000, 256_000, 320_000] as const;
const LOSSLESS_AUDIO: ReadonlySet<string> = new Set(['wav', 'flac']);
const PDF_QUALITY: Array<{ value: NonNullable<DocumentOperationBody['quality']>; label: string; hint: string }> = [
  { value: 'screen', label: 'Screen', hint: 'Smallest file, 72 dpi images' },
  { value: 'ebook', label: 'E-book', hint: 'Balanced, 150 dpi images' },
  { value: 'printer', label: 'Printer', hint: 'High quality, 300 dpi images' },
];

/** "1-3, 5" → [1,2,3,5]; returns an error string for invalid input. */
function parsePages(input: string, maxPage: number | null): number[] | string {
  const pages = new Set<number>();
  for (const part of input.split(',').map((p) => p.trim()).filter(Boolean)) {
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    const single = /^\d+$/.test(part) ? Number(part) : null;
    const [from, to] = range ? [Number(range[1]), Number(range[2])] : single !== null ? [single, single] : [NaN, NaN];
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) return `“${part}” is not a valid page or range`;
    if (maxPage && to > maxPage) return `The document has ${maxPage} pages`;
    for (let p = from; p <= to; p++) {
      pages.add(p);
      if (pages.size > 500) return 'Select at most 500 pages';
    }
  }
  return [...pages].sort((a, b) => a - b);
}

function OperationForm({
  asset,
  operation,
  onCancel,
  onQueued,
  onShowJobs,
}: {
  asset: AssetDto;
  operation: OperationKey;
  onCancel: () => void;
  onQueued: () => void;
  onShowJobs: () => void;
}) {
  const queryClient = useQueryClient();
  const meta = OPERATIONS[operation];
  const shortSide = asset.width && asset.height ? Math.min(asset.width, asset.height) : null;
  const renditions = VIDEO_RENDITIONS.filter((r, i) => i === 0 || !shortSide || r.height <= shortSide);
  const preferred = renditions.filter((r) => ['360p', '720p', '1080p'].includes(r.name)).map((r) => r.name as string);

  const [selected, setSelected] = useState<string[]>(preferred.length ? preferred : renditions.map((r) => r.name));
  const [videoFormat, setVideoFormat] = useState<(typeof VIDEO_OUTPUT_FORMATS)[number]>('mp4');
  const [codec, setCodec] = useState<NonNullable<VideoOperationBody['videoCodec']>>('h264');
  const [height, setHeight] = useState('source');
  const [count, setCount] = useState('6');
  const [audioFormat, setAudioFormat] = useState<AudioOutputFormat>(
    AUDIO_OUTPUT_FORMATS.find((f) => f !== asset.format) ?? AUDIO_OUTPUT_FORMATS[0],
  );
  const [bitrate, setBitrate] = useState('auto');
  const [quality, setQuality] = useState<NonNullable<DocumentOperationBody['quality']>>('ebook');
  const [pages, setPages] = useState('');
  const [docFormat, setDocFormat] = useState<'png' | 'jpg'>('png');
  const [error, setError] = useState<string | null>(null);

  const submit = useMutation({
    mutationFn: (request: { path: 'video' | 'audio' | 'document'; body: VideoOperationBody | AudioOperationBody | DocumentOperationBody }) =>
      api.post<JobDto>(`/assets/${asset.id}/${request.path}`, request.body),
    onSuccess: (job) => {
      toast.success(`${meta.title} queued`, {
        description: `Job ${job.type} · ${job.id.slice(0, 8)}`,
        action: { label: 'View jobs', onClick: onShowJobs },
      });
      void queryClient.invalidateQueries({ queryKey: qk.jobs.all(asset.projectId) });
      onQueued();
    },
    onError: (err) => toastError(err),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    switch (operation) {
      case 'video:hls':
        if (!selected.length) return setError('Choose at least one rendition');
        return submit.mutate({ path: 'video', body: { operation: 'hls', renditions: selected } });
      case 'video:transcode':
        return submit.mutate({
          path: 'video',
          body: { operation: 'transcode', format: videoFormat, videoCodec: codec, ...(height !== 'source' ? { height: Number(height) } : {}) },
        });
      case 'video:thumbnails': {
        const n = Number(count);
        if (!Number.isInteger(n) || n < 1 || n > 50) return setError('Enter a number from 1 to 50');
        return submit.mutate({ path: 'video', body: { operation: 'thumbnails', count: n } });
      }
      case 'video:extract_audio':
        return submit.mutate({ path: 'video', body: { operation: 'extract_audio', audioFormat } });
      case 'audio:convert':
        return submit.mutate({
          path: 'audio',
          body: { format: audioFormat, ...(bitrate !== 'auto' && !LOSSLESS_AUDIO.has(audioFormat) ? { bitrate: Number(bitrate) } : {}) },
        });
      case 'document:compress':
        return submit.mutate({ path: 'document', body: { operation: 'compress', quality } });
      case 'document:pages': {
        const parsed = pages.trim() ? parsePages(pages, asset.pages) : [];
        if (typeof parsed === 'string') return setError(parsed);
        return submit.mutate({ path: 'document', body: { operation: 'pages', ...(parsed.length ? { pages: parsed } : {}) } });
      }
      case 'document:convert':
        return submit.mutate({ path: 'document', body: { operation: 'convert', format: asset.format === 'pdf' ? docFormat : 'pdf' } });
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{meta.title}</DialogTitle>
        <DialogDescription>{meta.description}</DialogDescription>
      </DialogHeader>
      <form id="asset-operation-form" className="space-y-4" onSubmit={onSubmit} noValidate>
        {operation === 'video:hls' ? (
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">Renditions</legend>
            {renditions.map((r) => {
              const id = `rendition-${r.name}`;
              return (
                <div key={r.name} className="flex items-center gap-3 rounded-md border px-3 py-2">
                  <Checkbox
                    id={id}
                    checked={selected.includes(r.name)}
                    onCheckedChange={(checked) =>
                      setSelected((prev) => (checked === true ? [...prev, r.name] : prev.filter((n) => n !== r.name)))
                    }
                  />
                  <Label htmlFor={id} className="flex flex-1 items-center justify-between font-normal">
                    <span className="font-medium">{r.name}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {formatBitrate(r.videoBitrate)} video · {formatBitrate(r.audioBitrate)} audio
                    </span>
                  </Label>
                </div>
              );
            })}
            {shortSide ? <p className="text-xs text-muted-foreground">Renditions above the source resolution ({shortSide}p) are not offered.</p> : null}
          </fieldset>
        ) : null}

        {operation === 'video:transcode' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Container" id="op-format">
              <Select
                value={videoFormat}
                onValueChange={(v) => {
                  const next = v as (typeof VIDEO_OUTPUT_FORMATS)[number];
                  setVideoFormat(next);
                  if (!CODECS_BY_FORMAT[next].includes(codec)) setCodec(CODECS_BY_FORMAT[next][0]!);
                }}
              >
                <SelectTrigger id="op-format" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {VIDEO_OUTPUT_FORMATS.map((f) => (
                    <SelectItem key={f} value={f}>
                      {f.toUpperCase()}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Video codec" id="op-codec">
              <Select value={codec} onValueChange={(v) => setCodec(v as NonNullable<VideoOperationBody['videoCodec']>)}>
                <SelectTrigger id="op-codec" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CODECS_BY_FORMAT[videoFormat].map((c) => (
                    <SelectItem key={c} value={c}>
                      {CODEC_LABELS[c]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Resolution" id="op-height" className="sm:col-span-2">
              <Select value={height} onValueChange={setHeight}>
                <SelectTrigger id="op-height" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="source">Same as source{asset.width && asset.height ? ` (${asset.width} × ${asset.height})` : ''}</SelectItem>
                  {renditions.map((r) => (
                    <SelectItem key={r.name} value={String(r.height)}>
                      {r.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        ) : null}

        {operation === 'video:thumbnails' ? (
          <Field label="Number of frames" id="op-count" hint={asset.duration ? `Spread across ${formatDuration(asset.duration)}.` : undefined}>
            <Input id="op-count" type="number" min={1} max={50} value={count} onChange={(e) => setCount(e.target.value)} className="w-32" />
          </Field>
        ) : null}

        {operation === 'video:extract_audio' || operation === 'audio:convert' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Audio format" id="op-audio-format">
              <Select value={audioFormat} onValueChange={(v) => setAudioFormat(v as AudioOutputFormat)}>
                <SelectTrigger id="op-audio-format" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {AUDIO_OUTPUT_FORMATS.map((f) => (
                    <SelectItem key={f} value={f}>
                      {f.toUpperCase()}
                      {LOSSLESS_AUDIO.has(f) ? ' (lossless)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {operation === 'audio:convert' ? (
              <Field label="Bitrate" id="op-bitrate">
                <Select value={bitrate} onValueChange={setBitrate} disabled={LOSSLESS_AUDIO.has(audioFormat)}>
                  <SelectTrigger id="op-bitrate" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Encoder default</SelectItem>
                    {AUDIO_BITRATES.map((b) => (
                      <SelectItem key={b} value={String(b)}>
                        {formatBitrate(b)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            ) : null}
          </div>
        ) : null}

        {operation === 'document:compress' ? (
          <Field label="Quality" id="op-quality" hint={PDF_QUALITY.find((q) => q.value === quality)?.hint}>
            <Select value={quality} onValueChange={(v) => setQuality(v as NonNullable<DocumentOperationBody['quality']>)}>
              <SelectTrigger id="op-quality" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PDF_QUALITY.map((q) => (
                  <SelectItem key={q.value} value={q.value}>
                    {q.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        ) : null}

        {operation === 'document:pages' ? (
          <Field
            label="Pages"
            id="op-pages"
            hint={`Comma-separated pages or ranges, e.g. 1-3, 5. Leave empty for every page${asset.pages ? ` (${asset.pages})` : ''}.`}
          >
            <Input id="op-pages" value={pages} onChange={(e) => setPages(e.target.value)} placeholder="All pages" autoComplete="off" />
          </Field>
        ) : null}

        {operation === 'document:convert' ? (
          asset.format === 'pdf' ? (
            <Field label="Output format" id="op-doc-format" hint="Each page becomes an image.">
              <Select value={docFormat} onValueChange={(v) => setDocFormat(v as 'png' | 'jpg')}>
                <SelectTrigger id="op-doc-format" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="png">PNG</SelectItem>
                  <SelectItem value="jpg">JPG</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          ) : (
            <p className="text-sm text-muted-foreground">
              Converts this {asset.format.toUpperCase()} file to PDF. Page previews become available once the conversion finishes.
            </p>
          )
        ) : null}

        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel} disabled={submit.isPending}>
          Cancel
        </Button>
        <Button type="submit" form="asset-operation-form" loading={submit.isPending}>
          Start job
        </Button>
      </DialogFooter>
    </>
  );
}

function Field({ label, id, hint, className, children }: { label: string; id: string; hint?: string; className?: string; children: ReactNode }) {
  return (
    <div className={className}>
      <Label htmlFor={id} className="mb-2">
        {label}
      </Label>
      {children}
      {hint ? <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
