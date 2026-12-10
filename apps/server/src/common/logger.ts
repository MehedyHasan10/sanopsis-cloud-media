import { LoggerService } from '@nestjs/common';
import pino, { Logger as PinoLogger } from 'pino';
import type Redis from 'ioredis';
import { REDIS_KEYS } from '@cloudmedia/shared';
import { currentContext } from './request-context';

/**
 * Structured JSON logging (pino) with request-id correlation. Warn/error records are also
 * appended to a capped Redis stream that powers the admin "System logs" view.
 */
export class AppLogger implements LoggerService {
  readonly pino: PinoLogger;
  private redis?: Redis;
  private readonly process: string;

  constructor(processName: string, level: string, pretty: boolean) {
    this.process = processName;
    this.pino = pino({
      level,
      base: { process: processName },
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie', 'password', 'secret', 'apiSecret', 'token', '*.password', '*.secret'],
        censor: '[redacted]',
      },
      ...(pretty ? { transport: { target: 'pino-pretty', options: { singleLine: true, translateTime: 'HH:MM:ss.l', ignore: 'pid,hostname' } } } : {}),
    });
  }

  /** Enables mirroring of warn/error records into Redis once a connection exists. */
  attachRedis(redis: Redis): void {
    this.redis = redis;
  }

  private write(level: 'info' | 'warn' | 'error' | 'debug' | 'trace' | 'fatal', message: unknown, context?: string, extra?: unknown) {
    const requestId = currentContext()?.requestId;
    const obj: Record<string, unknown> = { context, requestId };
    let msg: string;
    if (message instanceof Error) {
      obj.err = message;
      msg = message.message;
    } else if (typeof message === 'object' && message !== null) {
      Object.assign(obj, message);
      msg = String((message as { msg?: string }).msg ?? '');
    } else {
      msg = String(message);
    }
    if (extra instanceof Error) obj.err = extra;
    else if (typeof extra === 'string' && extra.includes('\n')) obj.stack = extra;
    this.pino[level](obj, msg);
    if ((level === 'warn' || level === 'error' || level === 'fatal') && this.redis) {
      const errMessage = obj.err instanceof Error ? obj.err.message : undefined;
      this.redis
        .xadd(REDIS_KEYS.logStream, 'MAXLEN', '~', '5000', '*', 'level', level, 'process', this.process, 'context', context ?? '', 'message', msg || errMessage || '', 'requestId', requestId ?? '', 'time', new Date().toISOString())
        .catch(() => undefined);
    }
  }

  log(message: unknown, context?: string) {
    this.write('info', message, context);
  }
  error(message: unknown, stackOrContext?: string, context?: string) {
    this.write('error', message, context ?? (stackOrContext && !stackOrContext.includes('\n') ? stackOrContext : undefined), stackOrContext);
  }
  warn(message: unknown, context?: string) {
    this.write('warn', message, context);
  }
  debug(message: unknown, context?: string) {
    this.write('debug', message, context);
  }
  verbose(message: unknown, context?: string) {
    this.write('trace', message, context);
  }
  fatal(message: unknown, context?: string) {
    this.write('fatal', message, context);
  }
}
