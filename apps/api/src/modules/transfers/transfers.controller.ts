import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  createTransferSchema,
  type CreateTransferInput,
  receiveTransferSchema,
  type ReceiveTransferInput,
  shipTransferSchema,
  type ShipTransferInput,
  TRANSFER_STATUSES,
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
import { markReplay, requireIdempotencyKey } from '../../common/idempotency';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { TransfersService } from './transfers.service';

const listQuery = z.object({
  status: z.enum(TRANSFER_STATUSES).optional(),
  locationId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const uuid = new ParseUUIDPipe();

@Controller('v1/transfers')
export class TransfersController {
  constructor(private readonly transfers: TransfersService) {}

  @Get()
  @RequirePermissions('inventory:read')
  async list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listQuery)) q: z.infer<typeof listQuery>,
  ) {
    return { items: await this.transfers.list(user, q) };
  }

  @Post()
  @RequirePermissions('transfers:manage')
  async create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createTransferSchema)) body: CreateTransferInput,
    @Meta() meta: RequestMeta,
  ) {
    return { transfer: await this.transfers.create(user, body, meta) };
  }

  @Get(':id')
  @RequirePermissions('inventory:read')
  async get(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return { transfer: await this.transfers.get(user, id) };
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermissions('transfers:manage', 'inventory:adjust')
  async approve(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Meta() meta: RequestMeta,
  ) {
    return { transfer: await this.transfers.approve(user, id, meta) };
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('transfers:manage')
  async cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Meta() meta: RequestMeta,
  ) {
    return { transfer: await this.transfers.cancel(user, id, meta) };
  }

  /** Ships the transfer. Requires an Idempotency-Key header. */
  @Post(':id/ship')
  @HttpCode(201)
  @RequirePermissions('transfers:manage')
  async ship(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(shipTransferSchema)) body: ShipTransferInput,
    @Headers('idempotency-key') rawKey: string | undefined,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.transfers.ship(user, id, body, requireIdempotencyKey(rawKey), meta);
    markReplay(res, result.replayed);
    return result;
  }

  /** Receives the transfer; shortages become shrinkage. Requires an Idempotency-Key header. */
  @Post(':id/receive')
  @HttpCode(201)
  @RequirePermissions('transfers:manage')
  async receive(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(receiveTransferSchema)) body: ReceiveTransferInput,
    @Headers('idempotency-key') rawKey: string | undefined,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.transfers.receive(
      user,
      id,
      body,
      requireIdempotencyKey(rawKey),
      meta,
    );
    markReplay(res, result.replayed);
    return result;
  }
}
