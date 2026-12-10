import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, AppConfig, loadConfig } from './config/config';
import { SecretBox } from './common/crypto';
import { PrismaService } from './common/prisma.service';
import { RedisService } from './common/redis.service';
import { RateLimiterService } from './common/rate-limiter';
import { AuditService } from './common/audit.service';
import { SettingsService } from './common/settings.service';
import { QueueService } from './common/queue.service';
import { UsageCounterService } from './common/usage-counter';
import { MetricsService } from './common/metrics.service';
import { StorageService } from './modules/storage/storage.service';

/** Infrastructure shared by every process (api, delivery, worker). */
@Global()
@Module({
  providers: [
    { provide: APP_CONFIG, useFactory: loadConfig },
    { provide: SecretBox, useFactory: (config: AppConfig) => new SecretBox(config.MASTER_KEY), inject: [APP_CONFIG] },
    PrismaService,
    RedisService,
    RateLimiterService,
    AuditService,
    SettingsService,
    QueueService,
    UsageCounterService,
    MetricsService,
    StorageService,
  ],
  exports: [
    APP_CONFIG,
    SecretBox,
    PrismaService,
    RedisService,
    RateLimiterService,
    AuditService,
    SettingsService,
    QueueService,
    UsageCounterService,
    MetricsService,
    StorageService,
  ],
})
export class CoreModule {}
