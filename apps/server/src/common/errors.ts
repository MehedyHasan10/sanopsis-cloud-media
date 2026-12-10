import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { TransformationError } from '@cloudmedia/shared';
import { Prisma } from '../generated/prisma/client';
import { currentContext } from './request-context';

const STATUS_TEXT: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Entity',
  423: 'Locked',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
  507: 'Insufficient Storage',
};

/**
 * Converts every error into the documented envelope:
 * `{ statusCode, error, message, requestId, details? }`. Internal errors never leak details.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') throw exception;
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    const requestId = currentContext()?.requestId ?? (req as Request & { id?: string }).id;

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'An unexpected error occurred';
    let details: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') message = body;
      else if (body && typeof body === 'object') {
        const b = body as { message?: unknown; details?: unknown };
        if (Array.isArray(b.message)) {
          message = 'Validation failed';
          details = b.message;
        } else if (typeof b.message === 'string') message = b.message;
        if (b.details !== undefined) details = b.details;
      }
    } else if (exception instanceof TransformationError) {
      status = HttpStatus.BAD_REQUEST;
      message = exception.message;
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = HttpStatus.CONFLICT;
        message = 'A resource with the same unique value already exists';
      } else if (exception.code === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        message = 'Resource not found';
      }
    } else if (isPayloadTooLarge(exception)) {
      status = HttpStatus.PAYLOAD_TOO_LARGE;
      message = 'Request body is too large';
    }

    if (status >= 500) {
      this.logger.error({ err: exception, requestId, path: req.originalUrl }, exception instanceof Error ? exception.message : 'Unhandled error');
    }
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const retryAfter = (details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
    if (retryAfter !== undefined && (status === 429 || status === 503)) res.setHeader('Retry-After', String(Math.max(1, Math.ceil(retryAfter))));
    res.status(status).json({ statusCode: status, error: STATUS_TEXT[status] ?? 'Error', message, requestId, ...(details !== undefined ? { details } : {}) });
  }
}

function isPayloadTooLarge(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { type?: string }).type === 'entity.too.large';
}

/** HttpException with an explicit status and optional machine-readable details. */
export class ApiException extends HttpException {
  constructor(status: number, message: string, details?: unknown) {
    super({ message, details }, status);
  }
}
