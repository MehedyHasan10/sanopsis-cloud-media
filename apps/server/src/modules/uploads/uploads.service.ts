import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { createHash, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { AssetDto, extensionOf, formatForExtension, FormatInfo, isTransformationSegment, QUEUES, REDIS_KEYS, slugifyFilename, UploadSessionDto, validatePublicId } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { AuditService } from '../../common/audit.service';
import { SettingsService } from '../../common/settings.service';
import { QueueService } from '../../common/queue.service';
import { UsageCounterService } from '../../common/usage-counter';
import { MetricsService } from '../../common/metrics.service';
import { uuidv7 } from '../../common/uuid';
import { AccessService } from '../access/access.service';
import { StorageService } from '../storage/storage.service';
import { FoldersService, folderToPublicIdPrefix, normalizeFolderPath } from '../folders/folders.service';
import { AssetPresenter, ASSET_INCLUDE } from '../assets/asset-presenter';
import { detectFromBuffer, inspectFile, InspectionResult } from '../media/inspect';
import type { Principal } from '../auth/principal';
import type { Asset, AssetAccess, Prisma, Project, UploadPreset } from '../../generated/prisma/client';

export interface UploadOptions {
  folder?: string;
  publicId?: string;
  access?: AssetAccess;
  tags?: string[];
  title?: string;
  description?: string;
  altText?: string;
  uploadPreset?: string;
  overwrite?: boolean;
  useFilename?: boolean;
  uniqueFilename?: boolean;
  eager?: string[];
  wait?: boolean;
}

export interface StagedFile {
  path: string;
  filename: string;
  size: number;
  sha256: string;
}

export type UploadOutcome = 'created' | 'replaced' | 'duplicate';

export interface UploadResult {
  outcome: UploadOutcome;
  asset: AssetDto;
  ready: boolean;
}

const ACCESS_VALUES = new Set(['PUBLIC', 'SIGNED', 'PRIVATE']);
const MIN_PART = 5 * 1024 * 1024;
const MAX_PART = 100 * 1024 * 1024;
const DEFAULT_PART = 16 * 1024 * 1024;

function principalUserId(principal: Principal): string | null {
  if (principal.kind === 'user') return principal.userId;
  if (principal.kind === 'uploadToken') return principal.issuedBy.userId ?? null;
  return null;
}

function principalApiKeyId(principal: Principal): string | null {
  if (principal.kind === 'apiKey') return principal.apiKeyId;
  if (principal.kind === 'uploadToken') return principal.issuedBy.apiKeyId ?? null;
  return null;
}

export function sanitizeTags(tags: string[] | undefined): string[] {
  if (!tags) return [];
  const clean = [...new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean))];
  for (const tag of clean) {
    if (tag.length > 64 || !/^[\p{L}\p{N}_ .:-]+$/u.test(tag)) throw new BadRequestException(`Invalid tag "${tag}"`);
  }
  if (clean.length > 50) throw new BadRequestException('At most 50 tags per asset');
  return clean;
}

function optionalText(value: string | undefined, max: number, label: string): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed.length > max) throw new BadRequestException(`${label} must be at most ${max} characters`);
  return trimmed || undefined;
}

/**
 * The upload pipeline (docs/ARCHITECTURE.md §7): authorise → validate content → enforce quotas →
 * store → register asset → queue malware scan (and wait briefly so typical uploads return READY).
 */
@Injectable()
export class UploadsService {
  private readonly logger = new Logger(UploadsService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly queues: QueueService,
    private readonly usage: UsageCounterService,
    private readonly metrics: MetricsService,
    private readonly storage: StorageService,
    private readonly folders: FoldersService,
    private readonly presenter: AssetPresenter,
    private readonly redis: RedisService,
  ) {}

  // ---------------------------------------------------------------------------------------------
  // Policy resolution shared by direct and resumable uploads
  // ---------------------------------------------------------------------------------------------

  private async resolvePolicy(principal: Principal, projectIdInput: string | undefined, options: UploadOptions) {
    const projectId = this.access.resolveProjectId(principal, projectIdInput);
    const { project } = await this.access.project(principal, projectId, 'upload');
    if (!(await this.settings.isEnabled('uploads'))) throw new ServiceUnavailableException('Uploads are temporarily disabled by the administrator');

    const presetName = options.uploadPreset ?? (principal.kind === 'uploadToken' ? principal.constraints.preset : undefined);
    let preset: UploadPreset | null = null;
    if (presetName) {
      preset = await this.prisma.uploadPreset.findUnique({ where: { projectId_name: { projectId, name: presetName } } });
      if (!preset) throw new BadRequestException(`Upload preset "${presetName}" does not exist`);
    }

    const merged: UploadOptions = {
      ...options,
      folder: options.folder ?? preset?.folder ?? undefined,
      access: options.access ?? preset?.access ?? undefined,
      tags: [...(preset?.tags ?? []), ...(options.tags ?? [])],
      useFilename: options.useFilename ?? preset?.useFilename ?? true,
      uniqueFilename: options.uniqueFilename ?? preset?.uniqueFilename ?? true,
      overwrite: options.overwrite ?? preset?.overwrite ?? false,
      eager: [...(preset?.eagerTransformations ?? []), ...(options.eager ?? [])],
    };
    let maxBytes = Math.min(Number(project.maxFileSizeBytes), this.config.MAX_UPLOAD_BYTES, preset?.maxFileSizeBytes ? Number(preset.maxFileSizeBytes) : Infinity);
    const formatLists: string[][] = [];
    if (project.allowedFormats.length) formatLists.push(project.allowedFormats);
    if (preset?.allowedFormats.length) formatLists.push(preset.allowedFormats);

    // Upload tokens pin options chosen by the issuing server; the client cannot override them.
    if (principal.kind === 'uploadToken') {
      const c = principal.constraints;
      if (c.folder !== undefined) merged.folder = c.folder;
      if (c.publicId !== undefined) merged.publicId = c.publicId;
      if (c.access !== undefined) merged.access = c.access;
      if (c.tags?.length) merged.tags = [...(merged.tags ?? []), ...c.tags];
      if (c.maxBytes) maxBytes = Math.min(maxBytes, c.maxBytes);
      if (c.allowedFormats?.length) formatLists.push(c.allowedFormats);
      if (!c.publicId) merged.overwrite = false;
    }
    if (merged.access && !ACCESS_VALUES.has(merged.access)) throw new BadRequestException('access must be PUBLIC, SIGNED or PRIVATE');
    merged.tags = sanitizeTags(merged.tags);
    merged.title = optionalText(merged.title, 300, 'title');
    merged.description = optionalText(merged.description, 5000, 'description');
    merged.altText = optionalText(merged.altText, 1000, 'altText');
    if ((merged.eager?.length ?? 0) > 10) throw new BadRequestException('At most 10 eager transformations');
    return { project, preset, options: merged, maxBytes, formatLists, disabledFormats: await this.settings.disabledFormats() };
  }

  private assertFormatAllowed(format: FormatInfo, formatLists: string[][], disabled: string[]): void {
    if (disabled.includes(format.format)) throw new HttpException(`.${format.format} uploads are disabled on this platform`, HttpStatus.UNSUPPORTED_MEDIA_TYPE);
    for (const list of formatLists) {
      const allowed = list.some((f) => f === format.format || format.extensions.includes(f));
      if (!allowed) throw new HttpException(`.${format.format} files are not allowed here (allowed: ${list.join(', ')})`, HttpStatus.UNSUPPORTED_MEDIA_TYPE);
    }
  }

  /** Chooses the public id, honouring explicit ids, folders, filename and uniqueness options. */
  private async allocatePublicId(project: Project, filename: string, options: UploadOptions, prefix: string | null): Promise<{ publicId: string; existing: Asset | null }> {
    const folderPrefix = folderToPublicIdPrefix(normalizeFolderPath(options.folder));
    const join = (id: string) => [folderPrefix, prefix ?? '', id].filter(Boolean).join('/').replace(/\/+/g, '/');
    if (options.publicId) {
      const raw = options.publicId.replace(/^\/+|\/+$/g, '');
      const publicId = raw.includes('/') ? raw : join(raw);
      const error = validatePublicId(publicId);
      if (error) throw new BadRequestException(error);
      const existing = await this.prisma.asset.findFirst({ where: { projectId: project.id, publicId, deletedAt: null } });
      if (existing && !options.overwrite) throw new ConflictException({ message: `Public id "${publicId}" already exists. Pass overwrite=true to replace it.`, details: { existingAssetId: existing.id } });
      return { publicId, existing };
    }
    const base = options.useFilename !== false ? slugifyFilename(filename) : randomBytes(9).toString('base64url').replace(/[-_]/g, 'x');
    for (let attempt = 0; attempt < 6; attempt++) {
      // "-" (not "_") keeps short names like "x" from becoming transformation-like ("x_1a2b3c").
      const suffix = options.uniqueFilename !== false && (options.useFilename !== false || attempt > 0) ? `-${randomBytes(4).toString('hex').slice(0, 6)}` : '';
      let leaf = `${base}${attempt === 0 && options.uniqueFilename === false ? '' : suffix}`;
      if (isTransformationSegment(leaf) || /^v\d+$/.test(leaf)) leaf = `file_${leaf}`;
      const publicId = join(leaf);
      const error = validatePublicId(publicId);
      if (error) throw new BadRequestException(error);
      const existing = await this.prisma.asset.findFirst({ where: { projectId: project.id, publicId, deletedAt: null } });
      if (!existing) return { publicId, existing: null };
      if (options.overwrite) return { publicId, existing };
      if (options.uniqueFilename === false && attempt === 0) {
        throw new ConflictException({ message: `Public id "${publicId}" already exists. Pass overwrite=true or uniqueFilename=true.`, details: { existingAssetId: existing.id } });
      }
    }
    throw new ConflictException('Could not allocate a unique public id');
  }

  // ---------------------------------------------------------------------------------------------
  // Direct uploads
  // ---------------------------------------------------------------------------------------------

  async ingest(principal: Principal, projectIdInput: string | undefined, file: StagedFile, rawOptions: UploadOptions): Promise<UploadResult> {
    const startedProject = projectIdInput ?? (principal.kind !== 'user' ? principal.projectId : undefined);
    try {
      const result = await this.ingestInner(principal, projectIdInput, file, rawOptions);
      this.metrics.uploads.labels(result.outcome).inc();
      return result;
    } catch (err) {
      this.metrics.uploads.labels('failed').inc();
      if (startedProject && /^[0-9a-f-]{36}$/i.test(startedProject)) await this.usage.increment(startedProject, { failedUploads: 1 }).catch(() => undefined);
      throw err;
    }
  }

  private async ingestInner(principal: Principal, projectIdInput: string | undefined, file: StagedFile, rawOptions: UploadOptions): Promise<UploadResult> {
    const { project, preset, options, maxBytes, formatLists, disabledFormats } = await this.resolvePolicy(principal, projectIdInput, rawOptions);
    if (file.size > maxBytes) throw new HttpException({ message: `File is larger than the ${maxBytes} byte limit`, details: { maxBytes } }, HttpStatus.PAYLOAD_TOO_LARGE);
    const inspection = await inspectFile(file.path, file.filename, this.config.IMAGE_MAX_INPUT_PIXELS);
    this.assertFormatAllowed(inspection.format, formatLists, disabledFormats);

    if (project.duplicatePolicy !== 'ALLOW') {
      const duplicate = await this.prisma.asset.findFirst({ where: { projectId: project.id, sha256: file.sha256, deletedAt: null, status: { not: 'QUARANTINED' } }, include: ASSET_INCLUDE });
      if (duplicate && project.duplicatePolicy === 'REJECT') {
        throw new ConflictException({ message: 'An identical file already exists in this project', details: { existingAssetId: duplicate.id, publicId: duplicate.publicId } });
      }
      if (duplicate) {
        return { outcome: 'duplicate', asset: (await this.presenter.toDtos(project, [duplicate], principalUserId(principal) ?? undefined))[0]!, ready: duplicate.status === 'READY' };
      }
    }

    const { publicId, existing } = await this.allocatePublicId(project, file.filename, options, preset?.publicIdPrefix ?? null);
    if (existing) return this.replace(principal, existing, file, inspection, options, 'Overwritten by upload');

    await this.storage.assertCapacity(file.size);
    await this.storage.reserveProjectBytes(project.id, file.size);
    const assetId = uuidv7();
    const objectKey = this.storage.originalKey(project.id, assetId, 1);
    let stored = false;
    try {
      await this.storage.driver.put(objectKey, createReadStream(file.path), { contentType: inspection.format.mime, contentLength: file.size });
      stored = true;
      const folder = await this.folders.ensurePath(project.id, options.folder);
      const filename = this.displayName(file.filename, inspection);
      const asset = await this.prisma.$transaction(async (tx) => {
        const created = await tx.asset.create({
          data: {
            id: assetId,
            projectId: project.id,
            folderId: folder?.id ?? null,
            publicId,
            filename,
            originalFilename: file.filename.slice(0, 255),
            extension: inspection.extension,
            format: inspection.format.format,
            mime: inspection.format.mime,
            category: inspection.format.category,
            size: BigInt(file.size),
            sha256: file.sha256,
            width: inspection.width,
            height: inspection.height,
            pages: inspection.pages && inspection.pages > 1 ? inspection.pages : null,
            metadata: inspection.metadata as Prisma.InputJsonValue,
            status: this.config.MALWARE_SCAN === 'enabled' ? 'SCANNING' : 'READY',
            access: options.access ?? project.defaultAccess,
            publishedAt: (options.access ?? project.defaultAccess) === 'PUBLIC' ? new Date() : null,
            objectKey,
            tags: options.tags ?? [],
            title: options.title,
            description: options.description,
            altText: options.altText,
            uploadedById: principalUserId(principal),
            apiKeyId: principalApiKeyId(principal),
          },
          include: ASSET_INCLUDE,
        });
        await tx.assetVersion.create({
          data: { assetId, version: 1, objectKey, filename, size: BigInt(file.size), sha256: file.sha256, mime: inspection.format.mime, format: inspection.format.format, width: inspection.width, height: inspection.height, createdById: principalUserId(principal) },
        });
        return created;
      });
      await this.usage.increment(project.id, { uploads: 1, uploadBytes: file.size });
      await this.audit.record({ category: 'DATA', action: 'asset.uploaded', organizationId: project.organizationId, projectId: project.id, targetType: 'asset', targetId: assetId, metadata: { publicId, size: file.size, format: inspection.format.format } });
      const job = await this.startPipeline(asset, options.eager ?? [], preset);
      const final = options.wait !== false && job ? await this.awaitReady(asset.id, job.id) : asset;
      return { outcome: 'created', asset: (await this.presenter.toDtos(project, [final], principalUserId(principal) ?? undefined))[0]!, ready: final.status === 'READY' };
    } catch (err) {
      await this.storage.releaseProjectBytes(project.id, file.size);
      if (stored) await this.storage.driver.delete(objectKey).catch(() => undefined);
      throw err;
    }
  }

  private displayName(original: string, inspection: InspectionResult): string {
    // eslint-disable-next-line no-control-regex -- deliberately rejects control characters
    const base = original.split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200) || 'file';
    const ext = extensionOf(base);
    return ext && formatForExtension(ext)?.format === inspection.format.format ? base : `${base.replace(/\.[^.]*$/, '') || 'file'}.${inspection.extension}`;
  }

  /** Queues scanning (or processing directly when scanning is disabled for local development). */
  private async startPipeline(asset: Asset, eager: string[], preset: UploadPreset | null) {
    const params = { assetId: asset.id, version: asset.version, eager, aiTagging: !!preset?.aiTagging, moderation: !!preset?.moderation, incomingTransformation: preset?.incomingTransformation ?? null };
    if (this.config.MALWARE_SCAN === 'enabled') {
      return this.queues.enqueue(QUEUES.scan, 'scan', params, { projectId: asset.projectId, assetId: asset.id, createdById: asset.uploadedById, priority: 1 });
    }
    const queue = this.processingQueue(asset);
    await this.queues.enqueue(queue, `${queue}.process`, params, { projectId: asset.projectId, assetId: asset.id });
    return null;
  }

  processingQueue(asset: Pick<Asset, 'category'>): 'image' | 'video' | 'audio' | 'document' {
    switch (asset.category) {
      case 'IMAGE':
        return 'image';
      case 'VIDEO':
        return 'video';
      case 'AUDIO':
        return 'audio';
      default:
        return 'document';
    }
  }

  private async awaitReady(assetId: string, jobId: string) {
    await this.queues.waitFor(jobId, this.config.UPLOAD_SYNC_WAIT_MS);
    return this.prisma.asset.findUniqueOrThrow({ where: { id: assetId }, include: ASSET_INCLUDE });
  }

  // ---------------------------------------------------------------------------------------------
  // Replace content (new version) — used by overwrite uploads and PUT /assets/:id/file
  // ---------------------------------------------------------------------------------------------

  async replace(principal: Principal, asset: Asset, file: StagedFile, inspection: InspectionResult | null, options: UploadOptions, comment?: string): Promise<UploadResult> {
    const { project } = await this.access.project(principal, asset.projectId, 'assets:write');
    const info = inspection ?? (await inspectFile(file.path, file.filename, this.config.IMAGE_MAX_INPUT_PIXELS));
    if (info.format.category !== asset.category) {
      throw new BadRequestException(`A ${asset.category.toLowerCase()} asset can only be replaced with another ${asset.category.toLowerCase()} file`);
    }
    if (file.size > Math.min(Number(project.maxFileSizeBytes), this.config.MAX_UPLOAD_BYTES)) throw new HttpException('File is larger than the project limit', HttpStatus.PAYLOAD_TOO_LARGE);
    await this.storage.assertCapacity(file.size);
    await this.storage.reserveProjectBytes(project.id, file.size);
    const version = asset.version + 1;
    const objectKey = this.storage.originalKey(project.id, asset.id, version);
    let stored = false;
    try {
      await this.storage.driver.put(objectKey, createReadStream(file.path), { contentType: info.format.mime, contentLength: file.size });
      stored = true;
      const filename = this.displayName(file.filename, info);
      const updated = await this.prisma.$transaction(async (tx) => {
        await tx.assetVersion.create({
          data: { assetId: asset.id, version, objectKey, filename, size: BigInt(file.size), sha256: file.sha256, mime: info.format.mime, format: info.format.format, width: info.width, height: info.height, comment: comment?.slice(0, 500), createdById: principalUserId(principal) },
        });
        return tx.asset.update({
          where: { id: asset.id },
          data: {
            version,
            objectKey,
            filename,
            extension: info.extension,
            format: info.format.format,
            mime: info.format.mime,
            size: BigInt(file.size),
            sha256: file.sha256,
            width: info.width ?? null,
            height: info.height ?? null,
            pages: info.pages && info.pages > 1 ? info.pages : null,
            duration: null,
            frameRate: null,
            bitrate: null,
            videoCodec: null,
            audioCodec: null,
            hasAudio: null,
            blurhash: null,
            dominantColor: null,
            phash: null,
            metadata: info.metadata as Prisma.InputJsonValue,
            status: this.config.MALWARE_SCAN === 'enabled' ? 'SCANNING' : 'READY',
            ...(options.tags?.length ? { tags: sanitizeTags([...asset.tags, ...options.tags]) } : {}),
          },
          include: ASSET_INCLUDE,
        });
      });
      await this.invalidateDerivatives(asset.id, project.id);
      await this.usage.increment(project.id, { uploads: 1, uploadBytes: file.size });
      await this.audit.record({ category: 'DATA', action: 'asset.replaced', organizationId: project.organizationId, projectId: project.id, targetType: 'asset', targetId: asset.id, metadata: { version, size: file.size } });
      const job = await this.startPipeline(updated, options.eager ?? [], null);
      const final = options.wait !== false && job ? await this.awaitReady(asset.id, job.id) : updated;
      return { outcome: 'replaced', asset: (await this.presenter.toDtos(project, [final], principalUserId(principal) ?? undefined))[0]!, ready: final.status === 'READY' };
    } catch (err) {
      await this.storage.releaseProjectBytes(project.id, file.size);
      if (stored) await this.storage.driver.delete(objectKey).catch(() => undefined);
      throw err;
    }
  }

  /** Removes cached derivatives (all versions) and tells delivery processes to drop caches. */
  async invalidateDerivatives(assetId: string, projectId: string): Promise<number> {
    const derivatives = await this.prisma.derivative.findMany({ where: { assetId }, select: { id: true, objectKey: true, kind: true } });
    const keys = derivatives.filter((d) => d.kind !== 'HLS').map((d) => d.objectKey);
    if (keys.length) await this.storage.driver.deleteMany(keys).catch((e) => this.logger.warn(`derivative purge: ${(e as Error).message}`));
    for (const hls of derivatives.filter((d) => d.kind === 'HLS')) await this.storage.driver.deletePrefix(hls.objectKey).catch(() => undefined);
    await this.prisma.derivative.deleteMany({ where: { assetId } });
    await this.queues.dispatch(QUEUES.maintenance, 'cdn.purge', { assetId, projectId }).catch(() => undefined);
    await this.redis.client.publish(REDIS_KEYS.invalidate, `asset:${assetId}`).catch(() => undefined);
    return derivatives.length;
  }

  // ---------------------------------------------------------------------------------------------
  // Resumable multipart sessions
  // ---------------------------------------------------------------------------------------------

  private async sessionDto(sessionId: string): Promise<UploadSessionDto> {
    const session = await this.prisma.uploadSession.findUniqueOrThrow({ where: { id: sessionId }, include: { parts: { select: { partNumber: true }, orderBy: { partNumber: 'asc' } } } });
    return {
      id: session.id,
      assetId: session.assetId,
      filename: session.filename,
      size: Number(session.size),
      partSize: session.partSize,
      totalParts: session.totalParts,
      uploadedParts: session.parts.map((p) => p.partNumber),
      status: session.status,
      expiresAt: session.expiresAt.toISOString(),
    };
  }

  async createSession(principal: Principal, projectIdInput: string | undefined, input: { filename: string; size: number; partSize?: number } & UploadOptions): Promise<UploadSessionDto> {
    const { project, preset, options, maxBytes, formatLists, disabledFormats } = await this.resolvePolicy(principal, projectIdInput, input);
    const filename = input.filename?.trim();
    if (!filename || filename.length > 255) throw new BadRequestException('filename is required (max 255 characters)');
    if (!Number.isSafeInteger(input.size) || input.size <= 0) throw new BadRequestException('size must be a positive integer');
    if (input.size > maxBytes) throw new HttpException({ message: `File is larger than the ${maxBytes} byte limit`, details: { maxBytes } }, HttpStatus.PAYLOAD_TOO_LARGE);
    const declared = formatForExtension(extensionOf(filename));
    if (!declared) throw new HttpException('The file extension is not supported', HttpStatus.UNSUPPORTED_MEDIA_TYPE);
    this.assertFormatAllowed(declared, formatLists, disabledFormats);
    const partSize = Math.min(MAX_PART, Math.max(MIN_PART, input.partSize ?? DEFAULT_PART, Math.ceil(input.size / 10_000)));
    const totalParts = Math.max(1, Math.ceil(input.size / partSize));
    // Validate the target public id now so the client learns about conflicts before uploading.
    await this.allocatePublicId(project, filename, { ...options, publicId: options.publicId }, preset?.publicIdPrefix ?? null);

    await this.storage.assertCapacity(input.size);
    await this.storage.reserveProjectBytes(project.id, input.size);
    const assetId = uuidv7();
    const objectKey = this.storage.originalKey(project.id, assetId, 1);
    try {
      const s3UploadId = await this.storage.driver.createMultipart(objectKey, declared.mime);
      const session = await this.prisma.uploadSession.create({
        data: {
          projectId: project.id,
          assetId,
          objectKey,
          s3UploadId,
          filename,
          size: BigInt(input.size),
          partSize,
          totalParts,
          params: { ...options, uploadPreset: preset?.name ?? null } as Prisma.InputJsonValue,
          reservedBytes: BigInt(input.size),
          createdById: principalUserId(principal),
          apiKeyId: principalApiKeyId(principal),
          expiresAt: new Date(Date.now() + 24 * 3600_000),
        },
      });
      return this.sessionDto(session.id);
    } catch (err) {
      await this.storage.releaseProjectBytes(project.id, input.size);
      throw err;
    }
  }

  private async ownedSession(principal: Principal, sessionId: string) {
    const session = await this.prisma.uploadSession.findUnique({ where: { id: sessionId } });
    if (!session) throw new NotFoundException('Upload session not found');
    await this.access.project(principal, session.projectId, 'upload');
    if (principal.kind === 'user' && session.createdById && session.createdById !== principal.userId && principal.platformRole !== 'SUPER_ADMIN') {
      throw new NotFoundException('Upload session not found');
    }
    return session;
  }

  async getSession(principal: Principal, sessionId: string): Promise<UploadSessionDto> {
    await this.ownedSession(principal, sessionId);
    return this.sessionDto(sessionId);
  }

  async uploadPart(principal: Principal, sessionId: string, partNumber: number, body: Readable, declaredSha256?: string): Promise<{ partNumber: number; etag: string; size: number }> {
    const session = await this.ownedSession(principal, sessionId);
    if (session.status !== 'ACTIVE' || session.expiresAt < new Date()) throw new BadRequestException('This upload session is no longer active');
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > session.totalParts) throw new BadRequestException(`partNumber must be 1-${session.totalParts}`);
    const expected = partNumber < session.totalParts ? session.partSize : Number(session.size) - session.partSize * (session.totalParts - 1);
    const chunks: Buffer[] = [];
    let received = 0;
    const hash = createHash('sha256');
    for await (const chunk of body) {
      const buf = chunk as Buffer;
      received += buf.length;
      if (received > expected) throw new HttpException(`Part ${partNumber} must be exactly ${expected} bytes`, HttpStatus.PAYLOAD_TOO_LARGE);
      hash.update(buf);
      chunks.push(buf);
    }
    if (received !== expected) throw new BadRequestException(`Part ${partNumber} must be exactly ${expected} bytes (received ${received})`);
    const sha256 = hash.digest('hex');
    if (declaredSha256 && declaredSha256.toLowerCase() !== sha256) throw new BadRequestException('Part checksum mismatch (X-Part-Sha256)');
    const etag = await this.storage.driver.uploadPart(session.objectKey, session.s3UploadId, partNumber, Buffer.concat(chunks, received));
    await this.prisma.uploadSessionPart.upsert({
      where: { sessionId_partNumber: { sessionId, partNumber } },
      create: { sessionId, partNumber, etag, size: received, sha256 },
      update: { etag, size: received, sha256 },
    });
    return { partNumber, etag, size: received };
  }

  async completeSession(principal: Principal, sessionId: string, wait = true): Promise<UploadResult> {
    const session = await this.ownedSession(principal, sessionId);
    if (session.status !== 'ACTIVE') throw new BadRequestException('This upload session is no longer active');
    const parts = await this.prisma.uploadSessionPart.findMany({ where: { sessionId }, orderBy: { partNumber: 'asc' } });
    const missing = Array.from({ length: session.totalParts }, (_, i) => i + 1).filter((n) => !parts.some((p) => p.partNumber === n));
    if (missing.length) throw new BadRequestException({ message: `Missing parts: ${missing.slice(0, 20).join(', ')}${missing.length > 20 ? '…' : ''}`, details: { missing } });
    const claimed = await this.prisma.uploadSession.updateMany({ where: { id: sessionId, status: 'ACTIVE' }, data: { status: 'COMPLETED' } });
    if (claimed.count !== 1) throw new ConflictException('This upload session is already being completed');

    const project = await this.prisma.project.findUniqueOrThrow({ where: { id: session.projectId } });
    const options = session.params as UploadOptions & { uploadPreset?: string | null };
    try {
      await this.storage.driver.completeMultipart(session.objectKey, session.s3UploadId, parts.map((p) => ({ partNumber: p.partNumber, etag: p.etag })));
      // Content verification. Images (and anything the head bytes cannot identify) are inspected
      // from a full temporary copy so dimensions and pixel limits are enforced; other large media
      // is identified from its head while the SHA-256 is streamed.
      const declared = formatForExtension(extensionOf(session.filename))!;
      const head = await this.storage.driver.get(session.objectKey, { start: 0, end: 65_535 });
      const headFormat = await detectFromBuffer(Buffer.concat(await head.body.toArray()), session.filename);
      let finalFormat: FormatInfo | undefined = headFormat;
      let inspection: InspectionResult | undefined;
      let sha256: string;
      if (declared.category === 'IMAGE' || !headFormat) {
        const tempPath = join(this.config.tempDir, `complete-${session.id}`);
        try {
          await mkdir(this.config.tempDir, { recursive: true });
          const hash = createHash('sha256');
          const object = await this.storage.driver.get(session.objectKey);
          await pipeline(object.body, new Transform({ transform(chunk: Buffer, _e, cb) { hash.update(chunk); cb(null, chunk); } }), createWriteStream(tempPath));
          sha256 = hash.digest('hex');
          inspection = await inspectFile(tempPath, session.filename, this.config.IMAGE_MAX_INPUT_PIXELS);
          finalFormat = inspection.format;
        } finally {
          await unlink(tempPath).catch(() => undefined);
        }
      } else {
        const hash = createHash('sha256');
        const full = await this.storage.driver.get(session.objectKey);
        for await (const chunk of full.body) hash.update(chunk as Buffer);
        sha256 = hash.digest('hex');
      }
      if (!finalFormat) throw new HttpException('Unsupported or unrecognised file format', HttpStatus.UNSUPPORTED_MEDIA_TYPE);
      if (finalFormat.category !== declared.category) throw new HttpException(`The file content (${finalFormat.format}) does not match its extension`, HttpStatus.UNSUPPORTED_MEDIA_TYPE);

      const { publicId, existing } = await this.allocatePublicId(project, session.filename, options, null);
      if (existing) throw new ConflictException('The target public id was taken while uploading; upload again with overwrite=true');
      const folder = await this.folders.ensurePath(project.id, options.folder);
      const extension = finalFormat.extensions.includes(extensionOf(session.filename)) ? extensionOf(session.filename) : finalFormat.format;
      const asset = await this.prisma.$transaction(async (tx) => {
        const created = await tx.asset.create({
          data: {
            id: session.assetId,
            projectId: project.id,
            folderId: folder?.id ?? null,
            publicId,
            filename: session.filename,
            originalFilename: session.filename,
            extension,
            format: finalFormat.format,
            mime: finalFormat.mime,
            category: finalFormat.category,
            size: session.size,
            sha256,
            width: inspection?.width,
            height: inspection?.height,
            metadata: (inspection?.metadata ?? {}) as Prisma.InputJsonValue,
            status: this.config.MALWARE_SCAN === 'enabled' ? 'SCANNING' : 'READY',
            access: options.access ?? project.defaultAccess,
            publishedAt: (options.access ?? project.defaultAccess) === 'PUBLIC' ? new Date() : null,
            objectKey: session.objectKey,
            tags: sanitizeTags(options.tags),
            title: options.title,
            description: options.description,
            altText: options.altText,
            uploadedById: session.createdById,
            apiKeyId: session.apiKeyId,
          },
          include: ASSET_INCLUDE,
        });
        await tx.assetVersion.create({ data: { assetId: created.id, version: 1, objectKey: session.objectKey, filename: session.filename, size: session.size, sha256, mime: finalFormat.mime, format: finalFormat.format, createdById: session.createdById } });
        return created;
      });
      await this.usage.increment(project.id, { uploads: 1, uploadBytes: Number(session.size) });
      await this.audit.record({ category: 'DATA', action: 'asset.uploaded', organizationId: project.organizationId, projectId: project.id, targetType: 'asset', targetId: asset.id, metadata: { publicId, size: Number(session.size), multipart: true } });
      const preset = options.uploadPreset ? await this.prisma.uploadPreset.findUnique({ where: { projectId_name: { projectId: project.id, name: options.uploadPreset } } }) : null;
      const job = await this.startPipeline(asset, options.eager ?? [], preset);
      const final = wait && job ? await this.awaitReady(asset.id, job.id) : asset;
      return { outcome: 'created', asset: (await this.presenter.toDtos(project, [final], principalUserId(principal) ?? undefined))[0]!, ready: final.status === 'READY' };
    } catch (err) {
      await this.storage.driver.abortMultipart(session.objectKey, session.s3UploadId);
      await this.storage.driver.delete(session.objectKey).catch(() => undefined);
      await this.storage.releaseProjectBytes(session.projectId, Number(session.reservedBytes));
      await this.prisma.uploadSession.update({ where: { id: sessionId }, data: { status: 'ABORTED' } });
      await this.usage.increment(session.projectId, { failedUploads: 1 });
      throw err;
    }
  }

  async abortSession(principal: Principal, sessionId: string): Promise<void> {
    const session = await this.ownedSession(principal, sessionId);
    const claimed = await this.prisma.uploadSession.updateMany({ where: { id: sessionId, status: 'ACTIVE' }, data: { status: 'ABORTED' } });
    if (claimed.count !== 1) return;
    await this.storage.driver.abortMultipart(session.objectKey, session.s3UploadId);
    await this.storage.releaseProjectBytes(session.projectId, Number(session.reservedBytes));
  }

  /** Called by the maintenance job: expires stale sessions and frees their reserved quota. */
  async expireSessions(): Promise<number> {
    const stale = await this.prisma.uploadSession.findMany({ where: { status: 'ACTIVE', expiresAt: { lt: new Date() } }, take: 500 });
    for (const session of stale) {
      const claimed = await this.prisma.uploadSession.updateMany({ where: { id: session.id, status: 'ACTIVE' }, data: { status: 'EXPIRED' } });
      if (claimed.count !== 1) continue;
      await this.storage.driver.abortMultipart(session.objectKey, session.s3UploadId);
      await this.storage.releaseProjectBytes(session.projectId, Number(session.reservedBytes));
    }
    return stale.length;
  }

  /** Principal for an unsigned upload preset: anonymous uploads constrained by the preset. */
  async unsignedPresetPrincipal(cloudName: string, presetName: string): Promise<Principal> {
    const project = await this.prisma.project.findUnique({ where: { cloudName } });
    if (!project || project.deletedAt) throw new NotFoundException('Unknown cloud name');
    const preset = await this.prisma.uploadPreset.findUnique({ where: { projectId_name: { projectId: project.id, name: presetName } } });
    if (!preset || !preset.unsigned) throw new ForbiddenException('Unsigned uploads require an upload preset marked as unsigned');
    return {
      kind: 'uploadToken',
      projectId: project.id,
      organizationId: project.organizationId,
      issuedBy: {},
      constraints: { preset: preset.name, folder: preset.folder ?? undefined, access: preset.access ?? undefined, maxBytes: preset.maxFileSizeBytes ? Number(preset.maxFileSizeBytes) : undefined, allowedFormats: preset.allowedFormats.length ? preset.allowedFormats : undefined },
    };
  }
}
