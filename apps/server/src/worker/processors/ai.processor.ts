import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { credentials, loadPackageDefinition, Client, Metadata, ServiceError } from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { protoPath } from '../../common/proto';
import { StorageService } from '../../modules/storage/storage.service';
import { DerivedAssets } from '../derived-assets';
import { AssetPresenter } from '../../modules/assets/asset-presenter';
import { JobContext, PermanentJobError } from '../job-types';
import type { Prisma } from '../../generated/prisma/client';

interface AnalyzeResponse {
  tags: { name: string; score: number }[];
  caption: string;
  ocrText: string;
  objects: { label: string; score: number; x: number; y: number; width: number; height: number }[];
  moderation?: { flagged: boolean; labels: { name: string; score: number }[] };
  embedding: number[];
  quality?: { score: number; sharpness: number; brightness: number; contrast: number; noise: number; issues: string[] };
  smartCrop?: { x: number; y: number; width: number; height: number };
  perceptualHash: string;
  errors: Record<string, string>;
}

type AiClient = Client & {
  Analyze(req: unknown, meta: Metadata, opts: { deadline: Date }, cb: (err: ServiceError | null, res: AnalyzeResponse) => void): void;
  RemoveBackground(req: unknown, meta: Metadata, opts: { deadline: Date }, cb: (err: ServiceError | null, res: { output: { key: string }; size: number; width: number; height: number }) => void): void;
  GetCapabilities(req: unknown, meta: Metadata, opts: { deadline: Date }, cb: (err: ServiceError | null, res: { capabilities: { name: string; enabled: boolean; model: string; device: string }[]; version: string }) => void): void;
};

export const AI_OPERATIONS = ['tag', 'caption', 'ocr', 'detect', 'moderate', 'embed', 'quality', 'smart_crop'] as const;

/** Lazily-created gRPC client for cloudmedia.ai.v1.AiService. */
export function createAiClient(address: string): AiClient {
  const definition = loadSync(protoPath('cloudmedia/ai/v1/ai.proto'), { keepCase: false, longs: Number, enums: String, defaults: true, oneofs: true });
  const pkg = loadPackageDefinition(definition) as unknown as { cloudmedia: { ai: { v1: { AiService: new (addr: string, creds: ReturnType<typeof credentials.createInsecure>, opts?: object) => AiClient } } } };
  return new pkg.cloudmedia.ai.v1.AiService(address, credentials.createInsecure(), { 'grpc.max_receive_message_length': 16 * 1024 * 1024 });
}

export function callAi<T>(client: AiClient, method: 'Analyze' | 'RemoveBackground' | 'GetCapabilities', request: unknown, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    (client[method] as (r: unknown, m: Metadata, o: { deadline: Date }, cb: (e: ServiceError | null, res: T) => void) => void).call(client, request, new Metadata(), { deadline: new Date(Date.now() + timeoutMs) }, (err, res) =>
      err ? reject(err) : resolve(res),
    );
  });
}

@Injectable()
export class AiProcessor implements OnModuleDestroy {
  private readonly logger = new Logger(AiProcessor.name);
  private client?: AiClient;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly derivedAssets: DerivedAssets,
    private readonly presenter: AssetPresenter,
  ) {}

  private ai(): AiClient {
    if (!this.config.AI_ENABLED) throw new PermanentJobError('AI features are disabled on this platform (AI_ENABLED=false)');
    this.client ??= createAiClient(this.config.AI_GRPC_URL);
    return this.client;
  }

  private async objectRef(objectKey: string) {
    return {
      bucket: this.config.S3_BUCKET,
      key: objectKey,
      localPath: this.storage.driver.name === 'filesystem' ? await this.storage.driver.readableLocation(objectKey) : '',
    };
  }

  async analyze(data: Record<string, unknown>, ctx: JobContext) {
    const asset = await this.prisma.asset.findUnique({ where: { id: String(data.assetId) } });
    if (!asset || asset.deletedAt || asset.status !== 'READY') throw new PermanentJobError('Asset is not available');
    if (asset.category !== 'IMAGE') throw new PermanentJobError('AI analysis supports images only');
    const operations = (Array.isArray(data.operations) ? (data.operations as string[]) : ['tag', 'caption', 'embed']).filter((o) => (AI_OPERATIONS as readonly string[]).includes(o));
    if (operations.length === 0) throw new PermanentJobError('No valid AI operations requested');
    // HEIC/BMP: analyse the normalised PNG the image processor produced.
    const normalized = ['heic', 'bmp'].includes(asset.format)
      ? await this.prisma.derivative.findUnique({ where: { assetId_version_kind_transformation: { assetId: asset.id, version: asset.version, kind: 'PREVIEW', transformation: 'normalized' } } })
      : null;
    await ctx.progress(10);
    let res: AnalyzeResponse;
    try {
      res = await callAi<AnalyzeResponse>(this.ai(), 'Analyze', { image: await this.objectRef(normalized?.objectKey ?? asset.objectKey), operations, candidateLabels: [], maxTags: 15 }, 180_000);
    } catch (err) {
      const e = err as ServiceError;
      if (e.code === 14) throw new Error('AI service unavailable');
      if (e.code === 3) throw new PermanentJobError(e.details || e.message);
      throw err;
    }
    await ctx.progress(80);
    const data_: Prisma.AssetUpdateInput = {};
    if (res.tags?.length) data_.aiTags = [...new Set(res.tags.filter((t) => t.score >= 0.15).map((t) => t.name.toLowerCase().slice(0, 64)))].slice(0, 20);
    if (res.caption && !asset.altText) data_.altText = res.caption.slice(0, 1000);
    if (res.ocrText) data_.ocrText = res.ocrText.slice(0, 100_000);
    if (res.moderation && operations.includes('moderate')) {
      data_.moderationStatus = res.moderation.flagged ? 'flagged' : 'approved';
      data_.moderationLabels = res.moderation.labels as unknown as Prisma.InputJsonValue;
    }
    if (res.perceptualHash) data_.phash = res.perceptualHash;
    data_.metadata = {
      ...(asset.metadata as object),
      ai: { caption: res.caption || undefined, objects: res.objects?.length ? res.objects : undefined, quality: res.quality, smartCrop: res.smartCrop, tags: res.tags, analyzedAt: new Date().toISOString(), errors: res.errors },
    } as Prisma.InputJsonValue;
    await this.prisma.asset.update({ where: { id: asset.id }, data: data_ });
    if (res.embedding?.length === 512) {
      const vector = `[${res.embedding.map((v) => Number(v).toFixed(6)).join(',')}]`;
      await this.prisma.$executeRaw`UPDATE "Asset" SET embedding = ${vector}::vector WHERE id = ${asset.id}::uuid`;
    }
    if (res.moderation?.flagged && asset.access === 'PUBLIC') {
      // Flagged content is unpublished automatically; an editor can review and republish.
      await this.prisma.asset.update({ where: { id: asset.id }, data: { access: 'PRIVATE' } });
    }
    const label = (l: { name: string; score: number }) => ({ label: l.name, confidence: Math.round(l.score * 1000) / 1000 });
    return {
      tags: operations.includes('tag') ? (res.tags ?? []).map(label) : undefined,
      caption: res.caption || undefined,
      ocr: operations.includes('ocr') ? { text: res.ocrText ?? '', language: null } : undefined,
      moderation: res.moderation && operations.includes('moderate') ? { status: res.moderation.flagged ? 'flagged' : 'approved', labels: res.moderation.labels.map(label) } : undefined,
      quality: res.quality ? { score: res.quality.score, sharpness: res.quality.sharpness, exposure: res.quality.brightness, noise: res.quality.noise, issues: res.quality.issues } : undefined,
      detections: operations.includes('detect') ? (res.objects ?? []).map((o) => ({ label: o.label, confidence: Math.round(o.score * 1000) / 1000, box: { x: o.x, y: o.y, width: o.width, height: o.height } })) : undefined,
      smartCrop: res.smartCrop,
      embed: res.embedding?.length === 512 ? { dimensions: 512 } : undefined,
      errors: res.errors && Object.keys(res.errors).length ? res.errors : undefined,
    };
  }

  async removeBackground(data: Record<string, unknown>) {
    const asset = await this.prisma.asset.findUnique({ where: { id: String(data.assetId) } });
    if (!asset || asset.deletedAt || asset.status !== 'READY' || asset.category !== 'IMAGE') throw new PermanentJobError('A ready image is required');
    const tempKey = `tmp/ai/${asset.id}-${Date.now()}.png`;
    const out = await callAi<{ output: { key: string }; size: number; width: number; height: number }>(
      this.ai(),
      'RemoveBackground',
      { image: await this.objectRef(asset.objectKey), output: { bucket: this.config.S3_BUCKET, key: tempKey, localPath: '' } },
      300_000,
    );
    const object = await this.storage.driver.get(out.output.key || tempKey);
    const png = Buffer.concat(await object.body.toArray());
    await this.storage.driver.delete(out.output.key || tempKey).catch(() => undefined);
    const created = await this.derivedAssets.create(asset, png, 'png', 'nobg', { width: out.width, height: out.height });
    const project = await this.prisma.project.findUniqueOrThrow({ where: { id: asset.projectId } });
    const url = created.access === 'PUBLIC' ? this.presenter.deliveryUrl(project, created) : null;
    return { removeBackground: { assetId: created.id, publicId: created.publicId, url }, width: out.width, height: out.height, size: png.length };
  }

  onModuleDestroy(): void {
    this.client?.close();
  }
}
