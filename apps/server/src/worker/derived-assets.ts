import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { formatInfo, QUEUES, validatePublicId } from '@cloudmedia/shared';
import { PrismaService } from '../common/prisma.service';
import { QueueService } from '../common/queue.service';
import { uuidv7 } from '../common/uuid';
import { StorageService } from '../modules/storage/storage.service';
import { WebhookEmitter } from '../modules/webhooks/webhook-emitter';
import type { Asset } from '../generated/prisma/client';

/**
 * Creates new assets from content the platform generated itself (Office→PDF conversion,
 * compressed PDFs, background-removed images). The source was already scanned and the output
 * comes from our own tools, so it is registered READY without another scan.
 */
@Injectable()
export class DerivedAssets {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queues: QueueService,
    private readonly webhooks: WebhookEmitter,
  ) {}

  async create(source: Asset, body: Buffer, format: string, suffix: string, extra: { width?: number; height?: number; pages?: number; title?: string } = {}): Promise<Asset> {
    const info = formatInfo(format);
    if (!info) throw new Error(`Unknown format ${format}`);
    let publicId = `${source.publicId}_${suffix}`;
    for (let i = 2; await this.prisma.asset.findFirst({ where: { projectId: source.projectId, publicId, deletedAt: null } }); i++) publicId = `${source.publicId}_${suffix}${i}`;
    const error = validatePublicId(publicId);
    if (error) throw new Error(error);
    await this.storage.assertCapacity(body.length);
    await this.storage.reserveProjectBytes(source.projectId, body.length);
    const id = uuidv7();
    const objectKey = this.storage.originalKey(source.projectId, id, 1);
    const sha256 = createHash('sha256').update(body).digest('hex');
    const filename = `${source.filename.replace(/\.[^.]+$/, '')}_${suffix}.${info.format}`;
    try {
      await this.storage.driver.put(objectKey, body, { contentType: info.mime });
      const asset = await this.prisma.$transaction(async (tx) => {
        const created = await tx.asset.create({
          data: {
            id,
            projectId: source.projectId,
            folderId: source.folderId,
            publicId,
            filename,
            originalFilename: filename,
            extension: info.format,
            format: info.format,
            mime: info.mime,
            category: info.category,
            size: BigInt(body.length),
            sha256,
            width: extra.width,
            height: extra.height,
            pages: extra.pages,
            status: 'READY',
            access: source.access,
            publishedAt: source.access === 'PUBLIC' ? new Date() : null,
            objectKey,
            tags: source.tags,
            title: extra.title ?? source.title,
            uploadedById: source.uploadedById,
            metadata: { derivedFrom: source.id, operation: suffix },
          },
        });
        await tx.assetVersion.create({ data: { assetId: id, version: 1, objectKey, filename, size: BigInt(body.length), sha256, mime: info.mime, format: info.format, width: extra.width, height: extra.height, comment: `Generated from ${source.publicId} (${suffix})` } });
        return created;
      });
      const queue = info.category === 'IMAGE' ? QUEUES.image : info.category === 'VIDEO' ? QUEUES.video : info.category === 'AUDIO' ? QUEUES.audio : QUEUES.document;
      await this.queues.enqueue(queue, `${queue}.process`, { assetId: id, version: 1, eager: [] }, { projectId: source.projectId, assetId: id });
      await this.webhooks.emit(source.projectId, 'asset.uploaded', { assetId: id, publicId, derivedFrom: source.id, operation: suffix });
      return asset;
    } catch (err) {
      await this.storage.releaseProjectBytes(source.projectId, body.length);
      await this.storage.driver.delete(objectKey).catch(() => undefined);
      throw err;
    }
  }
}
