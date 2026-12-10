import type { NextFunction, Request, Response } from 'express';
import { PLATFORM_SCOPE_ID } from '@cloudmedia/shared';
import type { PrismaService } from './prisma.service';
import type { UsageCounterService } from './usage-counter';
import type { MetricsService } from './metrics.service';
import type { AuthenticatedRequest } from '../modules/auth/decorators';

/**
 * Records each API request once the response is finished: Prometheus latency, per-project usage
 * counters, and a persistent ApiRequestLog row for calls made with API credentials (the
 * developer dashboard's request log).
 */
export function requestLogger(prisma: PrismaService, usage: UsageCounterService, metrics: MetricsService) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
      const route = (req.route?.path as string | undefined) ?? (res.statusCode === 404 ? 'unmatched' : req.path);
      const fullRoute = `${req.baseUrl ?? ''}${route}`.replace(/^\/api\/v1/, '') || '/';
      metrics.httpDuration.labels(req.method, fullRoute, String(res.statusCode)).observe(durationMs / 1000);

      const principal = (req as AuthenticatedRequest).principal;
      const attempt = (req as AuthenticatedRequest & { apiKeyAttempt?: { apiKeyId: string; projectId: string } }).apiKeyAttempt;
      const projectId = principal && principal.kind !== 'user' ? principal.projectId : (attempt?.projectId ?? ((req.query.projectId as string) || (req.header('x-project-id') ?? '') || undefined));
      const isError = res.statusCode >= 400;
      const validProject = projectId && /^[0-9a-f-]{36}$/i.test(projectId) ? projectId : undefined;
      usage.increment(validProject ?? PLATFORM_SCOPE_ID, { apiRequests: 1, apiErrors: isError ? 1 : 0 }).catch(() => undefined);
      if (principal?.kind === 'apiKey' || principal?.kind === 'uploadToken' || (!principal && attempt)) {
        prisma.apiRequestLog
          .create({
            data: {
              projectId: principal?.projectId ?? attempt!.projectId,
              apiKeyId: principal?.kind === 'apiKey' ? principal.apiKeyId : principal?.kind === 'uploadToken' ? (principal.issuedBy.apiKeyId ?? null) : attempt!.apiKeyId,
              userId: principal?.kind === 'uploadToken' ? (principal.issuedBy.userId ?? null) : null,
              method: req.method,
              route: fullRoute.slice(0, 200),
              statusCode: res.statusCode,
              durationMs: Math.round(durationMs),
              ip: req.ip,
              userAgent: req.header('user-agent')?.slice(0, 300),
              requestId: res.getHeader('x-request-id') as string | undefined,
            },
          })
          .catch(() => undefined);
      }
    });
    next();
  };
}
