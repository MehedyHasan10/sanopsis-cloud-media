import { ForbiddenException, HttpException, HttpStatus, Inject, Injectable, Logger, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import sharp from 'sharp';
import {
  DEFAULT_LIMITS,
  ImageOutputFormat,
  parseTransformation,
  referencedPublicIds,
  requestedFormat,
  serializeTransformation,
  TransformationError,
  TransformStep,
} from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { UsageCounterService } from '../../common/usage-counter';
import { MetricsService } from '../../common/metrics.service';
import { detectResources, resolveConcurrency } from '../../common/resources';
import { StorageService } from '../storage/storage.service';
import { decodeToSharpInput, negotiateFormat, renderImage } from '../media/image-engine';
import { Semaphore } from '../media/process';
import { extractVideoFrame, renderPdfPage, ToolPaths, writeTemp } from '../media/tools';
import type { Asset, Derivative, Project } from '../../generated/prisma/client';

export interface RenderContext {
  /** Accept header (for f_auto). */
  accept?: string;
  /** Client hint DPR (for dpr_auto). */
  clientDpr?: number;
  /** Extension from the URL (implies output format when f_ is absent). */
  extension?: string;
  /** Signed or authenticated: allowed to create new derivatives in strict mode. */
  trusted: boolean;
}

export interface RenderedDerivative {
  derivative: Derivative;
  /** Present when the derivative was rendered by this call (avoids re-reading storage). */
  buffer?: Buffer;
  cached: boolean;
  canonical: string;
  durationMs: number;
}

const IMAGE_SOURCE_LIMIT = 300 * 1024 * 1024;

/**
 * On-demand image derivatives with a persistent cache (object storage + Derivative rows).
 * Concurrent requests for the same derivative render once: an in-process promise map handles
 * one instance, a Redis lock coordinates several.
 */
@Injectable()
export class DerivativeService implements OnModuleInit {
  private readonly logger = new Logger(DerivativeService.name);
  private readonly inflight = new Map<string, Promise<RenderedDerivative>>();
  readonly semaphore: Semaphore;
  readonly tools: ToolPaths;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly storage: StorageService,
    private readonly usage: UsageCounterService,
    private readonly metrics: MetricsService,
  ) {
    const { cpus } = detectResources();
    const concurrency = resolveConcurrency(config.TRANSFORM_CONCURRENCY, Math.max(1, cpus - 1));
    this.semaphore = new Semaphore(concurrency);
    sharp.concurrency(Math.max(1, Math.floor(cpus / Math.max(1, Math.min(concurrency, cpus)))));
    sharp.cache({ memory: 256, files: 0, items: 200 });
    this.tools = { ffmpeg: config.FFMPEG_PATH, ffprobe: config.FFPROBE_PATH, pdftoppm: config.PDFTOPPM_PATH, pdfinfo: config.PDFINFO_PATH, ghostscript: config.GHOSTSCRIPT_PATH, tempDir: config.tempDir };
  }

  async onModuleInit(): Promise<void> {
    await mkdir(this.config.tempDir, { recursive: true });
  }

  get limits() {
    return { maxDimension: this.config.IMAGE_MAX_OUTPUT_DIMENSION, maxSteps: DEFAULT_LIMITS.maxSteps, maxLength: DEFAULT_LIMITS.maxLength };
  }

  /** Parses a transformation and expands named transformations (`t_name`) one level deep. */
  async expand(projectId: string, raw: string): Promise<{ steps: TransformStep[]; namedOnly: boolean }> {
    const steps = parseTransformation(raw, this.limits);
    const expanded: TransformStep[] = [];
    let namedOnly = steps.length > 0;
    for (const step of steps) {
      if (!step.named) {
        namedOnly = false;
        expanded.push(step);
        continue;
      }
      const named = await this.prisma.namedTransformation.findUnique({ where: { projectId_name: { projectId, name: step.named } } });
      if (!named) throw new TransformationError(`Named transformation "${step.named}" does not exist`);
      const inner = parseTransformation(named.transformation, this.limits);
      if (inner.some((s) => s.named)) throw new TransformationError('Named transformations cannot reference other named transformations');
      expanded.push(...inner);
    }
    if (expanded.length > this.limits.maxSteps * 2) throw new TransformationError('Transformation has too many steps');
    return { steps: expanded, namedOnly };
  }

  private resolveDpr(steps: TransformStep[], clientDpr?: number): number {
    const dpr = steps.find((s) => s.dpr !== undefined)?.dpr;
    if (dpr === undefined) return 1;
    if (dpr === 'auto') return Math.min(4, Math.max(1, Math.round((clientDpr ?? 1) * 4) / 4));
    return dpr;
  }

  /**
   * Returns the cached derivative or renders it. Handles image sources plus video frames
   * (`so_`) and PDF pages (`pg_`) rendered to images.
   */
  async renderImageDerivative(project: Project, asset: Asset, rawTransformation: string, ctx: RenderContext): Promise<RenderedDerivative> {
    const started = Date.now();
    const { steps, namedOnly } = await this.expand(project.id, rawTransformation);
    if (project.strictTransformations && !ctx.trusted && steps.length > 0 && !namedOnly) {
      throw new ForbiddenException('This project only allows named transformations or signed URLs (strict transformations)');
    }
    const dpr = this.resolveDpr(steps, ctx.clientDpr);
    const sourceHasAlpha = asset.category === 'IMAGE' && ['png', 'webp', 'avif', 'gif', 'svg', 'tiff', 'heic'].includes(asset.format);
    const format = negotiateFormat(requestedFormat(steps), ctx.extension, asset.category === 'IMAGE' ? asset.format : 'jpg', ctx.accept ?? '', sourceHasAlpha);
    const normalizedSteps = steps.map((s) => ({ ...s, dpr: undefined, format: undefined }));

    // Overlays are part of the cache key with their versions so replacing a logo busts the cache.
    const overlayIds = referencedPublicIds(steps);
    const overlayAssets = overlayIds.length
      ? await this.prisma.asset.findMany({ where: { projectId: project.id, publicId: { in: overlayIds }, deletedAt: null, status: 'READY', category: 'IMAGE' } })
      : [];
    for (const id of overlayIds) if (!overlayAssets.some((a) => a.publicId === id)) throw new TransformationError(`Overlay "${id}" was not found in this project`);
    const canonical = [serializeTransformation(normalizedSteps), `dpr_${dpr}`, `f_${format}`, ...overlayAssets.map((a) => `ov_${a.id}.${a.version}`)].filter(Boolean).join('|');
    const hash = createHash('sha1').update(canonical).digest('hex');

    const existing = await this.prisma.derivative.findUnique({ where: { assetId_version_kind_transformation: { assetId: asset.id, version: asset.version, kind: 'TRANSFORM', transformation: canonical } } });
    if (existing) {
      this.touch(existing);
      return { derivative: existing, cached: true, canonical, durationMs: Date.now() - started };
    }

    const key = `${asset.id}:${asset.version}:${hash}`;
    let pending = this.inflight.get(key);
    if (!pending) {
      pending = this.renderAndStore(project, asset, steps, format, dpr, overlayAssets, canonical, hash).finally(() => this.inflight.delete(key));
      this.inflight.set(key, pending);
    }
    const result = await pending;
    return { ...result, durationMs: Date.now() - started };
  }

  private touch(derivative: Derivative): void {
    // Throttled LRU bookkeeping: at most one write per derivative per 5 minutes.
    void this.redis.client
      .set(`cm:dtouch:${derivative.id}`, '1', 'EX', 300, 'NX')
      .then((ok) => (ok ? this.prisma.derivative.update({ where: { id: derivative.id }, data: { hits: { increment: 1 }, lastAccessedAt: new Date() } }) : null))
      .catch(() => undefined);
  }

  private async renderAndStore(project: Project, asset: Asset, steps: TransformStep[], format: ImageOutputFormat, dpr: number, overlayAssets: Asset[], canonical: string, hash: string): Promise<RenderedDerivative> {
    const lockKey = `cm:render:${asset.id}:${asset.version}:${hash}`;
    const locked = await this.redis.client.set(lockKey, '1', 'PX', 120_000, 'NX');
    if (!locked) {
      // Another instance is rendering: wait for its result.
      for (let i = 0; i < 120; i++) {
        await new Promise((r) => setTimeout(r, 250));
        const done = await this.prisma.derivative.findUnique({ where: { assetId_version_kind_transformation: { assetId: asset.id, version: asset.version, kind: 'TRANSFORM', transformation: canonical } } });
        if (done) return { derivative: done, cached: true, canonical, durationMs: 0 };
        if (!(await this.redis.client.exists(lockKey))) break;
      }
    }
    let release: (() => void) | undefined;
    try {
      try {
        release = await this.semaphore.acquire(20_000);
      } catch {
        throw new ServiceUnavailableException({ message: 'Image workers are busy; retry shortly', details: { retryAfterSeconds: 2 } });
      }
      this.metrics.activeTransforms.inc();
      const timer = this.metrics.transformDuration.startTimer();
      const source = await this.loadSource(asset, steps);
      const overlays = new Map<string, Buffer>();
      for (const overlay of overlayAssets) {
        if (Number(overlay.size) > 25 * 1024 * 1024) throw new TransformationError(`Overlay "${overlay.publicId}" is too large`);
        overlays.set(overlay.publicId, await decodeToSharpInput(await this.readObject(overlay.objectKey), overlay.format));
      }
      const result = await renderImage({
        source,
        sourceFormat: asset.format,
        steps,
        format,
        dpr,
        overlays,
        limits: { maxInputPixels: this.config.IMAGE_MAX_INPUT_PIXELS, maxOutputDimension: this.config.IMAGE_MAX_OUTPUT_DIMENSION, timeoutSeconds: this.config.IMAGE_TIMEOUT_SECONDS },
      });
      timer();
      const objectKey = this.storage.derivedKey(project.id, asset.id, asset.version, hash, format);
      await this.storage.driver.put(objectKey, result.buffer, { contentType: result.mime });
      const derivative = await this.prisma.derivative.upsert({
        where: { assetId_version_kind_transformation: { assetId: asset.id, version: asset.version, kind: 'TRANSFORM', transformation: canonical } },
        create: { assetId: asset.id, projectId: project.id, version: asset.version, kind: 'TRANSFORM', transformation: canonical, objectKey, mime: result.mime, size: BigInt(result.buffer.length), width: result.width, height: result.height },
        update: { objectKey, mime: result.mime, size: BigInt(result.buffer.length), width: result.width, height: result.height, lastAccessedAt: new Date() },
      });
      await this.usage.increment(project.id, { transformations: 1 }).catch(() => undefined);
      return { derivative, buffer: result.buffer, cached: false, canonical, durationMs: 0 };
    } catch (err) {
      if (err instanceof HttpException || err instanceof TransformationError) throw err;
      const message = (err as Error).message ?? '';
      if (/pixel limit|too large|exceeds/i.test(message)) throw new HttpException('The image is too large to transform', HttpStatus.UNPROCESSABLE_ENTITY);
      if (/timeout/i.test(message)) throw new ServiceUnavailableException('The transformation timed out');
      this.logger.warn(`Render failed for ${asset.id}: ${message}`);
      throw new HttpException('The transformation could not be rendered', HttpStatus.UNPROCESSABLE_ENTITY);
    } finally {
      release?.();
      if (release) this.metrics.activeTransforms.dec();
      if (locked) await this.redis.client.del(lockKey).catch(() => undefined);
    }
  }

  async readObject(key: string, limit = IMAGE_SOURCE_LIMIT): Promise<Buffer> {
    const object = await this.storage.driver.get(key);
    if (object.size > limit) {
      object.body.destroy();
      throw new HttpException('The source is too large to transform', HttpStatus.UNPROCESSABLE_ENTITY);
    }
    return Buffer.concat(await object.body.toArray());
  }

  /** Bytes Sharp can decode for the asset: image originals, a video frame, or a PDF page. */
  private async loadSource(asset: Asset, steps: TransformStep[]): Promise<Buffer> {
    if (asset.category === 'IMAGE') {
      const normalized = asset.format === 'heic' || asset.format === 'bmp'
        ? await this.prisma.derivative.findUnique({ where: { assetId_version_kind_transformation: { assetId: asset.id, version: asset.version, kind: 'PREVIEW', transformation: 'normalized' } } })
        : null;
      if (normalized) return this.readObject(normalized.objectKey);
      return decodeToSharpInput(await this.readObject(asset.objectKey), asset.format);
    }
    if (asset.category === 'VIDEO') {
      const at = steps.find((s) => s.startOffset !== undefined)?.startOffset ?? Math.min(1, (asset.duration ?? 2) / 2);
      const location = await this.storage.driver.readableLocation(asset.objectKey, 600);
      return extractVideoFrame(this.tools, location, Math.min(at, Math.max(0, (asset.duration ?? at + 1) - 0.1)));
    }
    if (asset.category === 'DOCUMENT' && asset.format === 'pdf') {
      const page = steps.find((s) => s.page !== undefined)?.page ?? 1;
      if (asset.pages && page > asset.pages) throw new TransformationError(`The document has ${asset.pages} pages`);
      const width = Math.min(this.config.IMAGE_MAX_OUTPUT_DIMENSION, Math.max(800, ...steps.map((s) => (s.width && s.width > 1 ? s.width * 2 : 0))));
      if (this.storage.driver.name === 'filesystem') return renderPdfPage(this.tools, await this.storage.driver.readableLocation(asset.objectKey), page, width);
      const temp = await writeTemp(this.tools, 'source.pdf', await this.readObject(asset.objectKey, 500 * 1024 * 1024));
      try {
        return await renderPdfPage(this.tools, temp.path, page, width);
      } finally {
        await temp.cleanup();
      }
    }
    throw new TransformationError(`${asset.category.toLowerCase()} assets cannot be rendered as images`);
  }
}
