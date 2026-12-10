import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Principal } from '../modules/auth/principal';

export interface RequestContext {
  requestId: string;
  ip?: string;
  userAgent?: string;
  principal?: Principal;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function currentContext(): RequestContext | undefined {
  return storage.getStore();
}

export function runWithContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;

/**
 * Express middleware: adopts a well-formed upstream X-Request-Id (set by Nginx) or generates
 * one, echoes it in the response and opens an AsyncLocalStorage scope for the request.
 */
export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const requestId = incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
  res.setHeader('X-Request-Id', requestId);
  (req as Request & { id?: string }).id = requestId;
  storage.run(
    { requestId, ip: req.ip, userAgent: req.header('user-agent')?.slice(0, 512) },
    () => next(),
  );
}
