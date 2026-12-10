import { Controller, Get, Inject, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { connect } from 'node:net';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { SettingsService } from '../../common/settings.service';
import { StorageService } from '../storage/storage.service';
import { Public } from '../auth/decorators';

type CheckResult = { status: 'up' | 'down' | 'disabled'; latencyMs?: number; error?: string };

async function timed(fn: () => Promise<unknown>, timeoutMs = 3_000): Promise<CheckResult> {
  const started = Date.now();
  try {
    await Promise.race([fn(), new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs))]);
    return { status: 'up', latencyMs: Date.now() - started };
  } catch (err) {
    return { status: 'down', latencyMs: Date.now() - started, error: (err as Error).message };
  }
}

export function pingClamav(host: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, host);
    socket.setTimeout(2_000, () => socket.destroy(new Error('timeout')));
    socket.once('connect', () => socket.write('zPING\0'));
    socket.once('data', (data) => {
      socket.destroy();
      if (data.toString().includes('PONG')) resolve();
      else reject(new Error('unexpected reply'));
    });
    socket.once('error', reject);
  });
}

@ApiTags('System')
@Controller()
export class HealthController {
  private readonly startedAt = Date.now();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly storage: StorageService,
    private readonly settings: SettingsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Get('health')
  @ApiOperation({ summary: 'Health of the API and its dependencies', description: 'Returns 200 when the database, Redis and object storage are reachable, 503 otherwise.' })
  async health(@Res({ passthrough: true }) res: Response) {
    const [database, redis, storage, scanner] = await Promise.all([
      timed(() => this.prisma.$queryRaw`SELECT 1`),
      timed(() => this.redis.client.ping()),
      timed(() => this.storage.driver.ping()),
      this.config.MALWARE_SCAN === 'disabled' ? Promise.resolve<CheckResult>({ status: 'disabled' }) : timed(() => pingClamav(this.config.CLAMAV_HOST, this.config.CLAMAV_PORT)),
    ]);
    const critical = [database, redis, storage].every((c) => c.status === 'up');
    const maintenance = await this.settings.maintenance().catch(() => ({ enabled: false, message: '' }));
    res.status(critical ? 200 : 503);
    return {
      status: critical ? (scanner.status === 'down' ? 'degraded' : 'ok') : 'down',
      version: process.env.npm_package_version ?? '1.0.0',
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      maintenance: maintenance.enabled ? maintenance : undefined,
      checks: { database, redis, storage, scanner },
    };
  }
}
