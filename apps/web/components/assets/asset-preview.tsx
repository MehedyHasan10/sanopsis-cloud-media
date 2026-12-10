'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type HlsType from 'hls.js';
import {
  Archive,
  Download,
  Expand,
  ExternalLink,
  FileText,
  ImageOff,
  Loader2,
  Music,
  RefreshCw,
  ShieldAlert,
  Shrink,
  Trash2,
  TriangleAlert,
  VideoOff,
  type LucideIcon,
} from 'lucide-react';
import type { AssetDto } from '@cloudmedia/shared';
import { JsonView } from '@/components/common/code-block';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { api, ApiRequestError } from '@/lib/api/client';
import type { SignedUrlResult } from '@/lib/api-contract-extensions';
import { errorMessage } from '@/lib/errors';
import { qk } from '@/lib/query-keys';
import { cn, formatBytes, formatDuration, formatNumber } from '@/lib/utils';
import {
  assetDeliveryUrl,
  BROWSER_VIDEO_FORMATS,
  formatBitrate,
  NATIVE_IMAGE_FORMATS,
  parseCsv,
  TEXT_FORMATS,
} from './asset-utils';
import { useAssetDownload, useAssetMediaUrl, useAssetProject, useDerivatives } from './use-asset';

const STAGE = 'h-[min(60vh,640px)] min-h-64';

/** Reusable media preview for every asset category (image, video/HLS, audio, documents, archives). */
export function AssetPreview({ asset, className }: { asset: AssetDto; className?: string }) {
  let content: ReactNode;
  if (asset.deletedAt) {
    content = (
      <PreviewNotice icon={Trash2} title="In the recycle bin" description="Restore this asset to preview and deliver it again." />
    );
  } else if (asset.status === 'QUARANTINED') {
    content = (
      <PreviewNotice
        icon={ShieldAlert}
        tone="destructive"
        title="Preview disabled"
        description="The malware scanner flagged this file. It is not delivered and cannot be previewed."
      />
    );
  } else if (asset.status === 'FAILED') {
    content = (
      <PreviewNotice
        icon={TriangleAlert}
        tone="destructive"
        title="Processing failed"
        description="The file could not be processed. Check the Jobs tab for details or replace the file."
      />
    );
  } else if (asset.status !== 'READY') {
    content = (
      <PreviewNotice
        icon={Loader2}
        spin
        title={asset.status === 'UPLOADING' ? 'Uploading…' : 'Scanning for malware…'}
        description="The preview appears automatically when the file is ready."
      />
    );
  } else {
    switch (asset.category) {
      case 'IMAGE':
        content = <ImagePreview asset={asset} />;
        break;
      case 'VIDEO':
        content = <VideoPreview asset={asset} />;
        break;
      case 'AUDIO':
        content = <AudioPreview asset={asset} />;
        break;
      case 'DOCUMENT':
        content = <DocumentPreview asset={asset} />;
        break;
      default:
        content = <ArchivePreview asset={asset} />;
    }
  }
  return <div className={cn('w-full min-w-0', className)}>{content}</div>;
}

// -------------------------------------------------------------------------------------------------
// Shared pieces
// -------------------------------------------------------------------------------------------------

function PreviewNotice({
  icon: Icon,
  title,
  description,
  action,
  tone = 'muted',
  spin = false,
  className,
}: {
  icon: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  tone?: 'muted' | 'destructive';
  spin?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-2 rounded-lg border px-6 py-12 text-center',
        tone === 'destructive' ? 'border-destructive/30 bg-destructive/5' : 'bg-muted/40',
        className,
      )}
    >
      <Icon className={cn('size-8', tone === 'destructive' ? 'text-destructive' : 'text-muted-foreground', spin && 'animate-spin')} aria-hidden />
      <p className="font-medium">{title}</p>
      {description ? <p className="max-w-md text-sm text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}

function DownloadButton({ asset, variant = 'outline' }: { asset: AssetDto; variant?: 'outline' | 'default' }) {
  const { download, isPending } = useAssetDownload(asset);
  return (
    <Button variant={variant} size="sm" loading={isPending} onClick={() => download(undefined)}>
      {!isPending ? <Download /> : null}
      Download original
    </Button>
  );
}

function OpenLink({ href, label = 'Open in new tab' }: { href: string; label?: string }) {
  return (
    <Button asChild variant="ghost" size="sm">
      <a href={href} target="_blank" rel="noopener noreferrer">
        <ExternalLink /> {label}
      </a>
    </Button>
  );
}

function MetaChips({ items }: { items: Array<[string, ReactNode] | null | false> }) {
  const visible = items.filter((i): i is [string, ReactNode] => !!i);
  if (!visible.length) return null;
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border bg-card p-3 text-sm sm:grid-cols-3">
      {visible.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="truncate font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// -------------------------------------------------------------------------------------------------
// Image
// -------------------------------------------------------------------------------------------------

function ImagePreview({ asset }: { asset: AssetDto }) {
  const native = NATIVE_IMAGE_FORMATS.has(asset.format);
  // HEIC/TIFF are converted on the fly (f_auto) because browsers cannot decode them.
  const media = useAssetMediaUrl(asset, { transformation: native ? undefined : 'f_auto,q_auto' });
  const [zoom, setZoom] = useState<'fit' | 'actual'>('fit');
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = media.url ?? asset.thumbnailUrl;
  const usingThumbnail = !media.url && !!asset.thumbnailUrl;

  if (!src) {
    if (media.isLoading) return <Skeleton className={cn('w-full', STAGE)} />;
    return (
      <PreviewNotice
        icon={ImageOff}
        title="Preview unavailable"
        description={media.error ? errorMessage(media.error) : 'No preview URL is available for this image.'}
        action={
          <>
            {media.error ? (
              <Button variant="outline" size="sm" onClick={() => void media.refetch()}>
                <RefreshCw /> Try again
              </Button>
            ) : null}
            <DownloadButton asset={asset} />
          </>
        }
      />
    );
  }

  if (failedSrc === src) {
    return (
      <PreviewNotice
        icon={ImageOff}
        title="The image could not be loaded"
        description="The delivery origin did not return a displayable image. It may still be processing or the signed URL expired."
        action={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setFailedSrc(null);
                void media.refetch();
              }}
            >
              <RefreshCw /> Try again
            </Button>
            <DownloadButton asset={asset} />
          </>
        }
      />
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={zoom}
          onValueChange={(value) => value && setZoom(value as 'fit' | 'actual')}
          aria-label="Zoom"
        >
          <ToggleGroupItem value="fit" aria-label="Zoom to fit" className="px-3">
            <Shrink className="size-4" /> Fit
          </ToggleGroupItem>
          <ToggleGroupItem value="actual" aria-label="Actual size" className="px-3" disabled={usingThumbnail}>
            <Expand className="size-4" /> 100%
          </ToggleGroupItem>
        </ToggleGroup>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {asset.width && asset.height ? (
            <span className="tabular-nums">
              {formatNumber(asset.width)} × {formatNumber(asset.height)} px
            </span>
          ) : null}
          {usingThumbnail ? <Badge variant="muted">Thumbnail</Badge> : null}
          {!native ? <Badge variant="muted">Converted for preview</Badge> : null}
          {media.url ? <OpenLink href={media.url} label="Open" /> : null}
        </div>
      </div>
      <div
        className={cn(
          'bg-checkerboard relative w-full rounded-lg border',
          STAGE,
          zoom === 'fit' ? 'flex items-center justify-center overflow-hidden p-2' : 'overflow-auto',
        )}
      >
        {zoom === 'fit' ? (
          <img
            key={src}
            src={src}
            alt={asset.altText ?? asset.title ?? asset.filename}
            decoding="async"
            draggable={false}
            onError={() => setFailedSrc(src)}
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          <div className="flex min-h-full w-max min-w-full items-center justify-center">
            <img
              key={src}
              src={src}
              alt={asset.altText ?? asset.title ?? asset.filename}
              decoding="async"
              draggable={false}
              onError={() => setFailedSrc(src)}
              className="max-w-none"
            />
          </div>
        )}
      </div>
    </div>
  );
}

// -------------------------------------------------------------------------------------------------
// Video (HLS via hls.js, native HLS fallback, then the original file)
// -------------------------------------------------------------------------------------------------

function VideoPreview({ asset }: { asset: AssetDto }) {
  const { base } = useAssetProject(asset);
  const derivatives = useDerivatives(asset.id);
  const file = useAssetMediaUrl(asset);
  const [hlsFailedFor, setHlsFailedFor] = useState<string | null>(null);
  const [fileFailedFor, setFileFailedFor] = useState<string | null>(null);

  // Only a ladder generated for the current version is served by the delivery origin.
  const hls = derivatives.data?.find((d) => d.kind === 'HLS' && d.version === asset.version) ?? null;
  // derivative.url (signed when needed) wins; a public asset's master playlist URL can be built locally.
  const hlsUrl = hls ? (hls.url ?? (asset.access === 'PUBLIC' && base ? assetDeliveryUrl(asset, base, { extension: 'm3u8' }) : null)) : null;
  const mode: 'hls' | 'file' = hlsUrl && hlsFailedFor !== hlsUrl ? 'hls' : 'file';
  const onHlsFatal = useCallback(() => setHlsFailedFor(hlsUrl), [hlsUrl]);
  const poster = asset.thumbnailUrl ?? undefined;

  const meta = (
    <MetaChips
      items={[
        ['Duration', formatDuration(asset.duration)],
        asset.width && asset.height ? ['Resolution', `${asset.width} × ${asset.height}`] : false,
        asset.frameRate ? ['Frame rate', `${Number(asset.frameRate.toFixed(2))} fps`] : false,
        asset.videoCodec ? ['Video codec', asset.videoCodec] : false,
        ['Audio', asset.hasAudio === false ? 'No audio track' : (asset.audioCodec ?? '—')],
        asset.bitrate ? ['Bitrate', formatBitrate(asset.bitrate)] : false,
      ]}
    />
  );

  if (derivatives.isPending || (mode === 'file' && file.isLoading)) {
    return (
      <div className="space-y-3">
        <Skeleton className={cn('w-full', STAGE)} />
        {meta}
      </div>
    );
  }

  let player: ReactNode;
  if (mode === 'hls' && hlsUrl) {
    player = <HlsVideo key={hlsUrl} src={hlsUrl} poster={poster} onFatal={onHlsFatal} label={asset.title ?? asset.filename} />;
  } else if (!file.url || fileFailedFor === file.url) {
    player = (
      <PreviewNotice
        icon={VideoOff}
        title="This video cannot be played in your browser"
        description={
          file.error
            ? errorMessage(file.error)
            : `${asset.format.toUpperCase()}${asset.videoCodec ? ` (${asset.videoCodec})` : ''} is not supported by this browser. Generate an HLS stream or transcode to MP4 in the Derivatives tab, or download the original.`
        }
        action={<DownloadButton asset={asset} />}
      />
    );
  } else {
    player = (
      <video
        key={file.url}
        src={file.url}
        poster={poster}
        controls
        playsInline
        preload="metadata"
        aria-label={asset.title ?? asset.filename}
        onError={() => setFileFailedFor(file.url)}
        className={cn('w-full rounded-lg border bg-black object-contain', STAGE)}
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {mode === 'hls' ? <Badge variant="info">HLS adaptive stream</Badge> : <Badge variant="muted">Original file</Badge>}
        {hlsUrl && mode === 'file' ? <span>The adaptive stream could not be loaded — playing the original file.</span> : null}
        {!BROWSER_VIDEO_FORMATS.has(asset.format) && mode === 'file' && !hlsUrl ? (
          <span>{asset.format.toUpperCase()} may not play in every browser.</span>
        ) : null}
        {mode === 'file' && file.url ? <OpenLink href={file.url} label="Open" /> : null}
      </div>
      {player}
      {meta}
    </div>
  );
}

function HlsVideo({ src, poster, onFatal, label }: { src: string; poster?: string; onFatal: () => void; label: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let hls: HlsType | null = null;
    let cancelled = false;
    let native = false;
    import('hls.js')
      .then(({ default: Hls }) => {
        if (cancelled) return;
        if (Hls.isSupported()) {
          const instance = new Hls({ enableWorker: true, capLevelToPlayerSize: true });
          hls = instance;
          instance.on(Hls.Events.ERROR, (_event, data) => {
            if (!data.fatal) return;
            instance.destroy();
            hls = null;
            onFatal();
          });
          instance.loadSource(src);
          instance.attachMedia(video);
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          // Safari / iOS play HLS natively.
          native = true;
          video.src = src;
        } else {
          onFatal();
        }
      })
      .catch(() => {
        if (cancelled) return;
        if (video.canPlayType('application/vnd.apple.mpegurl')) {
          native = true;
          video.src = src;
        } else {
          onFatal();
        }
      });
    return () => {
      cancelled = true;
      hls?.destroy();
      hls = null;
      if (native) {
        video.removeAttribute('src');
        video.load();
      }
    };
  }, [src, onFatal]);

  return (
    <video
      ref={videoRef}
      poster={poster}
      controls
      playsInline
      preload="metadata"
      aria-label={label}
      onError={() => {
        // hls.js reports its own errors; this catches native playback failures.
        if (videoRef.current?.getAttribute('src') === src) onFatal();
      }}
      className={cn('w-full rounded-lg border bg-black object-contain', STAGE)}
    />
  );
}

// -------------------------------------------------------------------------------------------------
// Audio
// -------------------------------------------------------------------------------------------------

function AudioPreview({ asset }: { asset: AssetDto }) {
  const media = useAssetMediaUrl(asset);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const sampleRate = typeof asset.metadata.sampleRate === 'number' ? asset.metadata.sampleRate : null;
  const channels = typeof asset.metadata.channels === 'number' ? asset.metadata.channels : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-4 rounded-lg border bg-gradient-to-br from-primary/10 via-card to-card p-5 sm:p-6">
        <div className="flex items-center gap-3">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
            <Music className="size-6" aria-hidden />
          </div>
          <div className="min-w-0">
            <p className="truncate font-medium">{asset.title ?? asset.filename}</p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {asset.format.toUpperCase()} · {formatDuration(asset.duration)} · {formatBytes(asset.size)}
            </p>
          </div>
        </div>
        {media.isLoading ? (
          <Skeleton className="h-10 w-full" />
        ) : media.url && failedSrc !== media.url ? (
          <audio
            key={media.url}
            src={media.url}
            controls
            preload="metadata"
            aria-label={asset.title ?? asset.filename}
            onError={() => setFailedSrc(media.url)}
            className="w-full"
          />
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>{media.error ? errorMessage(media.error) : 'This audio file cannot be played in your browser.'}</span>
            <DownloadButton asset={asset} />
          </div>
        )}
      </div>
      <MetaChips
        items={[
          ['Duration', formatDuration(asset.duration)],
          ['Bitrate', formatBitrate(asset.bitrate)],
          ['Codec', asset.audioCodec ?? '—'],
          sampleRate ? ['Sample rate', `${formatNumber(sampleRate)} Hz`] : false,
          channels ? ['Channels', channels === 1 ? 'Mono' : channels === 2 ? 'Stereo' : String(channels)] : false,
          ['Format', asset.format.toUpperCase()],
        ]}
      />
    </div>
  );
}

// -------------------------------------------------------------------------------------------------
// Documents
// -------------------------------------------------------------------------------------------------

function DocumentPreview({ asset }: { asset: AssetDto }) {
  if (asset.format === 'pdf') return <PdfPreview asset={asset} />;
  if (TEXT_FORMATS.has(asset.format)) return <TextPreview asset={asset} />;
  return <OfficePreview asset={asset} />;
}

function PdfPreview({ asset }: { asset: AssetDto }) {
  const media = useAssetMediaUrl(asset);
  if (media.isLoading) return <Skeleton className={cn('w-full', STAGE)} />;
  if (!media.url) {
    return (
      <PreviewNotice
        icon={FileText}
        title="Preview unavailable"
        description={media.error ? errorMessage(media.error) : 'No delivery URL is available for this document.'}
        action={<DownloadButton asset={asset} />}
      />
    );
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="tabular-nums">{asset.pages ? `${formatNumber(asset.pages)} ${asset.pages === 1 ? 'page' : 'pages'}` : 'PDF document'}</span>
        <OpenLink href={media.url} />
      </div>
      <iframe
        key={media.url}
        src={media.url}
        title={`Preview of ${asset.filename}`}
        referrerPolicy="no-referrer"
        className="h-[min(75vh,900px)] min-h-96 w-full rounded-lg border bg-white"
      />
    </div>
  );
}

const TEXT_PREVIEW_BYTES = 256 * 1024;
const CSV_PREVIEW_ROWS = 200;

interface TextHead {
  text: string;
  bytes: number;
  truncated: boolean;
}

async function readHead(res: Response, totalSize: number): Promise<TextHead> {
  const chunks: Uint8Array[] = [];
  let received = 0;
  const reader = res.body?.getReader();
  if (reader) {
    while (received < TEXT_PREVIEW_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
    }
    await reader.cancel().catch(() => undefined);
  } else {
    const buffer = new Uint8Array(await res.arrayBuffer());
    chunks.push(buffer);
    received = buffer.byteLength;
  }
  const bytes = Math.min(received, TEXT_PREVIEW_BYTES);
  const joined = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    if (offset >= bytes) break;
    const part = chunk.subarray(0, bytes - offset);
    joined.set(part, offset);
    offset += part.byteLength;
  }
  const truncated = totalSize > bytes;
  let text = new TextDecoder('utf-8').decode(joined);
  // A multi-byte character cut at the byte limit decodes as U+FFFD.
  if (truncated) text = text.replace(/�+$/, '');
  return { text, bytes, truncated };
}

/**
 * First 256 KB of a text document: from the delivery origin (public URL or short-lived signed URL,
 * Range request) and, when that is blocked (CORS, custom domain), through the authenticated API.
 */
async function fetchTextHead(asset: AssetDto, signal: AbortSignal): Promise<TextHead> {
  try {
    const url =
      asset.access === 'PUBLIC' && asset.url
        ? asset.url
        : (await api.post<SignedUrlResult>(`/assets/${asset.id}/signed-url`, { expiresIn: 300 }, { signal })).url;
    const res = await fetch(url, { headers: { Range: `bytes=0-${TEXT_PREVIEW_BYTES - 1}` }, credentials: 'omit', signal });
    if (res.ok) return await readHead(res, asset.size);
  } catch (err) {
    if (signal.aborted) throw err;
  }
  const res = await api.raw('GET', `/assets/${asset.id}/download`, { signal });
  if (!res.ok) {
    throw new ApiRequestError({
      status: res.status,
      message: res.statusText || `Could not read the file (HTTP ${res.status})`,
      requestId: res.headers.get('x-request-id') ?? undefined,
    });
  }
  return readHead(res, asset.size);
}

function TextPreview({ asset }: { asset: AssetDto }) {
  const query = useQuery({
    queryKey: qk.assets.sub(asset.id, 'text-preview', { version: asset.version }),
    queryFn: ({ signal }) => fetchTextHead(asset, signal),
    staleTime: 5 * 60_000,
  });

  if (query.isPending) return <Skeleton className={cn('w-full', STAGE)} />;
  if (query.isError) {
    return (
      <PreviewNotice
        icon={FileText}
        tone="destructive"
        title="Could not load the file contents"
        description={errorMessage(query.error)}
        action={
          <>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              <RefreshCw /> Try again
            </Button>
            <DownloadButton asset={asset} />
          </>
        }
      />
    );
  }

  const { text, bytes, truncated } = query.data;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="tabular-nums">
          {truncated ? `Showing the first ${formatBytes(bytes)} of ${formatBytes(asset.size)}` : formatBytes(asset.size)}
        </span>
        <DownloadButton asset={asset} />
      </div>
      {asset.format === 'csv' ? (
        <CsvTable text={text} truncated={truncated} />
      ) : asset.format === 'json' ? (
        <JsonPreview text={text} truncated={truncated} />
      ) : (
        <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap wrap-break-word rounded-lg border bg-muted/40 p-4 font-mono text-xs leading-relaxed">
          {text || <span className="text-muted-foreground">(empty file)</span>}
        </pre>
      )}
    </div>
  );
}

function JsonPreview({ text, truncated }: { text: string; truncated: boolean }) {
  const parsed = useMemo(() => {
    if (truncated) return { ok: false as const };
    try {
      return { ok: true as const, value: JSON.parse(text) as unknown };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : 'Invalid JSON' };
    }
  }, [text, truncated]);
  if (parsed.ok) return <JsonView value={parsed.value} className="max-h-[60vh]" />;
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {truncated ? 'The file is larger than the preview limit, so it is shown as plain text.' : `Not valid JSON (${parsed.error}). Shown as plain text.`}
      </p>
      <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap wrap-break-word rounded-lg border bg-muted/40 p-4 font-mono text-xs leading-relaxed">
        {text}
      </pre>
    </div>
  );
}

function CsvTable({ text, truncated }: { text: string; truncated: boolean }) {
  const { rows, complete } = useMemo(() => parseCsv(text, CSV_PREVIEW_ROWS + 1), [text]);
  if (!rows.length) return <p className="rounded-lg border p-4 text-sm text-muted-foreground">The file is empty.</p>;
  const [header, ...body] = rows;
  const columns = Math.max(header!.length, ...body.map((r) => r.length));
  const partial = truncated || !complete;
  return (
    <div className="space-y-2">
      <div className="max-h-[60vh] overflow-auto rounded-lg border">
        <Table className="text-xs">
          <TableHeader className="sticky top-0 z-10 bg-muted">
            <TableRow>
              <TableHead className="w-10 text-right text-muted-foreground">#</TableHead>
              {Array.from({ length: columns }, (_, i) => (
                <TableHead key={i} className="max-w-[20rem] truncate" title={header![i] ?? ''}>
                  {header![i] ?? ''}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {body.map((row, r) => (
              <TableRow key={r}>
                <TableCell className="text-right text-muted-foreground tabular-nums">{r + 1}</TableCell>
                {Array.from({ length: columns }, (_, c) => (
                  <TableCell key={c} className="max-w-[20rem] truncate" title={row[c] ?? ''}>
                    {row[c] ?? ''}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground tabular-nums">
        {partial
          ? `Showing the first ${formatNumber(body.length)} rows. Download the file to see everything.`
          : `${formatNumber(body.length)} ${body.length === 1 ? 'row' : 'rows'} · ${columns} columns`}
      </p>
    </div>
  );
}

function OfficePreview({ asset }: { asset: AssetDto }) {
  const derivatives = useDerivatives(asset.id);
  const pages = (derivatives.data ?? [])
    .filter((d) => (d.kind === 'PAGE' || d.kind === 'PREVIEW') && d.url && d.mime.startsWith('image/') && d.version === asset.version)
    .sort((a, b) => a.transformation.localeCompare(b.transformation, undefined, { numeric: true }));

  if (derivatives.isPending) return <Skeleton className={cn('w-full', STAGE)} />;
  if (pages.length) {
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            {pages.length} rendered {pages.length === 1 ? 'page' : 'pages'}
          </span>
          <DownloadButton asset={asset} />
        </div>
        <div className="grid max-h-[70vh] grid-cols-1 gap-3 overflow-auto rounded-lg border bg-muted/40 p-3 sm:grid-cols-2">
          {pages.map((page, i) => (
            <a key={page.id} href={page.url!} target="_blank" rel="noopener noreferrer" className="block rounded-md border bg-white shadow-xs">
              <img src={page.url!} alt={`${asset.filename} — page ${i + 1}`} loading="lazy" className="w-full rounded-md object-contain" />
            </a>
          ))}
        </div>
      </div>
    );
  }
  if (asset.thumbnailUrl) {
    return (
      <div className="space-y-2">
        <div className="flex justify-end">
          <DownloadButton asset={asset} />
        </div>
        <div className={cn('bg-checkerboard flex items-center justify-center overflow-hidden rounded-lg border p-2', STAGE)}>
          <img src={asset.thumbnailUrl} alt={asset.filename} className="max-h-full max-w-full object-contain" />
        </div>
      </div>
    );
  }
  return (
    <PreviewNotice
      icon={FileText}
      title={`No preview for ${asset.format.toUpperCase()} files yet`}
      description="Convert the document to PDF from the Derivatives tab to get page previews, or download the original."
      action={<DownloadButton asset={asset} variant="default" />}
    />
  );
}

// -------------------------------------------------------------------------------------------------
// Archives
// -------------------------------------------------------------------------------------------------

function ArchivePreview({ asset }: { asset: AssetDto }) {
  return (
    <PreviewNotice
      icon={Archive}
      title={`${asset.format.toUpperCase()} archive · ${formatBytes(asset.size)}`}
      description="Archives are stored exactly as uploaded and are never extracted on the server. Download the file to inspect its contents."
      action={<DownloadButton asset={asset} variant="default" />}
    />
  );
}
