import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis, { RedisOptions } from 'ioredis';
import { APP_CONFIG, AppConfig } from '../config/config';

/**
 * Redis connections. `client` is for commands; BullMQ requires dedicated connections with
 * `maxRetriesPerRequest: null`, created through `createConnection`.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  readonly client: Redis;
  private subscriber?: Redis;
  private readonly extra: Redis[] = [];

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.client = this.createConnection({ maxRetriesPerRequest: 3 });
  }

  createConnection(options: RedisOptions = {}): Redis {
    const connection = new Redis(this.config.REDIS_URL, {
      lazyConnect: false,
      enableReadyCheck: true,
      connectionName: 'cloudmedia',
      ...options,
    });
    connection.on('error', (err) => this.logger.warn(`Redis error: ${err.message}`));
    if (this.client) this.extra.push(connection);
    return connection;
  }

  /** Connection options for BullMQ queues and workers. */
  bullConnection(): Redis {
    return this.createConnection({ maxRetriesPerRequest: null, enableOfflineQueue: true });
  }

  /** Subscribes to a pub/sub channel on a shared subscriber connection. */
  async subscribe(channel: string, handler: (message: string) => void): Promise<void> {
    if (!this.subscriber) {
      this.subscriber = this.createConnection({ maxRetriesPerRequest: null });
    }
    this.subscriber.on('message', (ch, message) => {
      if (ch === channel) handler(message);
    });
    await this.subscriber.subscribe(channel);
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([this.client.quit(), ...this.extra.map((c) => c.quit())]);
  }
}
