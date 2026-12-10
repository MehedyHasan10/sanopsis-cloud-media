import { Inject, Injectable } from '@nestjs/common';
import { AssetDto, buildDeliveryUrl } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { SigningService } from '../delivery/signing.service';
import type { Asset, Folder, Project, User } from '../../generated/prisma/client';

export type ProjectRef = Pick<Project, 'id' | 'cloudName' | 'customDomain' | 'customDomainVerifiedAt' | 'signingKeyVersion'>;
export type AssetWithRelations = Asset & { folder?: Pick<Folder, 'path'> | null; uploadedBy?: Pick<User, 'id' | 'email' | 'name'> | null };

const THUMBNAIL: Record<string, string | undefined> = {
  IMAGE: 'w_480,h_480,c_limit,q_auto,f_auto',
  VIDEO: 'so_1,w_480,h_480,c_limit,q_auto,f_jpg',
  DOCUMENT: 'pg_1,w_480,h_480,c_limit,q_auto,f_jpg',
};

/** Maps Asset rows to the public AssetDto, building delivery and (signed) preview URLs. */
@Injectable()
export class AssetPresenter {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly signing: SigningService,
    private readonly prisma: PrismaService,
  ) {}

  baseUrl(project: ProjectRef): { baseUrl: string; cloudName?: string } {
    if (project.customDomain && project.customDomainVerifiedAt) {
      return { baseUrl: `${this.config.MEDIA_URL.startsWith('https') ? 'https' : 'http'}://${project.customDomain}` };
    }
    return { baseUrl: this.config.MEDIA_URL, cloudName: project.cloudName };
  }

  /** Canonical delivery URL (unsigned). `transformation` optional. */
  deliveryUrl(project: ProjectRef, asset: Pick<Asset, 'publicId' | 'category' | 'extension' | 'format'>, transformation?: string, extension?: string): string {
    return buildDeliveryUrl({ ...this.baseUrl(project), category: asset.category, publicId: asset.publicId, extension: extension ?? asset.extension, transformation });
  }

  signedUrl(project: ProjectRef, asset: Pick<Asset, 'publicId' | 'category' | 'extension' | 'format'>, ttlSeconds: number, transformation?: string, extension?: string): string {
    return this.signing.signUrl(project.id, project.signingKeyVersion, this.deliveryUrl(project, asset, transformation, extension), ttlSeconds);
  }

  thumbnailUrl(project: ProjectRef, asset: Asset): string | null {
    if (asset.status !== 'READY' || asset.deletedAt) return null;
    const transformation = THUMBNAIL[asset.category];
    if (!transformation) return null;
    if (asset.category === 'DOCUMENT' && asset.format !== 'pdf') return null;
    if (asset.category === 'IMAGE' && asset.format === 'svg') {
      return asset.access === 'PUBLIC' ? this.deliveryUrl(project, asset) : this.signedUrl(project, asset, 3600);
    }
    const ext = asset.category === 'IMAGE' ? asset.extension : 'jpg';
    return asset.access === 'PUBLIC' ? this.deliveryUrl(project, asset, transformation, ext) : this.signedUrl(project, asset, 3600, transformation, ext);
  }

  toDto(project: ProjectRef, asset: AssetWithRelations, favorite = false): AssetDto {
    const live = asset.status === 'READY' && !asset.deletedAt;
    return {
      id: asset.id,
      projectId: asset.projectId,
      publicId: asset.publicId,
      filename: asset.filename,
      originalFilename: asset.originalFilename,
      format: asset.format,
      extension: asset.extension,
      mime: asset.mime,
      category: asset.category,
      size: Number(asset.size),
      sha256: asset.sha256,
      width: asset.width,
      height: asset.height,
      duration: asset.duration,
      pages: asset.pages,
      frameRate: asset.frameRate,
      bitrate: asset.bitrate,
      videoCodec: asset.videoCodec,
      audioCodec: asset.audioCodec,
      hasAudio: asset.hasAudio,
      metadata: (asset.metadata as Record<string, unknown>) ?? {},
      status: asset.status,
      access: asset.access,
      version: asset.version,
      tags: asset.tags,
      aiTags: asset.aiTags,
      title: asset.title,
      description: asset.description,
      altText: asset.altText,
      ocrText: asset.ocrText,
      moderationStatus: asset.moderationStatus,
      folderId: asset.folderId,
      folderPath: asset.folder?.path ?? null,
      blurhash: asset.blurhash,
      dominantColor: asset.dominantColor,
      favorite,
      url: live && asset.access === 'PUBLIC' ? this.deliveryUrl(project, asset) : null,
      thumbnailUrl: this.thumbnailUrl(project, asset),
      uploadedBy: asset.uploadedBy ? { id: asset.uploadedBy.id, email: asset.uploadedBy.email, name: asset.uploadedBy.name } : null,
      publishedAt: asset.publishedAt?.toISOString() ?? null,
      deletedAt: asset.deletedAt?.toISOString() ?? null,
      createdAt: asset.createdAt.toISOString(),
      updatedAt: asset.updatedAt.toISOString(),
    };
  }

  /** Maps many assets of one project, resolving favorites for the given user in one query. */
  async toDtos(project: ProjectRef, assets: AssetWithRelations[], userId?: string): Promise<AssetDto[]> {
    const favorites = userId && assets.length
      ? new Set((await this.prisma.assetFavorite.findMany({ where: { userId, assetId: { in: assets.map((a) => a.id) } }, select: { assetId: true } })).map((f) => f.assetId))
      : new Set<string>();
    return assets.map((a) => this.toDto(project, a, favorites.has(a.id)));
  }
}

export const ASSET_INCLUDE = { folder: { select: { path: true } }, uploadedBy: { select: { id: true, email: true, name: true } } } as const;
