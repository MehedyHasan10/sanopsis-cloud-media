import { Inject, Injectable, Logger } from '@nestjs/common';
import { connect, Socket } from 'node:net';
import { once } from 'node:events';
import { QUEUES } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { QueueService } from '../../common/queue.service';
import { AuditService } from '../../common/audit.service';
import { RedisService } from '../../common/redis.service';
import { StorageService } from '../../modules/storage/storage.service';
import { WebhookEmitter } from '../../modules/webhooks/webhook-emitter';
import { JobContext, PermanentJobError } from '../job-types';

export type ScanVerdict = { clean: true } | { clean: false; signature: string };

/**
 * Streams an object to clamd using the INSTREAM protocol. Never buffers whole files; fails
 * closed (throws) when the scanner is unreachable or returns an error so the job retries.
 */
export async function scanStream(host: string, port: number, chunks: AsyncIterable<Buffer>, timeoutMs = 600_000): Promise<ScanVerdict> {
  const socket: Socket = connect(port, host);
  socket.setTimeout(timeoutMs, () => socket.destroy(new Error('ClamAV timed out')));
  const reply = new Promise<string>((resolve, reject) => {
    let response = '';
    socket.on('data', (d) => {
      response += d.toString('utf8');
      if (response.includes('\0')) resolve(response);
    });
    socket.on('error', reject);
    socket.on('close', () => resolve(response));
  });
  reply.catch(() => undefined);
  try {
    await once(socket, 'connect');
    socket.write('zINSTREAM\0');
    for await (const raw of chunks) {
      for (let offset = 0; offset < raw.length; offset += 64 * 1024) {
        const chunk = raw.subarray(offset, offset + 64 * 1024);
        const header = Buffer.alloc(4);
        header.writeUInt32BE(chunk.length);
        if (!socket.write(Buffer.concat([header, chunk]))) await once(socket, 'drain');
      }
    }
    socket.write(Buffer.alloc(4));
    const text = (await reply).replace(/\0/g, '').trim();
    if (/\bOK$/.test(text)) return { clean: true };
    const found = /stream: (.+) FOUND$/.exec(text);
    if (found) return { clean: false, signature: found[1]! };
    throw new Error(`ClamAV error: ${text || 'empty response'}`);
  } finally {
    socket.destroy();
  }
}

@Injectable()
export class ScanProcessor {
  private readonly logger = new Logger(ScanProcessor.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queues: QueueService,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
    private readonly webhooks: WebhookEmitter,
  ) {}

  async scan(data: Record<string, unknown>, ctx: JobContext) {
    const assetId = String(data.assetId);
    const asset = await this.prisma.asset.findUnique({ where: { id: assetId }, include: { project: true } });
    if (!asset) throw new PermanentJobError('Asset no longer exists');
    if (asset.version !== Number(data.version)) return { skipped: 'superseded by a newer version' };
    if (asset.status !== 'SCANNING') return { skipped: `status is ${asset.status}` };

    const object = await this.storage.driver.get(asset.objectKey);
    let scanned = 0;
    const size = object.size;
    async function* chunks() {
      for await (const chunk of object.body) {
        scanned += (chunk as Buffer).length;
        if (size) await ctx.progress(Math.min(95, Math.round((scanned / size) * 95)));
        yield chunk as Buffer;
      }
    }
    const verdict = await scanStream(this.config.CLAMAV_HOST, this.config.CLAMAV_PORT, chunks());

    if (!verdict.clean) {
      await this.quarantine(asset.id, asset.projectId, asset.project.organizationId, asset.publicId, verdict.signature);
      return { clean: false, signature: verdict.signature };
    }

    const updated = await this.prisma.asset.updateMany({ where: { id: asset.id, version: asset.version, status: 'SCANNING' }, data: { status: 'READY' } });
    if (updated.count === 1) {
      await this.redis.client.publish('cm:invalidate', `asset:${asset.id}`);
      const queue = asset.category === 'IMAGE' ? QUEUES.image : asset.category === 'VIDEO' ? QUEUES.video : asset.category === 'AUDIO' ? QUEUES.audio : QUEUES.document;
      // Carry the upload options forward, but not the scan job's own tracking id.
      const params: Record<string, unknown> = { ...data, assetId: asset.id, version: asset.version };
      delete params.trackingId;
      await this.queues.enqueue(queue, `${queue}.process`, params, { projectId: asset.projectId, assetId: asset.id });
      await this.webhooks.emit(asset.projectId, 'asset.uploaded', { assetId: asset.id, publicId: asset.publicId, format: asset.format, size: Number(asset.size), access: asset.access });
    }
    return { clean: true, bytes: scanned };
  }

  /** Deletes infected content immediately, keeps the record for the audit trail, frees quota. */
  private async quarantine(assetId: string, projectId: string, organizationId: string, publicId: string, signature: string): Promise<void> {
    const versions = await this.prisma.assetVersion.findMany({ where: { assetId } });
    const asset = await this.prisma.asset.findUniqueOrThrow({ where: { id: assetId } });
    const current = versions.find((v) => v.version === asset.version);
    await this.storage.driver.delete(asset.objectKey);
    const freed = Number(current?.size ?? asset.size);
    await this.prisma.$transaction([
      this.prisma.asset.update({ where: { id: assetId }, data: { status: 'QUARANTINED', access: 'PRIVATE', metadata: { ...(asset.metadata as object), malware: signature } } }),
      ...(current ? [this.prisma.assetVersion.update({ where: { id: current.id }, data: { size: 0n, comment: `Quarantined: ${signature}` } })] : []),
    ]);
    await this.storage.releaseProjectBytes(projectId, freed);
    await this.audit.record({ category: 'SECURITY', action: 'asset.quarantined', organizationId, projectId, targetType: 'asset', targetId: assetId, metadata: { signature, publicId } });
    await this.webhooks.emit(projectId, 'asset.quarantined', { assetId, publicId, signature });
    const admins = await this.prisma.membership.findMany({ where: { organizationId, role: { in: ['OWNER', 'ADMIN'] } }, select: { userId: true } });
    if (asset.uploadedById && !admins.some((a) => a.userId === asset.uploadedById)) admins.push({ userId: asset.uploadedById });
    await this.prisma.notification.createMany({
      data: admins.map((a) => ({ userId: a.userId, organizationId, projectId, type: 'security.malware', severity: 'error', title: 'Malware blocked', body: `${publicId} was quarantined (${signature}).`, link: `/library?asset=${assetId}` })),
    });
    this.logger.warn(`Quarantined asset ${assetId}: ${signature}`);
  }
}
