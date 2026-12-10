import { Inject, Injectable, Logger } from '@nestjs/common';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createReadStream } from 'node:fs';
import sharp from 'sharp';
import { encode as blurhashEncode } from 'blurhash';
import { formatInfo, parseTransformation, QUEUES, TransformStep, VIDEO_RENDITIONS } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { QueueService } from '../../common/queue.service';
import { RedisService } from '../../common/redis.service';
import { detectResources } from '../../common/resources';
import { StorageService } from '../../modules/storage/storage.service';
import { DerivativeService } from '../../modules/delivery/derivative.service';
import { WebhookEmitter } from '../../modules/webhooks/webhook-emitter';
import { decodeToSharpInput } from '../../modules/media/image-engine';
import { runProcess } from '../../modules/media/process';
import { compressPdf, pdfInfo, probeMedia, ToolPaths } from '../../modules/media/tools';
import { DerivedAssets } from '../derived-assets';
import { JobContext, PermanentJobError } from '../job-types';
import type { Asset, Prisma, Project } from '../../generated/prisma/client';

type AssetWithProject = Asset & { project: Project };

/** Flattens chained steps: the last step that sets a field wins (video/audio are single-pass). */
function flatten(steps: TransformStep[]): TransformStep {
  return steps.reduce<TransformStep>((acc, s) => ({ ...acc, ...Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined)) }), {});
}

function timeToSeconds(text: string): number {
  const m = /(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}

@Injectable()
export class MediaProcessor {
  private readonly logger = new Logger(MediaProcessor.name);
  private readonly tools: ToolPaths;
  private readonly threads: number;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queues: QueueService,
    private readonly redis: RedisService,
    private readonly derivatives: DerivativeService,
    private readonly webhooks: WebhookEmitter,
    private readonly derivedAssets: DerivedAssets,
  ) {
    this.tools = derivatives.tools;
    this.threads = Math.max(1, Math.min(8, Math.floor(detectResources().cpus / 2)));
  }

  private async load(data: Record<string, unknown>): Promise<AssetWithProject> {
    const asset = await this.prisma.asset.findUnique({ where: { id: String(data.assetId) }, include: { project: true } });
    if (!asset || asset.deletedAt) throw new PermanentJobError('Asset no longer exists');
    if (asset.status !== 'READY') throw new PermanentJobError(`Asset is ${asset.status}`);
    if (data.version !== undefined && Number(data.version) !== asset.version) throw new PermanentJobError('Asset was replaced by a newer version');
    return asset;
  }

  /** Local copy of the original (ffmpeg/pdftoppm read files or internal URLs). */
  private async localCopy(asset: Asset, name: string): Promise<{ path: string; cleanup: () => Promise<void> }> {
    if (this.storage.driver.name === 'filesystem') return { path: await this.storage.driver.readableLocation(asset.objectKey), cleanup: async () => undefined };
    const dir = await mkdtemp(join(this.config.tempDir, 'job-'));
    const path = join(dir, name);
    const object = await this.storage.driver.get(asset.objectKey);
    const { pipeline } = await import('node:stream/promises');
    const { createWriteStream } = await import('node:fs');
    await pipeline(object.body, createWriteStream(path));
    return { path, cleanup: () => rm(dir, { recursive: true, force: true }) };
  }

  private async finish(asset: Asset, result: Record<string, unknown>) {
    await this.redis.client.publish('cm:invalidate', `asset:${asset.id}`);
    await this.webhooks.emit(asset.projectId, 'asset.processed', { assetId: asset.id, publicId: asset.publicId, ...result });
    return result;
  }

  private async eager(asset: AssetWithProject, eager: unknown): Promise<string[]> {
    const done: string[] = [];
    for (const transformation of Array.isArray(eager) ? (eager as string[]) : []) {
      if (asset.category === 'IMAGE' || (asset.category === 'VIDEO' && /f_(jpg|png|webp|avif)/.test(transformation))) {
        await this.derivatives.renderImageDerivative(asset.project, asset, transformation, { trusted: true });
      } else if (asset.category === 'VIDEO' || asset.category === 'AUDIO') {
        const steps = parseTransformation(transformation);
        const format = flatten(steps).format ?? asset.extension;
        await this.queues.enqueue(asset.category === 'VIDEO' ? QUEUES.video : QUEUES.audio, asset.category === 'VIDEO' ? 'video.transcode' : 'audio.convert', { assetId: asset.id, version: asset.version, transformation, format }, { projectId: asset.projectId, assetId: asset.id });
      }
      done.push(transformation);
    }
    return done;
  }

  private async maybeAi(asset: AssetWithProject, data: Record<string, unknown>): Promise<void> {
    if (!this.config.AI_ENABLED || asset.category !== 'IMAGE') return;
    if (!data.aiTagging && !data.moderation) return;
    const operations = ['embed', 'quality', ...(data.aiTagging ? ['tag', 'caption'] : []), ...(data.moderation ? ['moderate'] : [])];
    await this.queues.enqueue(QUEUES.ai, 'ai.analyze', { assetId: asset.id, version: asset.version, operations }, { projectId: asset.projectId, assetId: asset.id });
  }

  // ---------------------------------------------------------------------------------------------
  // Images
  // ---------------------------------------------------------------------------------------------

  async processImage(data: Record<string, unknown>, ctx: JobContext) {
    const asset = await this.load(data);
    const original = await this.derivatives.readObject(asset.objectKey);
    let source = original;
    if (asset.format === 'heic' || asset.format === 'bmp') {
      source = await decodeToSharpInput(original, asset.format);
      const key = `${this.storage.previewPrefix(asset.projectId, asset.id, asset.version)}normalized.png`;
      await this.storage.driver.put(key, source, { contentType: 'image/png' });
      await this.prisma.derivative.upsert({
        where: { assetId_version_kind_transformation: { assetId: asset.id, version: asset.version, kind: 'PREVIEW', transformation: 'normalized' } },
        create: { assetId: asset.id, projectId: asset.projectId, version: asset.version, kind: 'PREVIEW', transformation: 'normalized', objectKey: key, mime: 'image/png', size: BigInt(source.length) },
        update: { objectKey: key, size: BigInt(source.length) },
      });
    }
    await ctx.progress(20);
    const image = sharp(source, { limitInputPixels: this.config.IMAGE_MAX_INPUT_PIXELS, failOn: 'none' }).rotate();
    const meta = await sharp(source, { limitInputPixels: this.config.IMAGE_MAX_INPUT_PIXELS }).metadata();
    const width = meta.autoOrient?.width ?? meta.width;
    const height = meta.autoOrient?.height ?? meta.height;

    // Blurhash placeholder and dominant colour.
    const small = await image.clone().resize(32, 32, { fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const blurhash = blurhashEncode(new Uint8ClampedArray(small.data), small.info.width, small.info.height, 4, 3);
    const stats = await image.clone().resize(64, 64, { fit: 'inside' }).stats();
    const dominantColor = `#${[stats.dominant.r, stats.dominant.g, stats.dominant.b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
    // 64-bit difference hash for near-duplicate detection.
    const dh = await image.clone().grayscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer();
    let bits = '';
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += dh[y * 9 + x]! > dh[y * 9 + x + 1]! ? '1' : '0';
    const phash = BigInt(`0b${bits}`).toString(16).padStart(16, '0');
    await ctx.progress(50);

    await this.prisma.asset.update({
      where: { id: asset.id },
      data: {
        width,
        height,
        blurhash,
        dominantColor,
        phash,
        pages: meta.pages && meta.pages > 1 ? meta.pages : null,
        metadata: { ...(asset.metadata as object), space: meta.space, channels: meta.channels, depth: meta.depth, density: meta.density, hasAlpha: meta.hasAlpha, hasProfile: meta.hasProfile, orientation: meta.orientation, isProgressive: meta.isProgressive, frames: meta.pages } as Prisma.InputJsonValue,
      },
    });
    // Warm the dashboard thumbnail and any eager transformations.
    const refreshed = { ...asset, width: width ?? null, height: height ?? null };
    if (asset.format !== 'svg') await this.derivatives.renderImageDerivative(asset.project, refreshed, 'w_480,h_480,c_limit,q_auto,f_auto', { trusted: true, accept: 'image/webp' }).catch(() => undefined);
    const eager = await this.eager({ ...refreshed, project: asset.project }, data.eager);
    await ctx.progress(90);
    await this.maybeAi(asset, data);
    return this.finish(asset, { width, height, blurhash, dominantColor, phash, eager });
  }

  // ---------------------------------------------------------------------------------------------
  // Video & audio
  // ---------------------------------------------------------------------------------------------

  async processVideo(data: Record<string, unknown>, ctx: JobContext) {
    const asset = await this.load(data);
    const location = await this.storage.driver.readableLocation(asset.objectKey, 3600);
    const probe = await probeMedia(this.tools, location);
    if (!probe.hasVideo) throw new PermanentJobError('No video stream found');
    if (probe.duration && probe.duration > this.config.VIDEO_MAX_DURATION_SECONDS) throw new PermanentJobError(`Video longer than ${this.config.VIDEO_MAX_DURATION_SECONDS} seconds is not processed`);
    const updated = await this.prisma.asset.update({
      where: { id: asset.id },
      data: {
        width: probe.width ?? null,
        height: probe.height ?? null,
        duration: probe.duration ?? null,
        frameRate: probe.frameRate ?? null,
        bitrate: probe.bitrate ?? null,
        videoCodec: probe.videoCodec ?? null,
        audioCodec: probe.audioCodec ?? null,
        hasAudio: probe.hasAudio,
        metadata: { ...(asset.metadata as object), container: probe.formatName, rotation: probe.rotation, sampleRate: probe.sampleRate, channels: probe.channels, tags: probe.tags } as Prisma.InputJsonValue,
      },
      include: { project: true },
    });
    await ctx.progress(40);
    // Poster/thumbnail (served through the image derivative cache).
    await this.derivatives.renderImageDerivative(updated.project, updated, 'so_1,w_480,h_480,c_limit,q_auto,f_jpg', { trusted: true, extension: 'jpg' }).catch((e) => this.logger.warn(`Poster failed for ${asset.id}: ${(e as Error).message}`));
    await ctx.progress(70);
    const eager = await this.eager(updated, data.eager);
    return this.finish(asset, { duration: probe.duration, width: probe.width, height: probe.height, videoCodec: probe.videoCodec, audioCodec: probe.audioCodec, eager });
  }

  async processAudio(data: Record<string, unknown>) {
    const asset = await this.load(data);
    const probe = await probeMedia(this.tools, await this.storage.driver.readableLocation(asset.objectKey, 3600));
    if (!probe.hasAudio) throw new PermanentJobError('No audio stream found');
    const updated = await this.prisma.asset.update({
      where: { id: asset.id },
      data: {
        duration: probe.duration ?? null,
        bitrate: probe.bitrate ?? null,
        audioCodec: probe.audioCodec ?? null,
        hasAudio: true,
        metadata: { ...(asset.metadata as object), container: probe.formatName, sampleRate: probe.sampleRate, channels: probe.channels, tags: probe.tags } as Prisma.InputJsonValue,
      },
      include: { project: true },
    });
    const eager = await this.eager(updated, data.eager);
    return this.finish(asset, { duration: probe.duration, audioCodec: probe.audioCodec, sampleRate: probe.sampleRate, channels: probe.channels, eager });
  }

  private videoArgs(step: TransformStep, format: string, watermark: boolean): { filters: string[]; complex?: string; output: string[] } {
    const filters: string[] = [];
    if (step.crop === 'crop' && step.width && step.height) filters.push(`crop=${Math.round(step.width)}:${Math.round(step.height)}:${step.x ?? '(iw-ow)/2'}:${step.y ?? '(ih-oh)/2'}`);
    const w = step.width && step.width > 1 ? Math.round(step.width) : undefined;
    const h = step.height && step.height > 1 ? Math.round(step.height) : undefined;
    if ((w || h) && step.crop !== 'crop') {
      const W = w ?? -2;
      const H = h ?? -2;
      switch (step.crop) {
        case 'fill':
        case 'thumb':
          filters.push(`scale=${w ?? h}:${h ?? w}:force_original_aspect_ratio=increase`, `crop=${w ?? h}:${h ?? w}`);
          break;
        case 'scale':
          filters.push(`scale=${W}:${H}`);
          break;
        case 'pad':
          filters.push(`scale=${w ?? h}:${h ?? w}:force_original_aspect_ratio=decrease`, `pad=${w ?? h}:${h ?? w}:(ow-iw)/2:(oh-ih)/2:color=${(step.background ?? '#000000').slice(0, 7)}`);
          break;
        default:
          filters.push(w && h ? `scale=w='min(${w},iw)':h='min(${h},ih)':force_original_aspect_ratio=decrease` : w ? `scale='min(${w},iw)':-2` : `scale=-2:'min(${h},ih)'`);
      }
    }
    if (step.angle === 90) filters.push('transpose=1');
    else if (step.angle === 180 || step.angle === -180) filters.push('transpose=1,transpose=1');
    else if (step.angle === 270 || step.angle === -90) filters.push('transpose=2');
    else if (step.angle === 'hflip') filters.push('hflip');
    else if (step.angle === 'vflip') filters.push('vflip');
    for (const effect of step.effects ?? []) {
      if (effect.name === 'grayscale') filters.push('hue=s=0');
      if (effect.name === 'blur') filters.push(`boxblur=${Math.max(1, Math.round((effect.value ?? 100) / 50))}`);
      if (effect.name === 'brightness') filters.push(`eq=brightness=${((effect.value ?? 0) / 100).toFixed(2)}`);
      if (effect.name === 'contrast') filters.push(`eq=contrast=${(1 + (effect.value ?? 0) / 100).toFixed(2)}`);
      if (effect.name === 'saturation') filters.push(`eq=saturation=${(1 + (effect.value ?? 0) / 100).toFixed(2)}`);
    }
    if (step.fps) filters.push(`fps=${step.fps}`);
    filters.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');

    const output: string[] = [];
    const codec = format === 'webm' ? (step.videoCodec === 'av1' ? 'libaom-av1' : 'libvpx-vp9') : step.videoCodec === 'h265' ? 'libx265' : 'libx264';
    const quality = typeof step.quality === 'number' ? step.quality : 70;
    output.push('-c:v', codec);
    if (codec === 'libx264' || codec === 'libx265') output.push('-preset', 'medium', '-crf', String(Math.max(18, Math.min(35, Math.round(51 - quality * 0.33)))), '-pix_fmt', 'yuv420p');
    else output.push('-crf', String(Math.max(15, Math.min(50, Math.round(63 - quality * 0.45)))), '-b:v', '0', '-row-mt', '1');
    if (step.bitrate) output.push('-b:v', String(step.bitrate), '-maxrate', String(Math.round(step.bitrate * 1.5)), '-bufsize', String(step.bitrate * 2));
    if (step.audioCodec === 'none') output.push('-an');
    else output.push('-c:a', format === 'webm' ? 'libopus' : 'aac', '-b:a', '128k');
    if (format === 'mp4' || format === 'mov') output.push('-movflags', '+faststart');
    output.push('-threads', String(this.threads));
    let complex: string | undefined;
    if (watermark) {
      const wm = step.watermark!;
      const scale = (wm.scale ?? 20) / 100;
      const g = wm.gravity ?? 'south_east';
      const x = g.includes('west') ? '20' : g.includes('east') ? 'main_w-overlay_w-20' : '(main_w-overlay_w)/2';
      const y = g.startsWith('north') ? '20' : g.startsWith('south') ? 'main_h-overlay_h-20' : '(main_h-overlay_h)/2';
      complex = `[0:v]${filters.join(',')}[base];[1:v][base]scale2ref=w=main_w*${scale}:h=ow/mdar[wm][base2];[wm]format=rgba,colorchannelmixer=aa=${((wm.opacity ?? 60) / 100).toFixed(2)}[wma];[base2][wma]overlay=${x}:${y}[v]`;
    }
    return { filters, complex, output };
  }

  private async ffmpegWithProgress(args: string[], duration: number | null | undefined, ctx: JobContext, timeoutMs: number): Promise<void> {
    let last = 0;
    await runProcess(this.tools.ffmpeg, ['-hide_banner', '-nostdin', '-y', ...args], {
      timeoutMs,
      signal: ctx.signal,
      onStderr: (line) => {
        const m = /time=(\d+:\d+:\d+(?:\.\d+)?)/.exec(line);
        if (m && duration) {
          const pct = Math.min(95, Math.round((timeToSeconds(m[1]!) / duration) * 100));
          if (pct >= last + 2) {
            last = pct;
            void ctx.progress(pct);
          }
        }
      },
    });
  }

  /** Renders a video (or audio extracted from a video) rendition requested by URL or API. */
  async transcode(data: Record<string, unknown>, ctx: JobContext) {
    const asset = await this.load(data);
    const format = String(data.format ?? 'mp4');
    const target = formatInfo(format);
    if (!target) throw new PermanentJobError(`Unsupported output format ${format}`);
    const steps = parseTransformation(String(data.transformation ?? ''));
    const step = flatten(steps);
    const canonical = String(data.canonical ?? `${data.transformation ?? ''}|f_${target.format}`);
    const kind = target.category === 'AUDIO' ? 'AUDIO' : 'VIDEO';
    const existing = await this.prisma.derivative.findUnique({ where: { assetId_version_kind_transformation: { assetId: asset.id, version: asset.version, kind, transformation: canonical } } });
    if (existing) return { derivativeId: existing.id, cached: true };

    const dir = await mkdtemp(join(this.config.tempDir, 'transcode-'));
    try {
      const input = await this.storage.driver.readableLocation(asset.objectKey, 6 * 3600);
      const output = join(dir, `out.${target.format}`);
      const args: string[] = [];
      if (step.startOffset !== undefined) args.push('-ss', String(step.startOffset));
      args.push('-i', input);
      let watermarkPath: string | undefined;
      if (step.watermark && kind === 'VIDEO') {
        const overlay = await this.prisma.asset.findFirst({ where: { projectId: asset.projectId, publicId: step.watermark.publicId, deletedAt: null, status: 'READY', category: 'IMAGE' } });
        if (!overlay) throw new PermanentJobError(`Watermark "${step.watermark.publicId}" was not found`);
        watermarkPath = join(dir, 'watermark.png');
        await writeFile(watermarkPath, await sharp(await decodeToSharpInput(await this.derivatives.readObject(overlay.objectKey), overlay.format)).png().toBuffer());
        args.push('-i', watermarkPath);
      }
      if (step.endOffset !== undefined) args.push('-to', String(step.endOffset - (step.startOffset ?? 0)));
      else if (step.duration !== undefined) args.push('-t', String(step.duration));
      if (kind === 'AUDIO') {
        args.push('-vn', ...this.audioCodecArgs(target.format, step.bitrate));
      } else {
        const v = this.videoArgs(step, target.format, !!watermarkPath);
        if (v.complex) args.push('-filter_complex', v.complex, '-map', '[v]', '-map', '0:a?');
        else args.push('-vf', v.filters.join(','));
        args.push(...v.output);
      }
      args.push(output);
      const duration = step.duration ?? (step.endOffset !== undefined ? step.endOffset - (step.startOffset ?? 0) : asset.duration ? asset.duration - (step.startOffset ?? 0) : undefined);
      await this.ffmpegWithProgress(args, duration, ctx, 4 * 3600_000);
      const size = (await stat(output)).size;
      const probe = await probeMedia(this.tools, output).catch(() => null);
      const objectKey = `derived/${asset.projectId}/${asset.id}/v${asset.version}/${kind.toLowerCase()}-${ctx.trackingId ?? Date.now()}.${target.format}`;
      await this.storage.driver.put(objectKey, createReadStream(output), { contentType: target.mime, contentLength: size });
      const derivative = await this.prisma.derivative.upsert({
        where: { assetId_version_kind_transformation: { assetId: asset.id, version: asset.version, kind, transformation: canonical } },
        create: { assetId: asset.id, projectId: asset.projectId, version: asset.version, kind, transformation: canonical, objectKey, mime: target.mime, size: BigInt(size), width: probe?.width, height: probe?.height, duration: probe?.duration },
        update: { objectKey, size: BigInt(size), width: probe?.width, height: probe?.height, duration: probe?.duration },
      });
      return { derivativeId: derivative.id, size, format: target.format, duration: probe?.duration, width: probe?.width, height: probe?.height };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private audioCodecArgs(format: string, bitrate?: number): string[] {
    const br = bitrate ? String(bitrate) : '192k';
    switch (format) {
      case 'mp3':
        return ['-c:a', 'libmp3lame', '-b:a', br];
      case 'aac':
        return ['-c:a', 'aac', '-b:a', br, '-f', 'adts'];
      case 'm4a':
        return ['-c:a', 'aac', '-b:a', br, '-movflags', '+faststart'];
      case 'ogg':
        return ['-c:a', 'libopus', '-b:a', bitrate ? br : '128k'];
      case 'wav':
        return ['-c:a', 'pcm_s16le'];
      case 'flac':
        return ['-c:a', 'flac'];
      default:
        throw new PermanentJobError(`Unsupported audio format ${format}`);
    }
  }

  async convertAudio(data: Record<string, unknown>, ctx: JobContext) {
    return this.transcode(data, ctx);
  }

  async extractAudio(data: Record<string, unknown>, ctx: JobContext) {
    const asset = await this.load(data);
    if (asset.category !== 'VIDEO') throw new PermanentJobError('Audio extraction needs a video asset');
    if (asset.hasAudio === false) throw new PermanentJobError('This video has no audio track');
    const format = String(data.format ?? 'mp3');
    return this.transcode({ ...data, format, transformation: data.bitrate ? `br_${data.bitrate}` : '', canonical: `${data.bitrate ? `br_${data.bitrate}` : ''}|f_${format}` }, ctx);
  }

  /** Adaptive bitrate HLS ladder up to HLS_MAX_HEIGHT (never above the source resolution). */
  async hls(data: Record<string, unknown>, ctx: JobContext) {
    const asset = await this.load(data);
    if (asset.category !== 'VIDEO') throw new PermanentJobError('HLS needs a video asset');
    const existing = await this.prisma.derivative.findFirst({ where: { assetId: asset.id, version: asset.version, kind: 'HLS' } });
    if (existing) return { derivativeId: existing.id, cached: true };
    const input = await this.storage.driver.readableLocation(asset.objectKey, 12 * 3600);
    const sourceHeight = asset.height ?? (await probeMedia(this.tools, input)).height ?? 720;
    const ladder = VIDEO_RENDITIONS.filter((r) => r.height <= Math.min(this.config.HLS_MAX_HEIGHT, Math.max(sourceHeight, 360)));
    if (ladder.length === 0) ladder.push(VIDEO_RENDITIONS[0]);
    const dir = await mkdtemp(join(this.config.tempDir, 'hls-'));
    try {
      const master = ['#EXTM3U', '#EXT-X-VERSION:3'];
      for (let i = 0; i < ladder.length; i++) {
        const r = ladder[i]!;
        const outDir = join(dir, r.name);
        await import('node:fs/promises').then((fs) => fs.mkdir(outDir));
        const args = [
          '-i', input,
          '-vf', `scale=-2:${r.height}`,
          '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'main', '-crf', '22',
          '-maxrate', String(r.videoBitrate), '-bufsize', String(r.videoBitrate * 2),
          '-g', '48', '-keyint_min', '48', '-sc_threshold', '0', '-pix_fmt', 'yuv420p',
          ...(asset.hasAudio === false ? ['-an'] : ['-c:a', 'aac', '-b:a', String(r.audioBitrate), '-ac', '2']),
          '-threads', String(this.threads),
          '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', '-hls_flags', 'independent_segments',
          '-hls_segment_filename', join(outDir, 'seg_%05d.ts'), join(outDir, 'index.m3u8'),
        ];
        const base = (i / ladder.length) * 100;
        const subCtx: JobContext = { ...ctx, progress: (p: number) => ctx.progress(Math.round(base + p / ladder.length)) };
        await this.ffmpegWithProgress(args, asset.duration, subCtx, 6 * 3600_000);
        const width = asset.width && asset.height ? Math.round((asset.width / asset.height) * r.height / 2) * 2 : Math.round(r.height * 16 / 9 / 2) * 2;
        master.push(`#EXT-X-STREAM-INF:BANDWIDTH=${r.videoBitrate + r.audioBitrate},RESOLUTION=${width}x${r.height},CODECS="avc1.4d401f${asset.hasAudio === false ? '' : ',mp4a.40.2'}"`, `${r.name}/index.m3u8`);
      }
      await writeFile(join(dir, 'master.m3u8'), master.join('\n') + '\n');
      const prefix = this.storage.hlsPrefix(asset.projectId, asset.id, asset.version);
      let total = 0;
      const upload = async (local: string, key: string) => {
        const size = (await stat(local)).size;
        total += size;
        const ext = local.split('.').pop();
        await this.storage.driver.put(key, createReadStream(local), { contentType: ext === 'm3u8' ? 'application/vnd.apple.mpegurl' : 'video/mp2t', contentLength: size });
      };
      await upload(join(dir, 'master.m3u8'), `${prefix}master.m3u8`);
      for (const r of ladder) for (const file of await readdir(join(dir, r.name))) await upload(join(dir, r.name, file), `${prefix}${r.name}/${file}`);
      const derivative = await this.prisma.derivative.upsert({
        where: { assetId_version_kind_transformation: { assetId: asset.id, version: asset.version, kind: 'HLS', transformation: 'auto' } },
        create: { assetId: asset.id, projectId: asset.projectId, version: asset.version, kind: 'HLS', transformation: 'auto', objectKey: prefix, mime: 'application/vnd.apple.mpegurl', size: BigInt(total), duration: asset.duration },
        update: { objectKey: prefix, size: BigInt(total) },
      });
      return { derivativeId: derivative.id, renditions: ladder.map((r) => r.name), bytes: total };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** Pre-renders evenly spaced thumbnails through the image derivative cache. */
  async thumbnails(data: Record<string, unknown>, ctx: JobContext) {
    const asset = await this.load(data);
    const count = Math.min(20, Math.max(1, Number(data.count ?? 6)));
    const width = Math.min(1920, Math.max(64, Number(data.width ?? 320)));
    const duration = asset.duration ?? 0;
    const transformations: string[] = [];
    for (let i = 0; i < count; i++) {
      const at = Math.round(((duration * (i + 0.5)) / count) * 10) / 10;
      const t = `so_${at},w_${width},c_limit,q_auto,f_jpg`;
      await this.derivatives.renderImageDerivative(asset.project, asset, t, { trusted: true, extension: 'jpg' });
      transformations.push(t);
      await ctx.progress(Math.round(((i + 1) / count) * 100));
    }
    return { transformations };
  }

  // ---------------------------------------------------------------------------------------------
  // Documents
  // ---------------------------------------------------------------------------------------------

  async processDocument(data: Record<string, unknown>, ctx: JobContext) {
    const asset = await this.load(data);
    if (asset.format === 'pdf') {
      const local = await this.localCopy(asset, 'source.pdf');
      try {
        const info = await pdfInfo(this.tools, local.path);
        const updated = await this.prisma.asset.update({
          where: { id: asset.id },
          data: { pages: info.pages ?? null, title: asset.title ?? info.title ?? null, metadata: { ...(asset.metadata as object), pdf: info } as unknown as Prisma.InputJsonValue },
          include: { project: true },
        });
        await ctx.progress(60);
        await this.derivatives.renderImageDerivative(updated.project, updated, 'pg_1,w_480,h_480,c_limit,q_auto,f_jpg', { trusted: true, extension: 'jpg' }).catch((e) => this.logger.warn(`PDF thumbnail failed: ${(e as Error).message}`));
        return this.finish(asset, { pages: info.pages, encrypted: info.encrypted });
      } finally {
        await local.cleanup();
      }
    }
    if (['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'].includes(asset.format) && this.config.GOTENBERG_URL) {
      const pdf = await this.officeToPdf(asset);
      const key = `${this.storage.previewPrefix(asset.projectId, asset.id, asset.version)}preview.pdf`;
      await this.storage.driver.put(key, pdf, { contentType: 'application/pdf' });
      await this.prisma.derivative.upsert({
        where: { assetId_version_kind_transformation: { assetId: asset.id, version: asset.version, kind: 'PREVIEW', transformation: 'pdf' } },
        create: { assetId: asset.id, projectId: asset.projectId, version: asset.version, kind: 'PREVIEW', transformation: 'pdf', objectKey: key, mime: 'application/pdf', size: BigInt(pdf.length) },
        update: { objectKey: key, size: BigInt(pdf.length) },
      });
      return this.finish(asset, { preview: 'pdf', previewBytes: pdf.length });
    }
    return this.finish(asset, {});
  }

  /** Office → PDF through the sandboxed Gotenberg (LibreOffice) service. */
  private async officeToPdf(asset: Asset): Promise<Buffer> {
    if (!this.config.GOTENBERG_URL) throw new PermanentJobError('Office conversion is not configured (GOTENBERG_URL)');
    const original = await this.derivatives.readObject(asset.objectKey, 200 * 1024 * 1024);
    const form = new FormData();
    form.append('files', new Blob([new Uint8Array(original)], { type: asset.mime }), `document.${asset.extension}`);
    const res = await fetch(`${this.config.GOTENBERG_URL}/forms/libreoffice/convert`, { method: 'POST', body: form, signal: AbortSignal.timeout(180_000) });
    if (!res.ok) throw new Error(`Gotenberg returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return Buffer.from(await res.arrayBuffer());
  }

  async convertDocument(data: Record<string, unknown>) {
    const asset = await this.load(data);
    if (!['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'].includes(asset.format)) throw new PermanentJobError('Only Office documents can be converted to PDF');
    const pdf = await this.officeToPdf(asset);
    const created = await this.derivedAssets.create(asset, pdf, 'pdf', 'pdf');
    return { assetId: created.id, publicId: created.publicId, size: pdf.length };
  }

  async compressDocument(data: Record<string, unknown>, ctx: JobContext) {
    const asset = await this.load(data);
    if (asset.format !== 'pdf') throw new PermanentJobError('Only PDF files can be compressed');
    const preset = (['screen', 'ebook', 'printer', 'prepress'] as const).find((p) => p === data.preset) ?? 'ebook';
    const local = await this.localCopy(asset, 'source.pdf');
    const dir = await mkdtemp(join(this.config.tempDir, 'pdfc-'));
    try {
      const output = join(dir, 'compressed.pdf');
      await compressPdf(this.tools, local.path, output, preset);
      await ctx.progress(80);
      const buffer = await readFile(output);
      if (buffer.length >= Number(asset.size)) return { compressed: false, originalSize: Number(asset.size), compressedSize: buffer.length, message: 'The PDF is already optimally compressed' };
      const created = await this.derivedAssets.create(asset, buffer, 'pdf', 'compressed', { pages: asset.pages ?? undefined });
      return { compressed: true, assetId: created.id, publicId: created.publicId, originalSize: Number(asset.size), compressedSize: buffer.length, savedPercent: Math.round((1 - buffer.length / Number(asset.size)) * 1000) / 10 };
    } finally {
      await local.cleanup();
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** Renders PDF pages to images through the derivative cache and returns their transformations. */
  async pdfPages(data: Record<string, unknown>, ctx: JobContext) {
    const asset = await this.load(data);
    if (asset.format !== 'pdf') throw new PermanentJobError('Page rendering needs a PDF');
    const total = asset.pages ?? 1;
    const first = Math.max(1, Number(data.firstPage ?? 1));
    const last = Math.min(total, Number(data.lastPage ?? Math.min(total, first + 49)));
    const format = ['png', 'jpg', 'webp'].includes(String(data.format)) ? String(data.format) : 'jpg';
    const width = Math.min(4096, Math.max(100, Number(data.width ?? 1200)));
    const pages: { page: number; transformation: string }[] = [];
    for (let page = first; page <= last; page++) {
      const t = `pg_${page},w_${width},c_limit,q_auto,f_${format}`;
      await this.derivatives.renderImageDerivative(asset.project, asset, t, { trusted: true, extension: format });
      pages.push({ page, transformation: t });
      await ctx.progress(Math.round(((page - first + 1) / (last - first + 1)) * 100));
    }
    return { pages, format, width };
  }
}
