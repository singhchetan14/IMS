import { idempotencyKeySchema } from '@ims/shared';
import type { Response } from 'express';
import { AppError } from './errors';

/** Validates the Idempotency-Key header of a write that must never be applied twice. */
export function requireIdempotencyKey(raw: string | undefined): string {
  const key = idempotencyKeySchema.safeParse(raw);
  if (!key.success) {
    throw new AppError(
      'IDEMPOTENCY_KEY_REQUIRED',
      'Send an Idempotency-Key header (8–100 characters)',
      400,
    );
  }
  return key.data;
}

/** A replayed request answers 200 with Idempotent-Replayed: true instead of 201. */
export function markReplay(res: Response, replayed: boolean): void {
  if (replayed) {
    res.status(200);
    res.setHeader('Idempotent-Replayed', 'true');
  }
}
