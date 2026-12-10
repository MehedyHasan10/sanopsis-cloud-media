import { Controller, Logger } from '@nestjs/common';
import { GrpcMethod, RpcException } from '@nestjs/microservices';
import { status } from '@grpc/grpc-js';
import { HttpException } from '@nestjs/common';
import { TransformationError } from '@cloudmedia/shared';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { StorageService } from '../storage/storage.service';
import { DerivativeService } from './derivative.service';

interface RenderImageRequest {
  assetId: string;
  transformation: string;
  format: string;
  trusted: boolean;
}

/**
 * Internal gRPC service (cloudmedia.media.v1.MediaProcessing). The API delegates studio and
 * POST /assets/:id/transform renders here so they land in the same derivative cache the public
 * origin serves. Authorisation is done by the API before calling; this port is never public.
 */
@Controller()
export class MediaGrpcController {
  private readonly logger = new Logger(MediaGrpcController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly derivatives: DerivativeService,
    private readonly storage: StorageService,
    private readonly redis: RedisService,
  ) {}

  @GrpcMethod('MediaProcessing', 'RenderImage')
  async renderImage(request: RenderImageRequest) {
    const asset = await this.prisma.asset.findUnique({ where: { id: request.assetId } });
    if (!asset || asset.deletedAt || asset.status !== 'READY') throw new RpcException({ code: status.NOT_FOUND, message: 'Asset not found or not ready' });
    const project = await this.prisma.project.findUniqueOrThrow({ where: { id: asset.projectId } });
    try {
      const result = await this.derivatives.renderImageDerivative(project, asset, request.transformation, { trusted: request.trusted, extension: request.format || undefined, accept: 'image/avif,image/webp' });
      const d = result.derivative;
      return {
        derivativeId: d.id,
        objectKey: d.objectKey,
        mime: d.mime,
        size: Number(d.size),
        width: d.width ?? 0,
        height: d.height ?? 0,
        format: d.objectKey.split('.').pop(),
        cached: result.cached,
        canonicalTransformation: result.canonical,
        durationMs: result.durationMs,
      };
    } catch (err) {
      if (err instanceof TransformationError) throw new RpcException({ code: status.INVALID_ARGUMENT, message: err.message });
      if (err instanceof HttpException) {
        const code = err.getStatus() === 403 ? status.PERMISSION_DENIED : err.getStatus() === 503 ? status.UNAVAILABLE : err.getStatus() === 404 ? status.NOT_FOUND : status.INVALID_ARGUMENT;
        throw new RpcException({ code, message: err.message });
      }
      this.logger.error(`RenderImage failed: ${(err as Error).message}`);
      throw new RpcException({ code: status.INTERNAL, message: 'Render failed' });
    }
  }

  @GrpcMethod('MediaProcessing', 'InvalidateAsset')
  async invalidateAsset(request: { assetId: string; purgeDerivatives: boolean }) {
    let purged = 0;
    if (request.purgeDerivatives) {
      const rows = await this.prisma.derivative.findMany({ where: { assetId: request.assetId, kind: 'TRANSFORM' } });
      await this.storage.driver.deleteMany(rows.map((r) => r.objectKey));
      purged = (await this.prisma.derivative.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } })).count;
    }
    await this.redis.client.publish('cm:invalidate', `asset:${request.assetId}`);
    return { purged };
  }
}
