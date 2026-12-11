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
  COUNT_STATUSES,
  countLineInputSchema,
  type CountLineInput,
  createCountSchema,
  type CreateCountInput,
  postCountSchema,
  type PostCountInput,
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
import { CountsService } from './counts.service';

const listQuery = z.object({
  status: z.enum(COUNT_STATUSES).optional(),
  locationId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const uuid = new ParseUUIDPipe();

@Controller('v1/counts')
export class CountsController {
  constructor(private readonly counts: CountsService) {}

  @Get()
  @RequirePermissions('inventory:read')
  async list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listQuery)) q: z.infer<typeof listQuery>,
  ) {
    return { items: await this.counts.list(user, q) };
  }

  @Post()
  @RequirePermissions('counts:manage')
  async create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createCountSchema)) body: CreateCountInput,
    @Meta() meta: RequestMeta,
  ) {
    return { count: await this.counts.create(user, body, meta) };
  }

  @Get(':id')
  @RequirePermissions('counts:count')
  async get(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    return { count: await this.counts.get(user, id) };
  }

  @Post(':id/start')
  @HttpCode(200)
  @RequirePermissions('counts:manage')
  async start(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Meta() meta: RequestMeta,
  ) {
    return { count: await this.counts.start(user, id, meta) };
  }

  /**
   * One scan or typed quantity. `mode: add` adds to the count so far; `set` replaces it.
   * Send an Idempotency-Key per scan so a retried request is not counted twice; a replay
   * answers with the line unchanged and `Idempotent-Replayed: true`.
   */
  @Post(':id/lines')
  @HttpCode(200)
  @RequirePermissions('counts:count')
  async line(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(countLineInputSchema)) body: CountLineInput,
    @Headers('idempotency-key') rawKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const key = rawKey === undefined ? undefined : requireIdempotencyKey(rawKey);
    const { line, replayed } = await this.counts.recordLine(user, id, body, key);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return { line };
  }

  @Post(':id/submit')
  @HttpCode(200)
  @RequirePermissions('counts:count')
  async submit(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Meta() meta: RequestMeta,
  ) {
    return { count: await this.counts.submit(user, id, meta) };
  }

  @Post(':id/reopen')
  @HttpCode(200)
  @RequirePermissions('counts:manage')
  async reopen(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Meta() meta: RequestMeta,
  ) {
    return { count: await this.counts.reopen(user, id, meta) };
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('counts:manage')
  async cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Meta() meta: RequestMeta,
  ) {
    return { count: await this.counts.cancel(user, id, meta) };
  }

  /**
   * Posts the count's differences to the stock ledger. Requires an Idempotency-Key header, so
   * a retry after a timeout never corrects stock twice.
   */
  @Post(':id/post')
  @HttpCode(201)
  @RequirePermissions('counts:manage', 'inventory:adjust')
  async post(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(postCountSchema)) body: PostCountInput,
    @Headers('idempotency-key') rawKey: string | undefined,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.counts.post(user, id, body, requireIdempotencyKey(rawKey), meta);
    markReplay(res, result.replayed);
    return result;
  }
}
