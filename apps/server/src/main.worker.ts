import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { mkdir } from 'node:fs/promises';
import { loadConfig } from './config/config';
import { AppLogger } from './common/logger';
import { RedisService } from './common/redis.service';
import { MetricsService } from './common/metrics.service';
import { PrismaService } from './common/prisma.service';
import { WorkerModule } from './worker.module';

/** Worker process: BullMQ consumers plus a tiny internal HTTP server for health and metrics. */
async function bootstrap(): Promise<void> {
  const config = loadConfig();
  await mkdir(config.tempDir, { recursive: true });
  const logger = new AppLogger('worker', config.LOG_LEVEL, !config.isProduction);
  const app = await NestFactory.create<NestExpressApplication>(WorkerModule, { logger, bufferLogs: true, bodyParser: false });
  logger.attachRedis(app.get(RedisService).client);
  const metrics = app.get(MetricsService);
  const prisma = app.get(PrismaService);
  const redis = app.get(RedisService);
  const express = app.getHttpAdapter().getInstance();
  express.disable('x-powered-by');
  express.get('/healthz', async (_req: Request, res: Response) => {
    try {
      await Promise.all([prisma.$queryRaw`SELECT 1`, redis.client.ping()]);
      res.json({ status: 'ok' });
    } catch (err) {
      res.status(503).json({ status: 'down', error: (err as Error).message });
    }
  });
  express.get('/metrics', async (_req: Request, res: Response) => {
    res.set('Content-Type', metrics.registry.contentType).send(await metrics.registry.metrics());
  });
  app.enableShutdownHooks();
  await app.listen(config.WORKER_METRICS_PORT, config.isProduction ? '0.0.0.0' : '127.0.0.1');
  logger.log(`Worker health/metrics on :${config.WORKER_METRICS_PORT}`, 'Bootstrap');
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
