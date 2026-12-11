import { Body, Controller, Get, Headers, HttpCode, Post, Query, Res } from '@nestjs/common';
import {
  createLocationSchema,
  type CreateLocationInput,
  idempotencyKeySchema,
  listBalancesQuerySchema,
  listMovementsQuerySchema,
  MOVEMENT_REASONS,
  type Permission,
  recordMovementSchema,
  type RecordMovementInput,
  hasPermission,
} from '@ims/shared';
import type { Response } from 'express';
import { z } from 'zod';
import {
  type AuthUser,
  CurrentUser,
  Meta,
  type RequestMeta,
  RequirePermissions,
} from '../../common/auth-context';
import { AppError, forbidden } from '../../common/errors';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { InventoryService, type StockMovement } from './inventory.service';

/**
 * Movements as clients see them: without the Idempotency-Key and request hash, which are
 * internal replay-protection data and must not be shown to other users (OWASP API3).
 */
export type PublicMovement = Omit<StockMovement, 'idempotencyKey' | 'requestHash'>;
export function toPublicMovement(m: StockMovement): PublicMovement {
  const { idempotencyKey: _key, requestHash: _hash, ...rest } = m;
  return rest;
}

const listQuery = listBalancesQuerySchema;
const movementsQuery = listMovementsQuerySchema;

/** Which permission a stock change needs depends on why the stock moves. */
const REASON_PERMISSION: Record<keyof typeof MOVEMENT_REASONS, Permission> = {
  receipt: 'inventory:receive',
  transfer_in: 'inventory:receive',
  return: 'inventory:sell',
  sale: 'inventory:sell',
  transfer_out: 'inventory:adjust',
  damage: 'inventory:adjust',
  shrinkage: 'inventory:adjust',
  adjustment: 'inventory:adjust',
  count_correction: 'inventory:adjust',
};

@Controller('v1/inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get('locations')
  @RequirePermissions('locations:read')
  async locations(@CurrentUser() user: AuthUser) {
    return { items: await this.inventory.listLocations(user) };
  }

  @Post('locations')
  @RequirePermissions('locations:manage')
  async createLocation(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createLocationSchema)) body: CreateLocationInput,
    @Meta() meta: RequestMeta,
  ) {
    return { location: await this.inventory.createLocation(user, body, meta) };
  }

  /**
   * Records one stock change. Requires an Idempotency-Key header: sending the same request
   * again (for example after a timeout) returns the first result instead of moving stock twice.
   */
  @Post('movements')
  @HttpCode(201)
  async move(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(recordMovementSchema)) body: RecordMovementInput,
    @Headers('idempotency-key') rawKey: string | undefined,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!hasPermission(user.roles, REASON_PERMISSION[body.reason])) throw forbidden();
    const key = idempotencyKeySchema.safeParse(rawKey);
    if (!key.success) {
      throw new AppError(
        'IDEMPOTENCY_KEY_REQUIRED',
        'Send an Idempotency-Key header (8–100 characters)',
        400,
      );
    }
    const result = await this.inventory.recordMovement(user, body, key.data, meta);
    if (result.replayed) {
      res.status(200);
      res.setHeader('Idempotent-Replayed', 'true');
    }
    return { ...result, movement: toPublicMovement(result.movement) };
  }

  @Get('balances')
  @RequirePermissions('inventory:read')
  async balances(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listQuery)) q: z.infer<typeof listQuery>,
  ) {
    return { items: await this.inventory.listBalances(user, q) };
  }

  @Get('movements')
  @RequirePermissions('inventory:read')
  async movements(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(movementsQuery)) q: z.infer<typeof movementsQuery>,
  ) {
    const items = await this.inventory.listMovements(user, q);
    const last = items.at(-1);
    return {
      items: items.map(toPublicMovement),
      nextBeforeSeq: items.length === q.limit && last ? last.seq : null,
    };
  }

  @Get('reconcile')
  @RequirePermissions('audit:read')
  async reconcile(@CurrentUser() user: AuthUser) {
    const mismatches = await this.inventory.reconcile(user);
    return { ok: mismatches.length === 0, mismatches };
  }
}
