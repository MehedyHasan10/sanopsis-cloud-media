import { HttpException, HttpStatus, Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { Client, credentials, loadPackageDefinition, Metadata, ServiceError, status } from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { protoPath } from '../../common/proto';

export interface RenderImageResult {
  derivativeId: string;
  objectKey: string;
  mime: string;
  size: number;
  width: number;
  height: number;
  format: string;
  cached: boolean;
  canonicalTransformation: string;
  durationMs: number;
}

type MediaClient = Client & {
  RenderImage(req: unknown, meta: Metadata, opts: { deadline: Date }, cb: (err: ServiceError | null, res: RenderImageResult) => void): void;
  InvalidateAsset(req: unknown, meta: Metadata, opts: { deadline: Date }, cb: (err: ServiceError | null, res: { purged: number }) => void): void;
};

/** gRPC client for cloudmedia.media.v1.MediaProcessing (hosted by the delivery process). */
@Injectable()
export class MediaProcessingClient implements OnModuleDestroy {
  private client?: MediaClient;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private get(): MediaClient {
    if (!this.client) {
      const definition = loadSync(protoPath('cloudmedia/media/v1/media.proto'), { keepCase: false, longs: Number, defaults: true });
      const pkg = loadPackageDefinition(definition) as unknown as { cloudmedia: { media: { v1: { MediaProcessing: new (addr: string, creds: ReturnType<typeof credentials.createInsecure>) => MediaClient } } } };
      this.client = new pkg.cloudmedia.media.v1.MediaProcessing(this.config.DELIVERY_GRPC_URL, credentials.createInsecure());
    }
    return this.client;
  }

  renderImage(assetId: string, transformation: string, format?: string): Promise<RenderImageResult> {
    return new Promise((resolve, reject) => {
      this.get().RenderImage({ assetId, transformation, format: format ?? '', trusted: true }, new Metadata(), { deadline: new Date(Date.now() + 60_000) }, (err, res) => {
        if (!err) return resolve(res);
        const map: Record<number, number> = {
          [status.INVALID_ARGUMENT]: HttpStatus.BAD_REQUEST,
          [status.NOT_FOUND]: HttpStatus.NOT_FOUND,
          [status.PERMISSION_DENIED]: HttpStatus.FORBIDDEN,
          [status.UNAVAILABLE]: HttpStatus.SERVICE_UNAVAILABLE,
          [status.DEADLINE_EXCEEDED]: HttpStatus.GATEWAY_TIMEOUT,
        };
        reject(new HttpException(err.code === status.UNAVAILABLE && /connect|No connection/i.test(err.details) ? 'The media processing service is unavailable' : err.details || 'Render failed', map[err.code] ?? HttpStatus.BAD_GATEWAY));
      });
    });
  }

  onModuleDestroy(): void {
    this.client?.close();
  }
}
