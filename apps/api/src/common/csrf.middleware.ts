import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from './errors';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
export const CSRF_HEADER = 'x-requested-with';
export const CSRF_VALUE = 'ims';

/**
 * Defence against cross-site request forgery for cookie sessions. Cookies are already
 * SameSite=Strict; in addition, every state-changing request that carries a session cookie
 * must send `X-Requested-With: ims`. A custom header forces a CORS preflight, which only
 * allow-listed origins pass.
 */
@Injectable()
export class CsrfMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction): void {
    const hasSessionCookie = Boolean(req.cookies?.ims_access || req.cookies?.ims_refresh);
    if (!SAFE.has(req.method) && hasSessionCookie && req.headers[CSRF_HEADER] !== CSRF_VALUE) {
      throw new AppError('FORBIDDEN', 'Missing anti-forgery header', 403);
    }
    next();
  }
}
