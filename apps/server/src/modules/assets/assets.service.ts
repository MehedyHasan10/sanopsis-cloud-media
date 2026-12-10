import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import QRCode from 'qrcode';
import type { AssetDto, AssetVersionDto, Paginated, ShareLinkDto } from '@cloudmedia/shared';
import { validatePublicId } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { QueueService } from '../../common/queue.service';
import { randomToken, sha256 } from '../../common/crypto';
import { uuidv7 } from '../../common/uuid';
import { AccessService } from '../access/access.service';
import { StorageService } from '../storage/storage.service';
import { FoldersService, folderToPublicIdPrefix } from '../folders/folders.service';
import { UploadsService, sanitizeTags } from '../uploads/uploads.service';
import { WebhookEmitter } from '../webhooks/webhook-emitter';
import { hashPassword } from '../auth/passwords';
import { AssetPresenter, ASSET_INCLUDE } from './asset-presenter';
import type { Principal } from '../auth/principal';
import type { Asset, AssetAccess, AssetCategory, Prisma, Project } from '../../generated/prisma/client';

export interface AssetQuery {
  q?: string;
  category?: AssetCategory;
  folderId?: string;
  folder?: string;
  recursive?: boolean;
  tags?: string[];
  access?: AssetAccess;
  status?: string;
  format?: string;
  favorite?: boolean;
  trash?: boolean;
  from?: string;
  to?: string;
  sort?: 'createdAt' | 'updatedAt' | 'filename' | 'size';
  order?: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

export interface AssetUpdate {
  filename?: string;
  publicId?: string;
  folderId?: string | null;
  tags?: string[];
  title?: string | null;
  description?: string | null;
  altText?: string | null;
  access?: AssetAccess;
}

export type BulkAction = 'delete' | 'restore' | 'purge' | 'move' | 'copy' | 'publish' | 'unpublish' | 'tag' | 'untag' | 'favorite' | 'unfavorite';

const userIdOf = (p: Principal) => (p.kind === 'user' ? p.userId : undefined);

@Injectable()
export class AssetsService {
  private readonly logger = new Logger(AssetsService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly queues: QueueService,
    private readonly storage: StorageService,
    private readonly folders: FoldersService,
    private readonly uploads: UploadsService,
    private readonly presenter: AssetPresenter,
    private readonly webhooks: WebhookEmitter,
  ) {}

  /** Loads an asset and authorises the caller against its project. */
  async load(principal: Principal, id: string, permission: Parameters<AccessService['project']>[2]) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException('Asset not found');
    const asset = await this.prisma.asset.findUnique({ where: { id }, include: ASSET_INCLUDE });
    if (!asset) throw new NotFoundException('Asset not found');
    // No access at all → 404 (no enumeration); visible but not permitted → 403 from the access layer.
    const { project } = await this.access.project(principal, asset.projectId, permission).catch((err: unknown) => {
      throw err instanceof NotFoundException ? new NotFoundException('Asset not found') : err;
    });
    return { asset, project };
  }

  private async dto(principal: Principal, project: Project, assetId: string): Promise<AssetDto> {
    const asset = await this.prisma.asset.findUniqueOrThrow({ where: { id: assetId }, include: ASSET_INCLUDE });
    return (await this.presenter.toDtos(project, [asset], userIdOf(principal)))[0]!;
  }

  // ---------------------------------------------------------------------------------------------
  // Queries
  // ---------------------------------------------------------------------------------------------

  async list(principal: Principal, projectId: string, query: AssetQuery): Promise<Paginated<AssetDto>> {
    const { project } = await this.access.project(principal, projectId, 'assets:read');
    const where: Prisma.AssetWhereInput = { projectId, deletedAt: query.trash ? { not: null } : null };
    if (query.category) where.category = query.category;
    if (query.access) where.access = query.access;
    if (query.status) where.status = query.status as Asset['status'];
    if (query.format) where.format = query.format.toLowerCase();
    if (query.tags?.length) where.tags = { hasEvery: query.tags.map((t) => t.toLowerCase()) };
    if (query.from || query.to) where.createdAt = { ...(query.from ? { gte: new Date(query.from) } : {}), ...(query.to ? { lte: new Date(query.to) } : {}) };
    if (query.favorite) {
      const userId = userIdOf(principal);
      if (!userId) throw new BadRequestException('favorite filtering requires a dashboard session');
      where.favorites = { some: { userId } };
    }
    if (query.folderId || query.folder !== undefined) {
      const folder = query.folderId
        ? await this.prisma.folder.findFirst({ where: { id: query.folderId, projectId } })
        : query.folder
          ? await this.prisma.folder.findUnique({ where: { projectId_path: { projectId, path: query.folder.replace(/^\/+|\/+$/g, '') } } })
          : null;
      if ((query.folderId || query.folder) && !folder) throw new NotFoundException('Folder not found');
      if (!folder) where.folderId = query.recursive ? undefined : null;
      else if (query.recursive) {
        const ids = await this.prisma.folder.findMany({ where: { projectId, OR: [{ id: folder.id }, { path: { startsWith: `${folder.path}/` } }] }, select: { id: true } });
        where.folderId = { in: ids.map((f) => f.id) };
      } else where.folderId = folder.id;
    }
    if (query.q) {
      const q = query.q.trim().slice(0, 200);
      where.OR = [
        { filename: { contains: q, mode: 'insensitive' } },
        { publicId: { contains: q, mode: 'insensitive' } },
        { title: { contains: q, mode: 'insensitive' } },
        { altText: { contains: q, mode: 'insensitive' } },
        { tags: { has: q.toLowerCase() } },
        { aiTags: { has: q.toLowerCase() } },
      ];
    }
    const orderBy: Prisma.AssetOrderByWithRelationInput = { [query.sort ?? 'createdAt']: query.order ?? 'desc' };
    const [rows, total] = await Promise.all([
      this.prisma.asset.findMany({ where, include: ASSET_INCLUDE, orderBy: [orderBy, { id: 'desc' }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      this.prisma.asset.count({ where }),
    ]);
    return { items: await this.presenter.toDtos(project, rows, userIdOf(principal)), total, page: query.page, pageSize: query.pageSize, totalPages: Math.max(1, Math.ceil(total / query.pageSize)) };
  }

  async get(principal: Principal, id: string): Promise<AssetDto> {
    const { asset, project } = await this.load(principal, id, 'assets:read');
    return (await this.presenter.toDtos(project, [asset], userIdOf(principal)))[0]!;
  }

  async tags(principal: Principal, projectId: string): Promise<{ tag: string; count: number }[]> {
    await this.access.project(principal, projectId, 'assets:read');
    const rows = await this.prisma.$queryRaw<{ tag: string; count: bigint }[]>`
      SELECT t AS tag, count(*)::bigint AS count FROM "Asset", unnest(tags) AS t
      WHERE "projectId" = ${projectId}::uuid AND "deletedAt" IS NULL GROUP BY t ORDER BY count DESC, t ASC LIMIT 500`;
    return rows.map((r) => ({ tag: r.tag, count: Number(r.count) }));
  }

  async duplicates(principal: Principal, projectId: string): Promise<{ sha256: string; size: number; count: number; wastedBytes: number; assets: AssetDto[] }[]> {
    const { project } = await this.access.project(principal, projectId, 'assets:read');
    const groups = await this.prisma.asset.groupBy({ by: ['sha256'], where: { projectId, deletedAt: null }, _count: { _all: true }, _sum: { size: true }, having: { sha256: { _count: { gt: 1 } } }, orderBy: { _sum: { size: 'desc' } }, take: 100 });
    if (groups.length === 0) return [];
    const assets = await this.prisma.asset.findMany({ where: { projectId, deletedAt: null, sha256: { in: groups.map((g) => g.sha256) } }, include: ASSET_INCLUDE, orderBy: { createdAt: 'asc' } });
    const dtos = await this.presenter.toDtos(project, assets, userIdOf(principal));
    return groups.map((g) => {
      const size = Math.round(Number(g._sum.size ?? 0) / g._count._all);
      return { sha256: g.sha256, size, count: g._count._all, wastedBytes: size * (g._count._all - 1), assets: dtos.filter((a) => a.sha256 === g.sha256) };
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Mutations
  // ---------------------------------------------------------------------------------------------

  async update(principal: Principal, id: string, input: AssetUpdate): Promise<AssetDto> {
    const { asset, project } = await this.load(principal, id, 'assets:write');
    if (asset.deletedAt) throw new BadRequestException('Restore the asset before editing it');
    const data: Prisma.AssetUncheckedUpdateInput = {};
    if (input.filename !== undefined) {
      const filename = input.filename.trim();
      // eslint-disable-next-line no-control-regex -- deliberately rejects control characters
      if (!filename || filename.length > 255 || /[\u0000-\u001f\u007f/\\]/.test(filename)) throw new BadRequestException('Invalid file name');
      data.filename = filename;
    }
    let targetFolderPath: string | null | undefined;
    if (input.folderId !== undefined) {
      if (input.folderId === null) {
        data.folderId = null;
        targetFolderPath = '';
      } else {
        const folder = await this.prisma.folder.findFirst({ where: { id: input.folderId, projectId: asset.projectId } });
        if (!folder) throw new NotFoundException('Folder not found');
        data.folderId = folder.id;
        targetFolderPath = folder.path;
      }
    }
    let publicId = input.publicId?.trim();
    if (publicId === undefined && targetFolderPath !== undefined) {
      // Moving keeps the last segment and re-roots it under the new folder.
      const leaf = asset.publicId.split('/').pop()!;
      publicId = targetFolderPath ? `${folderToPublicIdPrefix(targetFolderPath)}/${leaf}` : leaf;
    }
    if (publicId !== undefined && publicId !== asset.publicId) {
      const error = validatePublicId(publicId);
      if (error) throw new BadRequestException(error);
      if (await this.prisma.asset.findFirst({ where: { projectId: asset.projectId, publicId, deletedAt: null, id: { not: id } } })) throw new ConflictException(`Public id "${publicId}" is already used`);
      data.publicId = publicId;
    }
    if (input.tags !== undefined) data.tags = sanitizeTags(input.tags);
    for (const [key, max] of [['title', 300], ['description', 5000], ['altText', 1000]] as const) {
      const value = input[key];
      if (value !== undefined) {
        if (value !== null && value.length > max) throw new BadRequestException(`${key} must be at most ${max} characters`);
        data[key] = value?.trim() || null;
      }
    }
    if (input.access && input.access !== asset.access) {
      await this.access.project(principal, asset.projectId, 'assets:publish');
      data.access = input.access;
      if (input.access === 'PUBLIC') data.publishedAt = new Date();
    }
    await this.prisma.asset.update({ where: { id }, data });
    if (data.publicId || data.access) await this.uploads.invalidateDerivatives(id, asset.projectId).catch(() => undefined);
    await this.audit.record({ category: 'DATA', action: 'asset.updated', organizationId: project.organizationId, projectId: asset.projectId, targetType: 'asset', targetId: id, metadata: { fields: Object.keys(data) } });
    await this.webhooks.emit(asset.projectId, 'asset.updated', { assetId: id, fields: Object.keys(data) });
    return this.dto(principal, project, id);
  }

  async setAccess(principal: Principal, id: string, access: AssetAccess): Promise<AssetDto> {
    const { asset, project } = await this.load(principal, id, 'assets:publish');
    if (asset.deletedAt) throw new BadRequestException('Restore the asset before publishing it');
    if (asset.status === 'QUARANTINED') throw new BadRequestException('Quarantined assets cannot be published');
    await this.prisma.asset.update({ where: { id }, data: { access, ...(access === 'PUBLIC' ? { publishedAt: new Date() } : {}) } });
    if (access !== 'PUBLIC') await this.uploads.invalidateDerivatives(id, asset.projectId);
    const event = access === 'PUBLIC' ? 'asset.published' : 'asset.unpublished';
    await this.audit.record({ category: 'DATA', action: event, organizationId: project.organizationId, projectId: asset.projectId, targetType: 'asset', targetId: id });
    await this.webhooks.emit(asset.projectId, event, { assetId: id, publicId: asset.publicId });
    return this.dto(principal, project, id);
  }

  async trash(principal: Principal, id: string): Promise<AssetDto> {
    const { asset, project } = await this.load(principal, id, 'assets:delete');
    if (!asset.deletedAt) {
      await this.prisma.asset.update({ where: { id }, data: { deletedAt: new Date(), deletedById: userIdOf(principal) ?? null } });
      await this.prisma.shareLink.updateMany({ where: { assetId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.uploads.invalidateDerivatives(id, asset.projectId);
      await this.audit.record({ category: 'DATA', action: 'asset.deleted', organizationId: project.organizationId, projectId: asset.projectId, targetType: 'asset', targetId: id, metadata: { publicId: asset.publicId } });
      await this.webhooks.emit(asset.projectId, 'asset.deleted', { assetId: id, publicId: asset.publicId });
    }
    return this.dto(principal, project, id);
  }

  async restore(principal: Principal, id: string): Promise<AssetDto> {
    const { asset, project } = await this.load(principal, id, 'assets:delete');
    if (!asset.deletedAt) return this.dto(principal, project, id);
    if (await this.prisma.asset.findFirst({ where: { projectId: asset.projectId, publicId: asset.publicId, deletedAt: null } })) {
      throw new ConflictException(`Another asset now uses public id "${asset.publicId}". Rename that asset first.`);
    }
    const folder = asset.publicId.includes('/') ? await this.folders.ensurePath(asset.projectId, asset.publicId.slice(0, asset.publicId.lastIndexOf('/'))) : null;
    await this.prisma.asset.update({ where: { id }, data: { deletedAt: null, deletedById: null, folderId: asset.folderId ?? folder?.id ?? null } });
    await this.audit.record({ category: 'DATA', action: 'asset.restored', organizationId: project.organizationId, projectId: asset.projectId, targetType: 'asset', targetId: id });
    await this.webhooks.emit(asset.projectId, 'asset.restored', { assetId: id, publicId: asset.publicId });
    return this.dto(principal, project, id);
  }

  /** Permanently deletes an asset: every version, derivative and preview; releases quota. */
  async purge(principal: Principal, id: string, requireTrashed = true): Promise<void> {
    const { asset, project } = await this.load(principal, id, 'assets:delete');
    if (requireTrashed && !asset.deletedAt) throw new BadRequestException('Move the asset to the recycle bin before deleting it permanently');
    await this.purgeAsset(asset.id);
    await this.audit.record({ category: 'DATA', action: 'asset.purged', organizationId: project.organizationId, projectId: asset.projectId, targetType: 'asset', targetId: id, metadata: { publicId: asset.publicId } });
    await this.webhooks.emit(asset.projectId, 'asset.purged', { assetId: id, publicId: asset.publicId });
  }

  /** Storage-level purge without authorisation (used by lifecycle jobs). */
  async purgeAsset(assetId: string): Promise<number> {
    const asset = await this.prisma.asset.findUnique({ where: { id: assetId }, include: { versions: { select: { objectKey: true, size: true } } } });
    if (!asset) return 0;
    await this.uploads.invalidateDerivatives(asset.id, asset.projectId);
    const keys = [...new Set([asset.objectKey, ...asset.versions.map((v) => v.objectKey)])];
    await this.storage.driver.deleteMany(keys);
    await this.storage.driver.deletePrefix(`previews/${asset.projectId}/${asset.id}/`).catch(() => undefined);
    await this.storage.driver.deletePrefix(`hls/${asset.projectId}/${asset.id}/`).catch(() => undefined);
    const bytes = asset.versions.reduce((sum, v) => sum + Number(v.size), 0) || Number(asset.size);
    await this.prisma.asset.delete({ where: { id: assetId } });
    await this.storage.releaseProjectBytes(asset.projectId, bytes);
    return bytes;
  }

  async copy(principal: Principal, id: string, input: { folderId?: string | null; publicId?: string }): Promise<AssetDto> {
    const { asset, project } = await this.load(principal, id, 'assets:write');
    if (asset.deletedAt || asset.status !== 'READY') throw new BadRequestException('Only ready, non-deleted assets can be copied');
    let folder = asset.folderId ? await this.prisma.folder.findUnique({ where: { id: asset.folderId } }) : null;
    if (input.folderId !== undefined) {
      folder = input.folderId ? await this.prisma.folder.findFirst({ where: { id: input.folderId, projectId: asset.projectId } }) : null;
      if (input.folderId && !folder) throw new NotFoundException('Folder not found');
    }
    const leaf = asset.publicId.split('/').pop()!;
    let publicId = input.publicId?.trim();
    if (!publicId) {
      const prefix = folder ? `${folderToPublicIdPrefix(folder.path)}/` : '';
      for (let i = 0; i < 20; i++) {
        const candidate = `${prefix}${leaf}${i === 0 && input.folderId !== undefined && folder?.id !== asset.folderId ? '' : `_copy${i > 1 ? i : ''}`}`;
        if (!(await this.prisma.asset.findFirst({ where: { projectId: asset.projectId, publicId: candidate, deletedAt: null } }))) {
          publicId = candidate;
          break;
        }
      }
      if (!publicId) throw new ConflictException('Could not allocate a public id for the copy');
    }
    const error = validatePublicId(publicId);
    if (error) throw new BadRequestException(error);
    if (await this.prisma.asset.findFirst({ where: { projectId: asset.projectId, publicId, deletedAt: null } })) throw new ConflictException(`Public id "${publicId}" is already used`);

    const size = Number(asset.size);
    await this.storage.assertCapacity(size);
    await this.storage.reserveProjectBytes(asset.projectId, size);
    const newId = uuidv7();
    const objectKey = this.storage.originalKey(asset.projectId, newId, 1);
    try {
      await this.storage.driver.copy(asset.objectKey, objectKey);
      await this.prisma.$transaction(async (tx) => {
        await tx.asset.create({
          data: {
            id: newId,
            projectId: asset.projectId,
            folderId: folder?.id ?? null,
            publicId,
            filename: asset.filename,
            originalFilename: asset.originalFilename,
            extension: asset.extension,
            format: asset.format,
            mime: asset.mime,
            category: asset.category,
            size: asset.size,
            sha256: asset.sha256,
            phash: asset.phash,
            width: asset.width,
            height: asset.height,
            duration: asset.duration,
            pages: asset.pages,
            frameRate: asset.frameRate,
            bitrate: asset.bitrate,
            videoCodec: asset.videoCodec,
            audioCodec: asset.audioCodec,
            hasAudio: asset.hasAudio,
            metadata: asset.metadata as Prisma.InputJsonValue,
            blurhash: asset.blurhash,
            dominantColor: asset.dominantColor,
            status: 'READY',
            access: asset.access,
            objectKey,
            tags: asset.tags,
            aiTags: asset.aiTags,
            title: asset.title,
            description: asset.description,
            altText: asset.altText,
            uploadedById: userIdOf(principal) ?? null,
            apiKeyId: principal.kind === 'apiKey' ? principal.apiKeyId : null,
          },
        });
        await tx.assetVersion.create({ data: { assetId: newId, version: 1, objectKey, filename: asset.filename, size: asset.size, sha256: asset.sha256, mime: asset.mime, format: asset.format, width: asset.width, height: asset.height, comment: `Copied from ${asset.publicId}` } });
      });
    } catch (err) {
      await this.storage.releaseProjectBytes(asset.projectId, size);
      await this.storage.driver.delete(objectKey).catch(() => undefined);
      throw err;
    }
    const queue = this.uploads.processingQueue(asset);
    await this.queues.enqueue(queue, `${queue}.process`, { assetId: newId, version: 1, eager: [] }, { projectId: asset.projectId, assetId: newId });
    await this.audit.record({ category: 'DATA', action: 'asset.copied', organizationId: project.organizationId, projectId: asset.projectId, targetType: 'asset', targetId: newId, metadata: { from: id, publicId } });
    await this.webhooks.emit(asset.projectId, 'asset.uploaded', { assetId: newId, publicId, copiedFrom: id });
    return this.dto(principal, project, newId);
  }

  async setFavorite(principal: Principal, id: string, favorite: boolean): Promise<AssetDto> {
    const userId = userIdOf(principal);
    if (!userId) throw new BadRequestException('Favorites require a dashboard session');
    const { project } = await this.load(principal, id, 'assets:read');
    if (favorite) await this.prisma.assetFavorite.upsert({ where: { userId_assetId: { userId, assetId: id } }, create: { userId, assetId: id }, update: {} });
    else await this.prisma.assetFavorite.deleteMany({ where: { userId, assetId: id } });
    return this.dto(principal, project, id);
  }

  // ---------------------------------------------------------------------------------------------
  // Versions
  // ---------------------------------------------------------------------------------------------

  async versions(principal: Principal, id: string): Promise<AssetVersionDto[]> {
    const { asset } = await this.load(principal, id, 'assets:read');
    const rows = await this.prisma.assetVersion.findMany({ where: { assetId: id }, orderBy: { version: 'desc' } });
    return rows.map((v) => ({
      id: v.id,
      version: v.version,
      filename: v.filename,
      size: Number(v.size),
      sha256: v.sha256,
      mime: v.mime,
      format: v.format,
      width: v.width,
      height: v.height,
      comment: v.comment,
      current: v.version === asset.version,
      createdAt: v.createdAt.toISOString(),
    }));
  }

  async versionRow(assetId: string, version: number) {
    const row = Number.isInteger(version) ? await this.prisma.assetVersion.findUnique({ where: { assetId_version: { assetId, version } } }) : null;
    if (!row) throw new NotFoundException('Version not found');
    return row;
  }

  /** Restores an earlier version by copying it into a new current version (history is kept). */
  async restoreVersion(principal: Principal, id: string, version: number): Promise<AssetDto> {
    const { asset, project } = await this.load(principal, id, 'assets:write');
    if (asset.deletedAt) throw new BadRequestException('Restore the asset from the recycle bin first');
    const source = await this.prisma.assetVersion.findUnique({ where: { assetId_version: { assetId: id, version } } });
    if (!source) throw new NotFoundException('Version not found');
    if (version === asset.version) return this.dto(principal, project, id);
    const size = Number(source.size);
    await this.storage.assertCapacity(size);
    await this.storage.reserveProjectBytes(asset.projectId, size);
    const next = asset.version + 1;
    const objectKey = this.storage.originalKey(asset.projectId, id, next);
    try {
      await this.storage.driver.copy(source.objectKey, objectKey);
      await this.prisma.$transaction([
        this.prisma.assetVersion.create({ data: { assetId: id, version: next, objectKey, filename: source.filename, size: source.size, sha256: source.sha256, mime: source.mime, format: source.format, width: source.width, height: source.height, comment: `Restored from version ${version}`, createdById: userIdOf(principal) ?? null } }),
        this.prisma.asset.update({
          where: { id },
          data: { version: next, objectKey, filename: source.filename, size: source.size, sha256: source.sha256, mime: source.mime, format: source.format, extension: source.format, width: source.width, height: source.height, status: 'READY', blurhash: null, duration: null, pages: null },
        }),
      ]);
    } catch (err) {
      await this.storage.releaseProjectBytes(asset.projectId, size);
      await this.storage.driver.delete(objectKey).catch(() => undefined);
      throw err;
    }
    await this.uploads.invalidateDerivatives(id, asset.projectId);
    const queue = this.uploads.processingQueue(asset);
    await this.queues.enqueue(queue, `${queue}.process`, { assetId: id, version: next, eager: [] }, { projectId: asset.projectId, assetId: id });
    await this.audit.record({ category: 'DATA', action: 'asset.version_restored', organizationId: project.organizationId, projectId: asset.projectId, targetType: 'asset', targetId: id, metadata: { from: version, to: next } });
    return this.dto(principal, project, id);
  }

  // ---------------------------------------------------------------------------------------------
  // Links, sharing, embedding
  // ---------------------------------------------------------------------------------------------

  async signedUrl(principal: Principal, id: string, expiresIn = 3600, transformation?: string): Promise<{ url: string; expiresAt: string }> {
    const { asset, project } = await this.load(principal, id, 'assets:read');
    if (asset.deletedAt || asset.status !== 'READY') throw new BadRequestException('The asset is not available for delivery');
    if (expiresIn < 60 || expiresIn > 7 * 86_400) throw new BadRequestException('expiresIn must be 60-604800 seconds');
    const url = this.presenter.signedUrl(project, asset, expiresIn, transformation || undefined);
    return { url, expiresAt: new Date(Number(new URL(url).searchParams.get('exp')) * 1000).toISOString() };
  }

  private shareDto(link: { id: string; tokenPrefix: string; expiresAt: Date | null; maxDownloads: number | null; downloadCount: number; passwordHash: string | null; allowDownload: boolean; revokedAt: Date | null; createdAt: Date }, token?: string): ShareLinkDto {
    return {
      id: link.id,
      url: token ? `${this.config.MEDIA_URL}/s/${token}` : `${this.config.MEDIA_URL}/s/${link.tokenPrefix}…`,
      tokenPrefix: link.tokenPrefix,
      expiresAt: link.expiresAt?.toISOString() ?? null,
      maxDownloads: link.maxDownloads,
      downloadCount: link.downloadCount,
      passwordProtected: !!link.passwordHash,
      allowDownload: link.allowDownload,
      revokedAt: link.revokedAt?.toISOString() ?? null,
      createdAt: link.createdAt.toISOString(),
    };
  }

  async createShare(principal: Principal, id: string, input: { expiresIn?: number; maxDownloads?: number; password?: string; allowDownload?: boolean }): Promise<ShareLinkDto> {
    const { asset, project } = await this.load(principal, id, 'assets:publish');
    if (asset.deletedAt || asset.status !== 'READY') throw new BadRequestException('Only ready assets can be shared');
    if (input.expiresIn !== undefined && (input.expiresIn < 60 || input.expiresIn > 365 * 86_400)) throw new BadRequestException('expiresIn must be 60 seconds to 365 days');
    if (input.maxDownloads !== undefined && (input.maxDownloads < 1 || input.maxDownloads > 1_000_000)) throw new BadRequestException('maxDownloads must be 1-1000000');
    if (input.password !== undefined && (input.password.length < 4 || input.password.length > 128)) throw new BadRequestException('password must be 4-128 characters');
    const token = randomToken(24);
    const link = await this.prisma.shareLink.create({
      data: {
        assetId: id,
        projectId: asset.projectId,
        tokenHash: sha256(token),
        tokenPrefix: token.slice(0, 6),
        expiresAt: input.expiresIn ? new Date(Date.now() + input.expiresIn * 1000) : null,
        maxDownloads: input.maxDownloads ?? null,
        passwordHash: input.password ? await hashPassword(input.password) : null,
        allowDownload: input.allowDownload ?? true,
        createdById: userIdOf(principal) ?? null,
      },
    });
    await this.audit.record({ category: 'DATA', action: 'asset.shared', organizationId: project.organizationId, projectId: asset.projectId, targetType: 'share_link', targetId: link.id, metadata: { assetId: id, expiresAt: link.expiresAt } });
    return this.shareDto(link, token);
  }

  async shares(principal: Principal, id: string): Promise<ShareLinkDto[]> {
    await this.load(principal, id, 'assets:read');
    const links = await this.prisma.shareLink.findMany({ where: { assetId: id }, orderBy: { createdAt: 'desc' } });
    return links.map((l) => this.shareDto(l));
  }

  async revokeShare(principal: Principal, shareId: string): Promise<void> {
    const link = await this.prisma.shareLink.findUnique({ where: { id: shareId } });
    if (!link) throw new NotFoundException('Share link not found');
    const { project } = await this.access.project(principal, link.projectId, 'assets:publish');
    await this.prisma.shareLink.update({ where: { id: shareId }, data: { revokedAt: link.revokedAt ?? new Date() } });
    await this.audit.record({ category: 'DATA', action: 'asset.share_revoked', organizationId: project.organizationId, projectId: link.projectId, targetType: 'share_link', targetId: shareId });
  }

  /** A deliverable URL for embeds/QR: permanent when public, otherwise a 7-day signed URL. */
  private async shareableUrl(principal: Principal, id: string) {
    const { asset, project } = await this.load(principal, id, 'assets:read');
    if (asset.deletedAt || asset.status !== 'READY') throw new BadRequestException('The asset is not available for delivery');
    const url = asset.access === 'PUBLIC' ? this.presenter.deliveryUrl(project, asset) : this.presenter.signedUrl(project, asset, 7 * 86_400);
    return { asset, project, url };
  }

  async qr(principal: Principal, id: string, format: 'png' | 'svg', size: number): Promise<{ body: Buffer | string; contentType: string }> {
    const { url } = await this.shareableUrl(principal, id);
    const width = Math.min(1024, Math.max(128, size));
    if (format === 'svg') return { body: await QRCode.toString(url, { type: 'svg', margin: 1, width, errorCorrectionLevel: 'M' }), contentType: 'image/svg+xml' };
    return { body: await QRCode.toBuffer(url, { type: 'png', margin: 1, width, errorCorrectionLevel: 'M' }), contentType: 'image/png' };
  }

  async embed(principal: Principal, id: string): Promise<{ url: string; html: string; markdown: string; srcset: string | null; public: boolean }> {
    const { asset, project, url } = await this.shareableUrl(principal, id);
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    const alt = esc(asset.altText ?? asset.title ?? asset.filename);
    let html: string;
    let srcset: string | null = null;
    switch (asset.category) {
      case 'IMAGE': {
        if (asset.access === 'PUBLIC' && asset.format !== 'svg') {
          srcset = [320, 640, 960, 1280, 1920]
            .filter((w) => !asset.width || w <= asset.width * 1.01)
            .map((w) => `${this.presenter.deliveryUrl(project, asset, `w_${w},c_limit,q_auto,f_auto`)} ${w}w`)
            .join(', ');
        }
        const dims = asset.width && asset.height ? ` width="${asset.width}" height="${asset.height}"` : '';
        html = `<img src="${esc(url)}"${srcset ? ` srcset="${esc(srcset)}" sizes="(max-width: 768px) 100vw, 768px"` : ''} alt="${alt}"${dims} loading="lazy" decoding="async">`;
        break;
      }
      case 'VIDEO': {
        const poster = asset.access === 'PUBLIC' ? ` poster="${esc(this.presenter.deliveryUrl(project, asset, 'so_1,q_auto,f_jpg', 'jpg'))}"` : '';
        html = `<video controls preload="metadata" playsinline${poster}${asset.width ? ` width="${asset.width}"` : ''}><source src="${esc(url)}" type="${asset.mime}">Your browser does not support video.</video>`;
        break;
      }
      case 'AUDIO':
        html = `<audio controls preload="metadata" src="${esc(url)}">Your browser does not support audio.</audio>`;
        break;
      default:
        html = asset.format === 'pdf' ? `<iframe src="${esc(url)}" title="${alt}" width="100%" height="640" style="border:0"></iframe>` : `<a href="${esc(url)}" download>${esc(asset.filename)}</a>`;
    }
    const markdown = asset.category === 'IMAGE' ? `![${asset.altText ?? asset.filename}](${url})` : `[${asset.filename}](${url})`;
    return { url, html, markdown, srcset, public: asset.access === 'PUBLIC' };
  }

  async derivatives(principal: Principal, id: string) {
    const { asset, project } = await this.load(principal, id, 'assets:read');
    const rows = await this.prisma.derivative.findMany({ where: { assetId: id }, orderBy: { createdAt: 'desc' }, take: 500 });
    return rows.map((d) => ({
      id: d.id,
      kind: d.kind,
      transformation: d.transformation,
      version: d.version,
      mime: d.mime,
      size: Number(d.size),
      width: d.width,
      height: d.height,
      duration: d.duration,
      hits: d.hits,
      current: d.version === asset.version,
      url: this.derivativeUrl(project, asset, d),
      lastAccessedAt: d.lastAccessedAt.toISOString(),
      createdAt: d.createdAt.toISOString(),
    }));
  }

  /** Delivery URL that serves a derivative (signed when the asset is not public). */
  private derivativeUrl(project: Project, asset: Asset, d: { kind: string; transformation: string; objectKey: string; version: number }): string | null {
    if (asset.deletedAt || asset.status !== 'READY' || d.version !== asset.version) return null;
    let transformation: string;
    let extension: string | undefined;
    if (d.kind === 'TRANSFORM' || d.kind === 'VIDEO' || d.kind === 'AUDIO') {
      const [steps, ...rest] = d.transformation.split('|');
      transformation = steps ?? '';
      const format = rest.find((p) => p.startsWith('f_'))?.slice(2);
      extension = format ?? d.objectKey.split('.').pop();
      const dpr = rest.find((p) => p.startsWith('dpr_'));
      if (dpr && dpr !== 'dpr_1') transformation = [transformation, dpr].filter(Boolean).join(',');
      if (format && d.kind === 'TRANSFORM') transformation = [transformation, `f_${format}`].filter(Boolean).join(',');
    } else if (d.kind === 'HLS') {
      transformation = '';
      extension = 'm3u8';
    } else return null;
    return asset.access === 'PUBLIC' ? this.presenter.deliveryUrl(project, asset, transformation || undefined, extension) : this.presenter.signedUrl(project, asset, 3600, transformation || undefined, extension);
  }

  // ---------------------------------------------------------------------------------------------
  // Bulk operations
  // ---------------------------------------------------------------------------------------------

  async bulk(principal: Principal, input: { action: BulkAction; ids: string[]; folderId?: string | null; tags?: string[] }) {
    const ids = [...new Set(input.ids)];
    if (ids.length === 0 || ids.length > 500) throw new BadRequestException('Provide 1-500 asset ids');
    const succeeded: string[] = [];
    const failed: { id: string; error: string }[] = [];
    for (const id of ids) {
      try {
        switch (input.action) {
          case 'delete':
            await this.trash(principal, id);
            break;
          case 'restore':
            await this.restore(principal, id);
            break;
          case 'purge':
            await this.purge(principal, id);
            break;
          case 'move':
            if (input.folderId === undefined) throw new BadRequestException('folderId is required for move');
            await this.update(principal, id, { folderId: input.folderId });
            break;
          case 'copy':
            await this.copy(principal, id, { folderId: input.folderId });
            break;
          case 'publish':
            await this.setAccess(principal, id, 'PUBLIC');
            break;
          case 'unpublish':
            await this.setAccess(principal, id, 'PRIVATE');
            break;
          case 'tag':
          case 'untag': {
            if (!input.tags?.length) throw new BadRequestException('tags are required');
            const { asset } = await this.load(principal, id, 'assets:write');
            const tags = sanitizeTags(input.tags);
            await this.update(principal, id, { tags: input.action === 'tag' ? [...asset.tags, ...tags] : asset.tags.filter((t) => !tags.includes(t)) });
            break;
          }
          case 'favorite':
          case 'unfavorite':
            await this.setFavorite(principal, id, input.action === 'favorite');
            break;
          default:
            throw new BadRequestException('Unknown bulk action');
        }
        succeeded.push(id);
      } catch (err) {
        failed.push({ id, error: err instanceof Error ? err.message : 'Failed' });
      }
    }
    return { action: input.action, succeeded, failed };
  }

  /** Loads assets for a ZIP download after authorising each one. */
  async forDownload(principal: Principal, ids: string[]) {
    const unique = [...new Set(ids)];
    if (unique.length === 0 || unique.length > 500) throw new BadRequestException('Provide 1-500 asset ids');
    const assets: Asset[] = [];
    for (const id of unique) {
      const { asset } = await this.load(principal, id, 'assets:read');
      if (!asset.deletedAt && asset.status === 'READY') assets.push(asset);
    }
    const total = assets.reduce((s, a) => s + Number(a.size), 0);
    if (total > 10 * 1024 ** 3) throw new BadRequestException('Bulk downloads are limited to 10 GiB');
    return assets;
  }
}
