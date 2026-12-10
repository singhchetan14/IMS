import { HttpException, HttpStatus } from '@nestjs/common';
import type { ErrorCode } from '@ims/shared';

/** An error that is safe to show to the client, with a stable machine-readable code. */
export class AppError extends HttpException {
  constructor(
    readonly code: ErrorCode,
    message: string,
    status: HttpStatus,
    readonly details?: unknown,
  ) {
    super(message, status);
  }
}

export const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`, 404);
export const conflict = (message: string, details?: unknown) =>
  new AppError('CONFLICT', message, 409, details);
export const forbidden = (message = 'You do not have permission to do this') =>
  new AppError('FORBIDDEN', message, 403);
export const unauthenticated = (message = 'Sign in required') =>
  new AppError('UNAUTHENTICATED', message, 401);
