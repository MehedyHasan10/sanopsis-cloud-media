import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { loadConfig } from './config/config';
import { AppLogger } from './common/logger';
import { requestContextMiddleware } from './common/request-context';
import { requestLogger } from './common/request-logger';
import { PrismaService } from './common/prisma.service';
import { RedisService } from './common/redis.service';
import { UsageCounterService } from './common/usage-counter';
import { MetricsService } from './common/metrics.service';
import { isPrivateAddress } from './common/net';
import { ApiModule } from './api.module';
import { applyOpenApiExtras } from './openapi';

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const logger = new AppLogger('api', config.LOG_LEVEL, !config.isProduction);
  const app = await NestFactory.create<NestExpressApplication>(ApiModule, { logger, bufferLogs: true, bodyParser: false });
  logger.attachRedis(app.get(RedisService).client);

  app.set('trust proxy', config.TRUST_PROXY);
  app.disable('x-powered-by');
  app.use(requestContextMiddleware);
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'", "'unsafe-inline'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'https:'] } },
      crossOriginResourcePolicy: { policy: 'same-site' },
      strictTransportSecurity: config.API_URL.startsWith('https://') ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    }),
  );
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '2mb' });
  app.useBodyParser('urlencoded', { extended: false, limit: '256kb' });
  app.use(requestLogger(app.get(PrismaService), app.get(UsageCounterService), app.get(MetricsService)));
  app.enableCors({
    origin: config.corsOrigins,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Project-Id', 'X-Upload-Token', 'X-Request-Id', 'Content-Range', 'X-Part-Sha256'],
    exposedHeaders: ['X-Request-Id', 'Content-Disposition', 'X-RateLimit-Remaining', 'Retry-After'],
    maxAge: 600,
  });
  const metrics = app.get(MetricsService);
  app.getHttpAdapter().getInstance().get('/metrics', async (req: import('express').Request, res: import('express').Response, next: () => void) => {
    // Prometheus scrapes the container directly; proxied (public) requests are refused.
    if (req.header('x-forwarded-for') || !isPrivateAddress(req.socket.remoteAddress ?? '')) return next();
    res.set('Content-Type', metrics.registry.contentType).send(await metrics.registry.metrics());
  });
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: false } }));
  app.enableShutdownHooks();

  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle(`${config.APP_NAME} API`)
      .setDescription(
        'REST API for uploading, managing, transforming and delivering media.\n\n' +
          '**Authentication**: server-to-server calls use project API credentials as HTTP Basic auth (`api_key:api_secret`) ' +
          'or `Authorization: Bearer api_key:api_secret`. The dashboard uses short-lived bearer access tokens.\n\n' +
          '**Errors** use the envelope `{ statusCode, error, message, requestId, details? }`.',
      )
      .setVersion('1.0')
      .addServer(config.API_URL)
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Dashboard access token' })
      .addBasicAuth({ type: 'http', scheme: 'basic', description: 'Project API key and secret' })
      .addCookieAuth('cm_refresh')
      .build(),
  );
  applyOpenApiExtras(document);
  SwaggerModule.setup('api/docs', app, document, { jsonDocumentUrl: 'api/docs/openapi.json', customSiteTitle: `${config.APP_NAME} API` });

  await app.listen(config.API_PORT, '0.0.0.0');
  logger.log(`API listening on :${config.API_PORT} (docs at ${config.API_URL}/api/docs)`, 'Bootstrap');
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
