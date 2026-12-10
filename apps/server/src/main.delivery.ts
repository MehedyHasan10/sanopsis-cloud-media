import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { TransformationError } from '@cloudmedia/shared';
import { loadConfig } from './config/config';
import { AppLogger } from './common/logger';
import { requestContextMiddleware } from './common/request-context';
import { RedisService } from './common/redis.service';
import { MetricsService } from './common/metrics.service';
import { PrismaService } from './common/prisma.service';
import { isPrivateAddress } from './common/net';
import { protoPath } from './common/proto';
import { DeliveryModule } from './delivery.module';
import { DeliveryService } from './modules/delivery/delivery.service';

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const logger = new AppLogger('delivery', config.LOG_LEVEL, !config.isProduction);
  const app = await NestFactory.create<NestExpressApplication>(DeliveryModule, { logger, bufferLogs: true, bodyParser: false });
  logger.attachRedis(app.get(RedisService).client);
  app.set('trust proxy', config.TRUST_PROXY);
  app.disable('x-powered-by');
  app.set('etag', false);

  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.GRPC,
    options: {
      package: 'cloudmedia.media.v1',
      protoPath: protoPath('cloudmedia/media/v1/media.proto'),
      url: `0.0.0.0:${config.DELIVERY_GRPC_PORT}`,
      loader: { keepCase: false, longs: Number, defaults: true },
    },
  });

  const delivery = app.get(DeliveryService);
  const metrics = app.get(MetricsService);
  const prisma = app.get(PrismaService);
  const redis = app.get(RedisService);
  const express = app.getHttpAdapter().getInstance();
  express.use(requestContextMiddleware);

  express.get('/healthz', async (_req: Request, res: Response) => {
    try {
      await Promise.all([prisma.$queryRaw`SELECT 1`, redis.client.ping()]);
      res.json({ status: 'ok' });
    } catch (err) {
      res.status(503).json({ status: 'down', error: (err as Error).message });
    }
  });
  // Metrics only for direct (non-proxied) requests from private addresses, e.g. Prometheus.
  express.get('/metrics', async (req: Request, res: Response, next: NextFunction) => {
    const remote = req.socket.remoteAddress ?? '';
    if (req.header('x-forwarded-for') || !isPrivateAddress(remote)) return next();
    res.set('Content-Type', metrics.registry.contentType).send(await metrics.registry.metrics());
  });
  express.use(async (req: Request, res: Response) => {
    try {
      await delivery.handle(req, res);
    } catch (err) {
      let status = 500;
      let message = 'Internal error';
      if (err instanceof HttpException) {
        status = err.getStatus();
        message = status === 404 ? 'Not found' : err.message;
      } else if (err instanceof TransformationError) {
        status = 400;
        message = err.message;
      } else {
        logger.error(err instanceof Error ? err : String(err), 'Delivery');
      }
      void delivery.recordFailure(req, status).catch(() => undefined);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const retryAfter = err instanceof HttpException ? (err.getResponse() as { details?: { retryAfterSeconds?: number } })?.details?.retryAfterSeconds : undefined;
      if (retryAfter) res.setHeader('Retry-After', String(retryAfter));
      res
        .status(status)
        .set({ 'Cache-Control': status === 404 ? 'public, max-age=30' : 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" })
        .json({ statusCode: status, message });
    }
  });

  app.enableShutdownHooks();
  await app.startAllMicroservices();
  await app.listen(config.DELIVERY_PORT, '0.0.0.0');
  logger.log(`Delivery origin on :${config.DELIVERY_PORT}, gRPC MediaProcessing on :${config.DELIVERY_GRPC_PORT}`, 'Bootstrap');
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
