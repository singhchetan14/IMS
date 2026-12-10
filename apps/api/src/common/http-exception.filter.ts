import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { ApiErrorBody, ErrorCode } from '@ims/shared';
import type { Request, Response } from 'express';
import { AppError } from './errors';

const STATUS_CODES: Record<number, ErrorCode> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  429: 'RATE_LIMITED',
};

/** Postgres error codes that map to client errors instead of a 500. */
const PG_CODES: Record<string, { status: number; code: ErrorCode; message: string }> = {
  '23505': { status: 409, code: 'CONFLICT', message: 'A record with these details already exists' },
  '23503': { status: 409, code: 'CONFLICT', message: 'A referenced record does not exist' },
  '23514': { status: 409, code: 'CONFLICT', message: 'The change would break a data rule' },
};

/**
 * Turns every error into the same JSON shape. Unexpected errors are logged with full
 * detail on the server but the client only sees a generic message and a request id:
 * no stack traces or SQL in responses (OWASP A05 / ASVS V16).
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { id?: string }>();
    const requestId = typeof req.id === 'string' ? req.id : undefined;

    let status = 500;
    let body: ApiErrorBody['error'] = { code: 'INTERNAL', message: 'Something went wrong' };

    if (exception instanceof AppError) {
      status = exception.getStatus();
      body = { code: exception.code, message: exception.message, details: exception.details };
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      body = {
        code: STATUS_CODES[status] ?? (status >= 500 ? 'INTERNAL' : 'VALIDATION_FAILED'),
        message: status >= 500 ? 'Something went wrong' : exception.message,
      };
    } else {
      const pg = pgError(exception);
      if (pg && PG_CODES[pg]) {
        const mapped = PG_CODES[pg];
        status = mapped.status;
        body = { code: mapped.code, message: mapped.message };
      }
    }

    if (status === 401 || status === 403) {
      // Failed authentication and authorisation are security events: log who, what and where,
      // so repeated probing (for example cross-tenant id guessing) can be alerted on.
      const user = (req as Request & { user?: { id: string; tenantId: string } }).user;
      this.logger.warn(
        {
          event: status === 401 ? 'auth.unauthenticated' : 'auth.forbidden',
          requestId,
          method: req.method,
          path: req.path,
          userId: user?.id,
          tenantId: user?.tenantId,
          ip: req.ip,
        },
        'Access denied',
      );
    }
    if (status >= 500) {
      this.logger.error({ err: exception, requestId }, 'Unhandled error');
    }
    res.status(status).json({ error: { ...body, requestId } } satisfies ApiErrorBody);
  }
}

function pgError(err: unknown): string | undefined {
  // Drizzle wraps driver errors; the Postgres code is on the error or its cause.
  for (let e: unknown = err, i = 0; e && i < 3; i++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}
