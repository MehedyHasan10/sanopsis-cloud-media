import { ForbiddenException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import {
  formatForExtension,
  formatInfo,
  IMAGE_OUTPUT_FORMATS,
  parseDeliveryPath,
  ParsedDeliveryPath,
  QUEUES,
  REDIS_KEYS,
  TransformationError,
  parseTransformation,
  serializeTransformation,
} from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { RateLimiterService } from '../../common/rate-limiter';
import { UsageCounterService } from '../../common/usage-counter';
import { MetricsService } from '../../common/metrics.service';
import { QueueService } from '../../common/queue.service';
import { SettingsService } from '../../common/settings.service';
import { safeEqual, sha256 } from '../../common/crypto';
import { SecretBox } from '../../common/crypto';
import { verifyPassword } from '../auth/passwords';
import { StorageService } from '../storage/storage.service';
import { ObjectNotFoundError } from '../storage/storage.driver';
import { DerivativeService } from './derivative.service';
import { SigningService } from './signing.service';
import type { Asset, Project } from '../../generated/prisma/client';

type CachedProject = Project & { orgSuspended: boolean };

interface ServeOptions {
  key: string;
  size: number;
  mime: string;
  etag: string;
  lastModified: Date;
  cacheControl: string;
  disposition: 'inline' | 'attachment';
  filename: string;
  project: CachedProject;
  asset: Asset;
  kind: 'original' | 'derivative' | 'hls';
  cache?: 'hit' | 'miss';
  buffer?: Buffer;
}

const SAFE_INLINE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/bmp', 'image/tiff']);
const SANDBOXED = new Set(['image/svg+xml', 'text/plain', 'text/csv', 'application/json']);
const HLS_MIME: Record<string, string> = { m3u8: 'application/vnd.apple.mpegurl', ts: 'video/mp2t', m4s: 'video/iso.segment', mp4: 'video/mp4', aac: 'audio/aac', vtt: 'text/vtt' };

class TtlCache<V> {
  private readonly map = new Map<string, { value: V; expires: number }>();
  constructor(
    private readonly ttlMs: number,
    private readonly max: number,
  ) {}
  get(key: string): V | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expires < Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }
  set(key: string, value: V): void {
    if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value!);
    this.map.set(key, { value, expires: Date.now() + this.ttlMs });
  }
  deleteWhere(predicate: (key: string, value: V) => boolean): void {
    for (const [k, v] of this.map) if (predicate(k, v.value)) this.map.delete(k);
  }
}

/**
 * The public media origin (docs/ARCHITECTURE.md §8). Every response either streams bytes the
 * caller may see or returns an indistinguishable 404, so private/revoked assets cannot be
 * probed or enumerated.
 */
@Injectable()
export class DeliveryService implements OnModuleInit {
  private readonly logger = new Logger(DeliveryService.name);
  private readonly projects = new TtlCache<CachedProject | null>(15_000, 5_000);
  private readonly assets = new TtlCache<Asset | null>(5_000, 20_000);
  private readonly mediaHost: string;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly limiter: RateLimiterService,
    private readonly usage: UsageCounterService,
    private readonly metrics: MetricsService,
    private readonly queues: QueueService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
    private readonly derivatives: DerivativeService,
    private readonly signing: SigningService,
    private readonly secretBox: SecretBox,
  ) {
    this.mediaHost = new URL(config.MEDIA_URL).hostname;
  }

  async onModuleInit(): Promise<void> {
    await this.redis.subscribe(REDIS_KEYS.invalidate, (message) => {
      const [kind, id] = message.split(':');
      if (kind === 'project') {
        this.projects.deleteWhere((_, p) => p?.id === id);
        this.assets.deleteWhere((_, a) => a?.projectId === id);
      } else if (kind === 'asset') {
        this.assets.deleteWhere((_, a) => a?.id === id);
      }
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Resolution
  // ---------------------------------------------------------------------------------------------

  private async projectBy(field: 'cloudName' | 'customDomain', value: string): Promise<CachedProject | null> {
    const cacheKey = `${field}:${value}`;
    const cached = this.projects.get(cacheKey);
    if (cached !== undefined) return cached;
    const row = await this.prisma.project.findFirst({
      where: field === 'cloudName' ? { cloudName: value, deletedAt: null } : { customDomain: value, customDomainVerifiedAt: { not: null }, deletedAt: null },
      include: { organization: { select: { suspendedAt: true, deletedAt: true } } },
    });
    const project = row && !row.organization.deletedAt ? { ...row, organization: undefined, orgSuspended: !!row.organization.suspendedAt } : null;
    this.projects.set(cacheKey, project as CachedProject | null);
    return project as CachedProject | null;
  }

  private async assetBy(projectId: string, publicId: string): Promise<Asset | null> {
    const key = `${projectId}:${publicId}`;
    const cached = this.assets.get(key);
    if (cached !== undefined) return cached;
    const asset = await this.prisma.asset.findFirst({ where: { projectId, publicId, deletedAt: null } });
    this.assets.set(key, asset);
    return asset;
  }

  private async resolve(req: Request): Promise<{ project: CachedProject; parsed: ParsedDeliveryPath; asset: Asset }> {
    const host = req.hostname.toLowerCase();
    const customDomain = host !== this.mediaHost && host !== 'localhost' && host !== '127.0.0.1' ? await this.projectBy('customDomain', host) : null;
    const parsed = parseDeliveryPath(req.path, !customDomain);
    if (!parsed) throw new NotFoundException();
    const project = customDomain ?? (parsed.cloudName ? await this.projectBy('cloudName', parsed.cloudName) : null);
    if (!project) throw new NotFoundException();
    if (project.suspendedAt || project.orgSuspended) throw new ForbiddenException('This project is suspended');

    let asset = await this.assetBy(project.id, parsed.publicId);
    if (!asset && parsed.typeSegment) {
      // The "type" segment may actually be a folder name.
      const folded = `${parsed.typeSegment}/${parsed.publicId}`;
      asset = await this.assetBy(project.id, folded);
      if (asset) {
        parsed.publicId = folded;
        parsed.category = undefined;
      }
    }
    if (!asset || asset.status !== 'READY' || asset.deletedAt) throw new NotFoundException();
    if (parsed.category && parsed.category !== asset.category) throw new NotFoundException();
    return { project, parsed, asset };
  }

  /** Verifies `exp`/`sig` (and optional `key`) query parameters against the request path. */
  private async signatureValid(req: Request, project: Project, path: string): Promise<{ valid: boolean; expiresAt?: number }> {
    const exp = Number(req.query.exp);
    const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
    if (!sig || !Number.isSafeInteger(exp) || exp <= Date.now() / 1000) return { valid: false };
    const apiKey = typeof req.query.key === 'string' ? req.query.key : undefined;
    if (!apiKey) return { valid: this.signing.verifyPlatform(project.id, project.signingKeyVersion, path, exp, sig), expiresAt: exp };
    const key = await this.prisma.apiKey.findUnique({ where: { apiKey } });
    if (!key || key.projectId !== project.id || key.revokedAt || (key.expiresAt && key.expiresAt < new Date())) return { valid: false };
    const secrets = [this.secretBox.decrypt(key.secretEncrypted)];
    if (key.previousSecretEncrypted && key.previousSecretExpiresAt && key.previousSecretExpiresAt > new Date()) secrets.push(this.secretBox.decrypt(key.previousSecretEncrypted));
    return { valid: secrets.some((s) => safeEqual(SigningService.signWithSecret(s, apiKey, path, exp), sig)), expiresAt: exp };
  }

  private async assertBandwidth(project: Project): Promise<void> {
    if (Number(project.bandwidthQuotaBytes) <= 0) return;
    if ((await this.usage.monthBandwidth(project.id)) >= Number(project.bandwidthQuotaBytes)) {
      throw new HttpException('Monthly bandwidth quota exceeded for this project', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Entry point
  // ---------------------------------------------------------------------------------------------

  async handle(req: Request, res: Response): Promise<void> {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      res.status(405).set('Allow', 'GET, HEAD, OPTIONS').end();
      return;
    }
    if (req.path.startsWith('/s/')) return this.handleShare(req, res);
    if (req.path.startsWith('/_hls/')) return this.handleHlsSegment(req, res);
    if (!(await this.settings.isEnabled('public_delivery'))) throw new HttpException('Media delivery is temporarily disabled', HttpStatus.SERVICE_UNAVAILABLE);

    const { project, parsed, asset } = await this.resolve(req);
    this.applyCors(req, res, project);
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    const signature = await this.signatureValid(req, project, req.path);
    const allowed = asset.access === 'PUBLIC' || (signature.valid && (asset.access === 'SIGNED' || signature.expiresAt !== undefined));
    if (!allowed) throw new NotFoundException();
    await this.assertBandwidth(project);

    const ext = parsed.extension;
    const info = formatInfo(asset.format);
    const extMatchesSource = !ext || ext === asset.extension || info?.extensions.includes(ext) === true;
    const cacheControl = this.cacheControl(project, asset, parsed, signature.valid && asset.access !== 'PUBLIC');
    const flagsAttachment = req.query.dl === '1' || /(^|[,/])fl_[a-z_.]*attachment/.test(parsed.transformation);
    const imageOutput = ext && (IMAGE_OUTPUT_FORMATS as readonly string[]).includes(ext);

    if (asset.category === 'VIDEO' && ext === 'm3u8') return this.handleHlsMaster(req, res, project, asset, signature.valid ? Number(req.query.exp) : undefined);

    const wantsImageDerivative =
      (asset.category === 'IMAGE' && (parsed.transformation || !extMatchesSource) && !(asset.format === 'svg' && !parsed.transformation && extMatchesSource)) ||
      (asset.category === 'VIDEO' && imageOutput) ||
      (asset.category === 'DOCUMENT' && asset.format === 'pdf' && (imageOutput || /(^|[,/])pg_/.test(parsed.transformation)));

    if (wantsImageDerivative) {
      if (!signature.valid) await this.limitTransforms(req, project.id, asset.id, parsed.transformation);
      const rendered = await this.derivatives.renderImageDerivative(project, asset, parsed.transformation, {
        accept: req.header('accept'),
        clientDpr: Number(req.header('sec-ch-dpr') ?? req.header('dpr')) || undefined,
        extension: ext,
        trusted: signature.valid,
      });
      if (/f_auto/.test(parsed.transformation)) res.vary('Accept');
      if (/dpr_auto/.test(parsed.transformation)) res.vary('Sec-CH-DPR');
      const d = rendered.derivative;
      return this.serve(req, res, {
        key: d.objectKey,
        size: Number(d.size),
        mime: d.mime,
        etag: `"d${createHash('sha1').update(`${d.id}:${d.size}`).digest('hex').slice(0, 24)}"`,
        lastModified: d.createdAt,
        cacheControl,
        disposition: flagsAttachment ? 'attachment' : 'inline',
        filename: `${asset.publicId.split('/').pop()}.${d.objectKey.split('.').pop()}`,
        project,
        asset,
        kind: 'derivative',
        cache: rendered.cached ? 'hit' : 'miss',
        buffer: rendered.buffer,
      });
    }

    if ((asset.category === 'VIDEO' || asset.category === 'AUDIO') && (parsed.transformation || !extMatchesSource)) {
      return this.handleMediaDerivative(req, res, project, asset, parsed, cacheControl, flagsAttachment);
    }
    if (parsed.transformation && !(asset.category === 'IMAGE' && asset.format === 'svg')) {
      throw new TransformationError(`Transformations are not supported for ${asset.category.toLowerCase()} assets`);
    }
    if (!extMatchesSource) throw new NotFoundException();

    const inline = !flagsAttachment && (info?.inline ?? false);
    return this.serve(req, res, {
      key: asset.objectKey,
      size: Number(asset.size),
      mime: asset.mime,
      etag: `"${asset.sha256.slice(0, 32)}"`,
      lastModified: asset.updatedAt,
      cacheControl,
      disposition: inline ? 'inline' : 'attachment',
      filename: asset.filename,
      project,
      asset,
      kind: 'original',
    });
  }

  /**
   * Per-IP budget for renders that miss the cache (cache hits are not limited). Cheap pre-check:
   * a recently-seen (asset, transformation) pair is assumed cached and skipped.
   */
  private async limitTransforms(req: Request, projectId: string, assetId: string, transformation: string): Promise<void> {
    const seen = await this.redis.client.set(`cm:tseen:${assetId}:${createHash('sha1').update(transformation + '|' + (req.header('accept') ?? '')).digest('hex')}`, '1', 'EX', 3600, 'NX');
    if (!seen) return;
    const { transformRateLimitPerMinute } = await this.settings.defaults();
    const rate = await this.limiter.consume('transform-ip', `${projectId}:${req.ip}`, transformRateLimitPerMinute, 60);
    if (!rate.allowed) throw new HttpException({ message: 'Too many new transformations; retry shortly', details: { retryAfterSeconds: rate.resetSeconds } }, HttpStatus.TOO_MANY_REQUESTS);
  }

  private cacheControl(project: Project, asset: Asset, parsed: ParsedDeliveryPath, signedOnly: boolean): string {
    if (asset.access === 'PRIVATE' || signedOnly) return 'private, max-age=300';
    if (parsed.version && parsed.version === asset.version) return 'public, max-age=31536000, immutable';
    const maxAge = project.cacheMaxAge ?? this.config.PUBLIC_CACHE_MAX_AGE;
    return `public, max-age=${maxAge}, stale-while-revalidate=60`;
  }

  private applyCors(req: Request, res: Response, project: Project): void {
    const origin = req.header('origin');
    if (!origin) return;
    if (project.corsOrigins.includes('*')) res.setHeader('Access-Control-Allow-Origin', '*');
    else if (project.corsOrigins.includes(origin.replace(/\/+$/, ''))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.vary('Origin');
    } else return;
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Range, If-None-Match, If-Modified-Since');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, ETag, Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
  }

  // ---------------------------------------------------------------------------------------------
  // Byte serving
  // ---------------------------------------------------------------------------------------------

  private parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
    if (!header) return null;
    const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
    if (!m || (!m[1] && !m[2])) return 'invalid';
    let start: number;
    let end: number;
    if (!m[1]) {
      const suffix = Number(m[2]);
      if (suffix === 0) return 'invalid';
      start = Math.max(0, size - suffix);
      end = size - 1;
    } else {
      start = Number(m[1]);
      end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return 'invalid';
    return { start, end };
  }

  private async serve(req: Request, res: Response, o: ServeOptions): Promise<void> {
    res.setHeader('ETag', o.etag);
    res.setHeader('Last-Modified', o.lastModified.toUTCString());
    res.setHeader('Cache-Control', o.cacheControl);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', o.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Timing-Allow-Origin', '*');
    if (o.cache) res.setHeader('X-Cache', o.cache.toUpperCase());
    if (SANDBOXED.has(o.mime) || (!SAFE_INLINE.has(o.mime) && !o.mime.startsWith('video/') && !o.mime.startsWith('audio/') && o.mime !== 'application/pdf')) {
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox");
    } else {
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'");
    }
    res.setHeader('Content-Disposition', `${o.disposition}; filename*=UTF-8''${encodeURIComponent(o.filename).replace(/'/g, '%27')}`);

    const notModified =
      !req.headers.range &&
      (req.header('if-none-match')
        ? req.header('if-none-match')!.split(',').some((t) => t.trim().replace(/^W\//, '') === o.etag)
        : !!req.header('if-modified-since') && new Date(req.header('if-modified-since')!).getTime() >= Math.floor(o.lastModified.getTime() / 1000) * 1000);
    const range = this.parseRange(req.header('range'), o.size);
    let status = 200;
    let bytes = o.size;
    if (notModified) status = 304;
    else if (range === 'invalid') {
      res.status(416).setHeader('Content-Range', `bytes */${o.size}`);
      res.end();
      this.record(o, 416, 0, req);
      return;
    } else if (range) {
      status = 206;
      bytes = range.end - range.start + 1;
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${o.size}`);
    }
    res.status(status);
    if (status === 304) {
      res.end();
      this.record(o, 304, 0, req);
      return;
    }
    res.setHeader('Content-Length', String(bytes));
    if (req.method === 'HEAD' || bytes === 0) {
      res.end();
      this.record(o, status, 0, req);
      return;
    }
    try {
      if (o.buffer) {
        res.end(range && range !== 'invalid' ? o.buffer.subarray(range.start, range.end + 1) : o.buffer);
      } else {
        const object = await this.storage.driver.get(o.key, range && range !== 'invalid' ? range : undefined);
        res.on('close', () => object.body.destroy());
        await pipeline(object.body as Readable, res);
      }
      this.record(o, status, bytes, req);
    } catch (err) {
      if (err instanceof ObjectNotFoundError) {
        this.logger.error(`Missing object ${o.key} for asset ${o.asset.id}`);
        if (!res.headersSent) throw new NotFoundException();
      }
      if (!res.writableEnded) res.destroy();
    }
  }

  private record(o: ServeOptions, status: number, bytes: number, req: Request): void {
    const download = o.disposition === 'attachment' && status !== 304 && (!req.headers.range || /^bytes=0-/.test(String(req.headers.range)));
    this.metrics.deliveryRequests.labels(o.kind, o.cache ?? 'none', String(status)).inc();
    if (bytes) this.metrics.deliveredBytes.labels(o.kind).inc(bytes);
    void this.usage
      .increment(o.project.id, {
        requests: 1,
        bandwidthBytes: bytes,
        cacheHits: o.cache === 'hit' ? 1 : 0,
        cacheMisses: o.cache === 'miss' ? 1 : 0,
        downloads: download ? 1 : 0,
        failedRequests: status >= 400 ? 1 : 0,
      })
      .catch(() => undefined);
    void this.usage.incrementAsset(o.asset.id, o.project.id, { requests: 1, downloads: download ? 1 : 0, bandwidthBytes: bytes }).catch(() => undefined);
  }

  /** Records failed lookups (404/403/…) against the project when it could be identified. */
  async recordFailure(req: Request, status: number): Promise<void> {
    this.metrics.deliveryRequests.labels('error', 'none', String(status)).inc();
    const parsed = parseDeliveryPath(req.path, true);
    if (!parsed?.cloudName) return;
    const project = await this.projectBy('cloudName', parsed.cloudName).catch(() => null);
    if (project) await this.usage.increment(project.id, { requests: 1, failedRequests: 1 }).catch(() => undefined);
  }

  // ---------------------------------------------------------------------------------------------
  // Video / audio derivatives (rendered asynchronously by the worker)
  // ---------------------------------------------------------------------------------------------

  private async handleMediaDerivative(req: Request, res: Response, project: CachedProject, asset: Asset, parsed: ParsedDeliveryPath, cacheControl: string, attachment: boolean): Promise<void> {
    const steps = parseTransformation(parsed.transformation, this.derivatives.limits);
    const requested = [...steps].reverse().find((s) => s.format)?.format;
    const format = requested && requested !== 'auto' ? requested : (parsed.extension ?? asset.extension);
    const target = formatForExtension(format);
    // Same-category conversions, plus audio extracted from a video (e.g. /videos/clip.mp3).
    const extractsAudio = asset.category === 'VIDEO' && target?.category === 'AUDIO';
    if (!target || (target.category !== asset.category && !extractsAudio)) throw new TransformationError(`Cannot convert ${asset.category.toLowerCase()} to .${format}`);
    if (project.strictTransformations && !(await this.signatureValid(req, project, req.path)).valid) throw new ForbiddenException('Strict transformations are enabled for this project');
    const canonical = `${serializeTransformation(steps.map((s) => ({ ...s, format: undefined })))}|f_${target.format}`;
    const kind = target.category === 'AUDIO' ? 'AUDIO' : 'VIDEO';
    const derivative = await this.prisma.derivative.findUnique({ where: { assetId_version_kind_transformation: { assetId: asset.id, version: asset.version, kind, transformation: canonical } } });
    if (derivative) {
      return this.serve(req, res, {
        key: derivative.objectKey,
        size: Number(derivative.size),
        mime: derivative.mime,
        etag: `"d${derivative.id.replace(/-/g, '').slice(0, 24)}"`,
        lastModified: derivative.createdAt,
        cacheControl,
        disposition: attachment ? 'attachment' : 'inline',
        filename: `${asset.publicId.split('/').pop()}.${target.format}`,
        project,
        asset,
        kind: 'derivative',
        cache: 'hit',
      });
    }
    const lock = `cm:mediajob:${asset.id}:${asset.version}:${createHash('sha1').update(canonical).digest('hex')}`;
    let jobId = await this.redis.client.get(lock);
    if (!jobId) {
      const queue = asset.category === 'VIDEO' ? QUEUES.video : QUEUES.audio;
      const job = await this.queues.enqueue(queue, asset.category === 'VIDEO' ? 'video.transcode' : 'audio.convert', { assetId: asset.id, version: asset.version, transformation: parsed.transformation, canonical, format: target.format }, { projectId: project.id, assetId: asset.id });
      jobId = job.id;
      await this.redis.client.set(lock, jobId, 'EX', 3600, 'NX');
    }
    res.status(202).set({ 'Cache-Control': 'no-store', 'Retry-After': '10' }).json({ status: 'processing', message: 'The requested rendition is being generated. Retry shortly.', jobId });
  }

  // ---------------------------------------------------------------------------------------------
  // HLS
  // ---------------------------------------------------------------------------------------------

  private hlsAuth(asset: Asset, project: Project, exp?: number): string {
    if (asset.access === 'PUBLIC') return 'p';
    const expiresAt = exp ?? Math.floor(Date.now() / 1000) + 3600;
    return `${expiresAt}.${this.signing.signPlatform(project.id, project.signingKeyVersion, `hls:${asset.id}:${asset.version}`, expiresAt)}`;
  }

  private async handleHlsMaster(req: Request, res: Response, project: CachedProject, asset: Asset, exp?: number): Promise<void> {
    const hls = await this.prisma.derivative.findFirst({ where: { assetId: asset.id, version: asset.version, kind: 'HLS' }, orderBy: { createdAt: 'desc' } });
    if (!hls) {
      const lock = `cm:hlsjob:${asset.id}:${asset.version}`;
      let jobId = await this.redis.client.get(lock);
      if (!jobId) {
        const job = await this.queues.enqueue(QUEUES.video, 'video.hls', { assetId: asset.id, version: asset.version }, { projectId: project.id, assetId: asset.id });
        jobId = job.id;
        await this.redis.client.set(lock, jobId, 'EX', 3600, 'NX');
      }
      res.status(202).set({ 'Cache-Control': 'no-store', 'Retry-After': '15' }).json({ status: 'processing', message: 'The HLS stream is being generated. Retry shortly.', jobId });
      return;
    }
    const master = (await this.derivatives.readObject(`${hls.objectKey}master.m3u8`, 1024 * 1024)).toString('utf8');
    const base = `/_hls/${asset.id}/v${asset.version}/${this.hlsAuth(asset, project, exp)}/`;
    const rewritten = master
      .split('\n')
      .map((line) => (line && !line.startsWith('#') && /^[a-z0-9_]+\/[A-Za-z0-9_.-]+$/.test(line.trim()) ? base + line.trim() : line))
      .join('\n');
    const body = Buffer.from(rewritten);
    res.status(200).set({
      'Content-Type': HLS_MIME.m3u8,
      'Cache-Control': asset.access === 'PUBLIC' ? 'public, max-age=60' : 'private, no-store',
      'Content-Length': String(body.length),
      'X-Content-Type-Options': 'nosniff',
    });
    this.applyCors(req, res, project);
    if (req.method === 'HEAD') res.end();
    else res.end(body);
    void this.usage.increment(project.id, { requests: 1, bandwidthBytes: body.length }).catch(() => undefined);
  }

  private async handleHlsSegment(req: Request, res: Response): Promise<void> {
    const m = /^\/_hls\/([0-9a-f-]{36})\/v(\d+)\/(p|\d+\.[A-Za-z0-9_-]+)\/([a-z0-9_]+\/[A-Za-z0-9_.-]+)$/.exec(req.path);
    if (!m) throw new NotFoundException();
    const [, assetId, versionText, auth, file] = m;
    const asset = await this.prisma.asset.findUnique({ where: { id: assetId } });
    if (!asset || asset.deletedAt || asset.status !== 'READY' || asset.version !== Number(versionText)) throw new NotFoundException();
    const project = await this.projectBy('cloudName', (await this.prisma.project.findUniqueOrThrow({ where: { id: asset.projectId }, select: { cloudName: true } })).cloudName);
    if (!project || project.suspendedAt || project.orgSuspended) throw new NotFoundException();
    if (auth === 'p') {
      if (asset.access !== 'PUBLIC') throw new NotFoundException();
    } else {
      const [expText, sig] = auth!.split('.');
      const exp = Number(expText);
      if (!(exp > Date.now() / 1000) || !this.signing.verifyPlatform(project.id, project.signingKeyVersion, `hls:${asset.id}:${asset.version}`, exp, sig!)) throw new NotFoundException();
    }
    this.applyCors(req, res, project);
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    const hls = await this.prisma.derivative.findFirst({ where: { assetId: asset.id, version: asset.version, kind: 'HLS' } });
    if (!hls) throw new NotFoundException();
    const key = `${hls.objectKey}${file}`;
    const head = await this.storage.driver.head(key);
    if (!head) throw new NotFoundException();
    const ext = file!.split('.').pop()!;
    return this.serve(req, res, {
      key,
      size: head.size,
      mime: HLS_MIME[ext] ?? 'application/octet-stream',
      etag: `"h${sha256(key).slice(0, 24)}"`,
      lastModified: head.lastModified ?? hls.createdAt,
      cacheControl: asset.access === 'PUBLIC' ? 'public, max-age=31536000, immutable' : 'private, max-age=3600',
      disposition: 'inline',
      filename: file!.split('/').pop()!,
      project,
      asset,
      kind: 'hls',
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Share links
  // ---------------------------------------------------------------------------------------------

  private async handleShare(req: Request, res: Response): Promise<void> {
    const m = /^\/s\/([A-Za-z0-9_-]{20,64})(\/download)?$/.exec(req.path);
    if (!m) throw new NotFoundException();
    const rate = await this.limiter.consume('share', req.ip ?? 'unknown', 300, 60);
    if (!rate.allowed) throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
    const link = await this.prisma.shareLink.findUnique({ where: { tokenHash: sha256(m[1]!) }, include: { asset: true, project: { include: { organization: { select: { suspendedAt: true } } } } } });
    const now = new Date();
    if (!link || link.revokedAt || (link.expiresAt && link.expiresAt < now) || link.asset.deletedAt || link.asset.status !== 'READY' || link.project.deletedAt) throw new NotFoundException('This link is invalid or has expired');
    if (link.project.suspendedAt || link.project.organization.suspendedAt) throw new ForbiddenException('This project is suspended');
    if (link.maxDownloads !== null && link.downloadCount >= link.maxDownloads) throw new HttpException('This link has reached its download limit', HttpStatus.GONE);
    const wantsDownload = !!m[2];
    if (wantsDownload && !link.allowDownload) throw new ForbiddenException('Downloads are disabled for this link');
    if (link.passwordHash) {
      const password = req.header('x-share-password') ?? (typeof req.query.p === 'string' ? req.query.p : undefined);
      const ok = password ? await verifyPassword(link.passwordHash, password) : false;
      if (!ok) {
        const pwRate = await this.limiter.consume('share-pw', `${link.id}:${req.ip}`, 10, 900);
        if (!pwRate.allowed) throw new HttpException('Too many password attempts', HttpStatus.TOO_MANY_REQUESTS);
        res.status(401).set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" }).send(
          `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Protected file</title><body style="font-family:system-ui;display:grid;place-items:center;min-height:100vh;margin:0;background:#f8fafc"><form method="get" style="background:#fff;padding:28px;border:1px solid #e2e8f0;border-radius:12px;min-width:280px"><h1 style="font-size:18px;margin:0 0 12px">This file is password protected</h1>${password ? '<p style="color:#b91c1c;margin:0 0 10px">Incorrect password.</p>' : ''}<input type="password" name="p" required autofocus style="width:100%;padding:10px;border:1px solid #cbd5e1;border-radius:8px;box-sizing:border-box"><button style="margin-top:12px;width:100%;padding:10px;background:#4f46e5;color:#fff;border:0;border-radius:8px;font-weight:600">Open</button></form></body>`,
        );
        return;
      }
    }
    const project = { ...link.project, orgSuspended: false } as unknown as CachedProject;
    const asset = link.asset;
    const isFirstByte = !req.headers.range || /^bytes=0-/.test(String(req.headers.range));
    if (req.method === 'GET' && isFirstByte) {
      const claimed = await this.prisma.shareLink.updateMany({
        where: { id: link.id, ...(link.maxDownloads !== null ? { downloadCount: { lt: link.maxDownloads } } : {}) },
        data: { downloadCount: { increment: 1 }, lastAccessedAt: now },
      });
      if (claimed.count === 0) throw new HttpException('This link has reached its download limit', HttpStatus.GONE);
    }
    const info = formatInfo(asset.format);
    return this.serve(req, res, {
      key: asset.objectKey,
      size: Number(asset.size),
      mime: asset.mime,
      etag: `"${asset.sha256.slice(0, 32)}"`,
      lastModified: asset.updatedAt,
      cacheControl: 'private, no-store',
      disposition: wantsDownload || !info?.inline ? 'attachment' : 'inline',
      filename: asset.filename,
      project,
      asset,
      kind: 'original',
    });
  }
}
